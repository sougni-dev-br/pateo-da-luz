// Casos da Fase 2 (a), cadastros fiscais. Rodam DENTRO da suíte pdv.integracao.test.ts (mesmo banco de teste e mesma
// limpeza), para nenhum TRUNCATE de outro arquivo correr em paralelo com eles. Todos os dados são fictícios.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, expect, test } from "vitest";
import type { Test } from "supertest";

import { prisma } from "../../../config/database.js";
import { salvarEmitente } from "../../fiscal/cadastros.service.js";
import { decifrar } from "../../fiscal/cifra.js";
import { emitenteSchema } from "../../fiscal/fiscal.schema.js";
import { usarPonte } from "../erp/ponte.js";
import { ponteVazia } from "../erp/ponte-vazia.js";
import { ponteErp } from "../erp/ponte-erp.js";

type Resposta = Test;
type Cliente = {
  get: (rota: string) => Resposta;
  post: (rota: string, corpo?: object) => Resposta;
  put: (rota: string, corpo: object) => Resposta;
};
type Como = (quem: "gerente" | "caixa" | "leitor" | "estoque" | null) => Cliente;

const pasta = (nome: string) => fileURLToPath(new URL(`../../fiscal/__tests__/fixtures/${nome}`, import.meta.url));
const pfx = (nome: string) => readFileSync(pasta(nome)).toString("base64");
/** Senha do certificado fictício gerado só para estes testes (não é segredo de ninguém). */
const SENHA_DO_TESTE = "senha-de-teste";

const CNPJ_EMITENTE = "11222333000181";
const CNPJ_FILIAL = "11222333000262";
const CNPJ_OUTRA_EMPRESA = "99887766000105";
const CNPJ_CREDENCIADORA = "44556677000186";

const emitente = (companyId: string | null, extra: object = {}) => ({
  companyId, cnpj: "11.222.333/0001-81", inscricaoEstadual: "123456789012", razaoSocial: "Restaurante Fictício de Teste Ltda",
  nomeFantasia: "Restaurante Fictício", logradouro: "Rua das Amostras", numero: "100", complemento: "", bairro: "Centro",
  codigoMunicipio: "3550308", municipio: "São Paulo", uf: "sp", cep: "01000-000", telefone: "", crt: "SIMPLES",
  ambiente: "HOMOLOGACAO", serieNfce: 1, taxaServicoNaNota: "FORA_DA_NOTA", ...extra,
});

/** Os cadastros fiscais. `ids.prato` e `ids.suco` vêm dos cadastros do PDV, criados antes na suíte. */
export function casosFiscais(como: Como, ids: Record<string, string>) {
  const chaveAntes = process.env.FISCAL_CHAVE_MESTRA;
  const liberacaoAntes = process.env.FISCAL_PRODUCAO_LIBERADA;

  beforeAll(async () => {
    process.env.FISCAL_CHAVE_MESTRA = randomBytes(32).toString("base64");
    delete process.env.FISCAL_PRODUCAO_LIBERADA;
    const empresa = await prisma.company.upsert({
      where: { code: "FISCAL-TESTE" }, update: { isActive: true },
      create: { code: "FISCAL-TESTE", tradeName: "Empresa fictícia de teste", legalName: "Restaurante Fictício de Teste Ltda", cnpj: CNPJ_EMITENTE },
    });
    ids.empresa = empresa.id;
  });

  afterAll(() => {
    if (chaveAntes === undefined) delete process.env.FISCAL_CHAVE_MESTRA;
    else process.env.FISCAL_CHAVE_MESTRA = chaveAntes;
    if (liberacaoAntes === undefined) delete process.env.FISCAL_PRODUCAO_LIBERADA;
    else process.env.FISCAL_PRODUCAO_LIBERADA = liberacaoAntes;
  });

  test("fiscal: ver é de quem tem pdv-fiscal; configurar é de quem administra", async () => {
    await como("estoque").get("/pdv/fiscal/cadastros").expect(403);
    const visto = await como("leitor").get("/pdv/fiscal/cadastros").expect(200);
    expect(visto.body).toMatchObject({ emitente: null, certificado: null, chaveMestraConfigurada: true, producaoLiberada: false });
    await como("leitor").put("/pdv/fiscal/emitente", emitente(ids.empresa)).expect(403);
    await como("leitor").put(`/pdv/fiscal/produtos/${ids.prato}`, { ncm: "21069090" }).expect(403);
    await como("leitor").post("/pdv/fiscal/credenciadoras", { nome: "X", cnpj: CNPJ_CREDENCIADORA }).expect(403);
  });

  test("fiscal: emitente valida CNPJ e empresa e nunca fica em produção sem liberação", async () => {
    const g = como("gerente");
    await g.post("/pdv/fiscal/certificado", { arquivoBase64: pfx("teste-valido.pfx"), senha: SENHA_DO_TESTE }).expect(422);
    await g.put("/pdv/fiscal/emitente", emitente(ids.empresa, { cnpj: "11222333000199" })).expect(400);
    await g.put("/pdv/fiscal/emitente", emitente("empresa-que-nao-existe")).expect(422);
    await g.put("/pdv/fiscal/emitente", emitente(ids.empresa, { ambiente: "PRODUCAO" })).expect(422);
    const salvo = await g.put("/pdv/fiscal/emitente", emitente(ids.empresa)).expect(200);
    expect(salvo.body).toMatchObject({ cnpj: CNPJ_EMITENTE, uf: "SP", cep: "01000000", complemento: null, telefone: null, ambiente: "HOMOLOGACAO" });
    expect(salvo.body).not.toHaveProperty("cscHomologacaoCifrado");
    expect(salvo.body.companyId).toBe(ids.empresa);
    // A1 (g): com ERP, a empresa é obrigatória; a trilha do fiscal é a do PDV (PdvAuditoria, com cópia no AuditLog).
    await g.put("/pdv/fiscal/emitente", emitente(null)).expect(422);
    const naTrilha = await prisma.pdvAuditoria.findFirst({ where: { acao: { in: ["FISCAL_EMITENTE_CRIADO", "FISCAL_EMITENTE_ALTERADO"] } }, orderBy: { em: "desc" } });
    expect(naTrilha?.origem).toBe("PDV");
    expect(await prisma.auditLog.count({ where: { id: naTrilha!.id } })).toBe(1);
    // Sem ERP (servidor da loja), o emitente fica sem empresa (K3), mesmo que venha uma.
    usarPonte(ponteVazia);
    try {
      const autor = { userId: "pessoa-de-teste-fiscal", ipAddress: null, userAgent: "teste" };
      const semErp = await salvarEmitente(emitenteSchema.parse(emitente("empresa-qualquer")), autor);
      expect(semErp.companyId).toBeNull();
      expect((await prisma.fiscalEmitente.findUniqueOrThrow({ where: { id: "unico" } })).empresaErpId).toBeNull();
    } finally {
      usarPonte(ponteErp);
    }
    await g.put("/pdv/fiscal/emitente", emitente(ids.empresa)).expect(200);
    process.env.FISCAL_PRODUCAO_LIBERADA = "sim";
    const semCertificado = await g.put("/pdv/fiscal/emitente", emitente(ids.empresa, { ambiente: "PRODUCAO" })).expect(422);
    expect(semCertificado.body.message).toMatch(/certificado/);
    delete process.env.FISCAL_PRODUCAO_LIBERADA;
  });

  test("fiscal: CSC entra cifrado, preso ao seu lugar, e nunca volta na resposta", async () => {
    const g = como("gerente");
    const csc = "AbCdEf0123456789XyZ0";
    await g.put("/pdv/fiscal/csc", { ambiente: "HOMOLOGACAO", idCsc: "1", csc: "curto" }).expect(400);
    const resposta = await g.put("/pdv/fiscal/csc", { ambiente: "HOMOLOGACAO", idCsc: "000001", csc }).expect(200);
    expect(JSON.stringify(resposta.body)).not.toContain(csc);
    expect(resposta.body).toMatchObject({ idCscHomologacao: "000001", cscHomologacaoConfigurado: true, cscProducaoConfigurado: false });
    const linha = await prisma.fiscalEmitente.findUniqueOrThrow({ where: { id: "unico" } });
    expect(linha.cscHomologacaoCifrado).toMatch(/^v1\.[0-9a-f]{8}\./);
    expect(linha.cscHomologacaoCifrado).not.toContain(csc);
    expect(decifrar(linha.cscHomologacaoCifrado!, { tabela: "FiscalEmitente", id: "unico", campo: "cscHomologacao" }).toString()).toBe(csc);
    // O mesmo envelope em outro campo não abre: o AAD amarra o valor ao lugar.
    expect(() => decifrar(linha.cscHomologacaoCifrado!, { tabela: "FiscalEmitente", id: "unico", campo: "cscProducao" })).toThrow();
    const lido = await como("leitor").get("/pdv/fiscal/cadastros").expect(200);
    expect(JSON.stringify(lido.body)).not.toContain(csc);
    expect(JSON.stringify(lido.body)).not.toContain("Cifrado");
  });

  test("fiscal: sem a chave mestra, nada de segredo é gravado e a tela sabe por quê", async () => {
    const chave = process.env.FISCAL_CHAVE_MESTRA;
    delete process.env.FISCAL_CHAVE_MESTRA;
    try {
      const recusado = await como("gerente").put("/pdv/fiscal/csc", { ambiente: "PRODUCAO", idCsc: "2", csc: "ZZZZ0123456789ZZZZ" }).expect(503);
      expect(recusado.body.message).toMatch(/FISCAL_CHAVE_MESTRA/);
      expect((await como("gerente").get("/pdv/fiscal/cadastros").expect(200)).body.chaveMestraConfigurada).toBe(false);
    } finally {
      process.env.FISCAL_CHAVE_MESTRA = chave;
    }
    expect((await prisma.fiscalEmitente.findUniqueOrThrow({ where: { id: "unico" } })).cscProducaoCifrado).toBeNull();
  });

  test("fiscal: certificado A1 confere senha, validade e CNPJ; guarda cifrado e só devolve os dados públicos", async () => {
    const g = como("gerente");
    const errada = await g.post("/pdv/fiscal/certificado", { arquivoBase64: pfx("teste-valido.pfx"), senha: "outra" }).expect(422);
    expect(errada.body.message).toBe("Senha do certificado incorreta.");
    const vencido = await g.post("/pdv/fiscal/certificado", { arquivoBase64: pfx("teste-vencido.pfx"), senha: SENHA_DO_TESTE }).expect(422);
    expect(vencido.body.message).toMatch(/venceu/);
    await g.post("/pdv/fiscal/certificado", { arquivoBase64: Buffer.from("x".repeat(200)).toString("base64"), senha: "x" }).expect(422);

    const enviado = await g.post("/pdv/fiscal/certificado", { arquivoBase64: pfx("teste-valido.pfx"), senha: SENHA_DO_TESTE }).expect(201);
    expect(enviado.body).toMatchObject({ cnpj: CNPJ_EMITENTE, titular: "EMPRESA FICTICIA DE TESTE LTDA", vencido: false });
    expect(enviado.body.diasParaVencer).toBeGreaterThan(300);
    expect(JSON.stringify(enviado.body)).not.toContain(SENHA_DO_TESTE);
    await g.post("/pdv/fiscal/certificado", { arquivoBase64: pfx("teste-valido.pfx"), senha: SENHA_DO_TESTE }).expect(409);

    const guardado = await prisma.fiscalCertificado.findUniqueOrThrow({ where: { id: enviado.body.id } });
    expect(guardado.senhaCifrada).not.toContain(SENHA_DO_TESTE);
    expect(decifrar(guardado.senhaCifrada, { tabela: "FiscalCertificado", id: guardado.id, campo: "senha" }).toString()).toBe(SENHA_DO_TESTE);
    expect(decifrar(guardado.pfxCifrado, { tabela: "FiscalCertificado", id: guardado.id, campo: "pfx" }).toString("base64")).toBe(pfx("teste-valido.pfx"));
    const auditoria = await prisma.auditLog.findFirst({ where: { action: "FISCAL_CERTIFICADO_ENVIADO", entityId: guardado.id } });
    expect(JSON.stringify(auditoria)).not.toContain(SENHA_DO_TESTE);
    expect(JSON.stringify(auditoria)).not.toContain(guardado.pfxCifrado.slice(-20));

    // Filial da mesma raiz pode; outra empresa, não (o certificado ativo é de outro CNPJ).
    await g.put("/pdv/fiscal/emitente", emitente(ids.empresa, { cnpj: CNPJ_FILIAL })).expect(200);
    await g.put("/pdv/fiscal/emitente", emitente(ids.empresa, { cnpj: CNPJ_OUTRA_EMPRESA })).expect(422);
    await g.put("/pdv/fiscal/emitente", emitente(ids.empresa)).expect(200);
    await expect(prisma.fiscalCertificado.delete({ where: { id: guardado.id } })).rejects.toThrow();
  });

  test("fiscal: produção pede liberação, certificado e CSC de produção", async () => {
    const g = como("gerente");
    process.env.FISCAL_PRODUCAO_LIBERADA = "sim";
    try {
      const semCsc = await g.put("/pdv/fiscal/emitente", emitente(ids.empresa, { ambiente: "PRODUCAO" })).expect(422);
      expect(semCsc.body.message).toMatch(/CSC de produção/);
      await g.put("/pdv/fiscal/csc", { ambiente: "PRODUCAO", idCsc: "2", csc: "ZZZZ0123456789ZZZZ" }).expect(200);
      await g.put("/pdv/fiscal/emitente", emitente(ids.empresa, { ambiente: "PRODUCAO" })).expect(200);
    } finally {
      delete process.env.FISCAL_PRODUCAO_LIBERADA;
    }
    // Volta para homologação: os testes não deixam nada "em produção".
    await g.put("/pdv/fiscal/emitente", emitente(ids.empresa)).expect(200);
  });

  test("fiscal: cadastro fiscal do produto, completude pelo regime e aplicação em lote", async () => {
    const g = como("gerente");
    const antes = await g.get("/pdv/fiscal/produtos?situacao=incompletos").expect(200);
    expect(antes.body.map((p: { id: string }) => p.id)).toEqual(expect.arrayContaining([ids.prato, ids.suco]));

    await g.put(`/pdv/fiscal/produtos/${ids.prato}`, { ncm: "2106909", cfop: "5102" }).expect(400);
    await g.put(`/pdv/fiscal/produtos/${ids.prato}`, { cfop: "6102" }).expect(400);
    await g.put(`/pdv/fiscal/produtos/${ids.prato}`, { cstIcms: "00", csosn: "102" }).expect(400);
    await g.put("/pdv/fiscal/produtos/nao-existe", { ncm: "21069090" }).expect(404);

    const parcial = await g.put(`/pdv/fiscal/produtos/${ids.prato}`, { ncm: "2106.90.90", cfop: "5102", origem: 0 }).expect(200);
    expect(parcial.body).toMatchObject({ ncm: "21069090", completo: false, pendencias: ["CSOSN"] });
    // CST do ICMS no Simples não completa, e o banco recusa os dois juntos mesmo vindo em passos separados.
    await g.put(`/pdv/fiscal/produtos/${ids.prato}`, { cstIcms: "00" }).expect(200);
    await g.put(`/pdv/fiscal/produtos/${ids.prato}`, { csosn: "102" }).expect(422);
    const completo = await g.put(`/pdv/fiscal/produtos/${ids.prato}`, { cstIcms: "", csosn: "102" }).expect(200);
    expect(completo.body).toMatchObject({ completo: true, pendencias: [], cstIcms: null, semTributoAproximado: true });

    // Substituição tributária pede CEST.
    const st = await g.put(`/pdv/fiscal/produtos/${ids.suco}`, { ncm: "22029900", cfop: "5405", origem: 0, csosn: "500" }).expect(200);
    expect(st.body.pendencias).toEqual(["CEST (obrigatório na substituição tributária)"]);
    // Origem vazia ou nula apaga o campo (não vira 0 = "nacional" por engano).
    for (const vazio of [null, ""]) {
      const limpo = await g.put(`/pdv/fiscal/produtos/${ids.suco}`, { origem: vazio }).expect(200);
      expect(limpo.body).toMatchObject({ origem: null });
      expect(limpo.body.pendencias).toContain("origem");
      await g.put(`/pdv/fiscal/produtos/${ids.suco}`, { origem: "0" }).expect(200);
    }

    await g.post("/pdv/fiscal/produtos/aplicar", { produtoIds: [ids.prato, ids.suco], campos: {} }).expect(422);
    await g.post("/pdv/fiscal/produtos/aplicar", { produtoIds: [ids.prato, "nao-existe"], campos: { cest: "0300700" } }).expect(404);
    const lote = await g.post("/pdv/fiscal/produtos/aplicar", { produtoIds: [ids.prato, ids.suco], campos: { cest: "0300700" } }).expect(200);
    expect(lote.body).toEqual({ aplicados: 2 });
    const depois = await g.get("/pdv/fiscal/produtos?situacao=completos").expect(200);
    const completos = depois.body.filter((p: { id: string }) => [ids.prato, ids.suco].includes(p.id));
    expect(completos).toHaveLength(2);
    // Só o campo enviado mudou: o NCM do prato continua o mesmo.
    expect(completos.find((p: { id: string }) => p.id === ids.prato)).toMatchObject({ ncm: "21069090", cest: "0300700", csosn: "102" });

    // No regime normal, o mesmo cadastro fica incompleto (CST, cClassTrib, CST do IBS/CBS).
    await g.put("/pdv/fiscal/emitente", emitente(ids.empresa, { crt: "NORMAL" })).expect(200);
    const normal = await g.get("/pdv/fiscal/produtos").expect(200);
    expect(normal.body.find((p: { id: string }) => p.id === ids.prato).pendencias)
      .toEqual(["CST do ICMS", "CSOSN não se usa no regime normal", "cClassTrib", "CST do IBS/CBS"]);
    await g.put("/pdv/fiscal/emitente", emitente(ids.empresa)).expect(200);
    const resumo = await g.get("/pdv/fiscal/cadastros").expect(200);
    expect(resumo.body.produtos.completos).toBeGreaterThanOrEqual(2);
  });

  test("fiscal: tabela de tributos aproximados por pedaços, sem duplicar", async () => {
    const g = como("gerente");
    const pedaco = {
      versao: "26.1.A", fonte: "IBPT", vigenciaInicio: "2026-11-01", vigenciaFim: "2027-01-31",
      linhas: [
        { ncm: "21069090", ex: "", federalNacional: "13.45", federalImportado: "15,20", estadual: "18.00", municipal: "0" },
        { ncm: "22029900", ex: "01", federalNacional: "11.10", federalImportado: "12.00", estadual: "18.00", municipal: "0.00" },
      ],
    };
    await g.post("/pdv/fiscal/tributos", { ...pedaco, linhas: [{ ...pedaco.linhas[0], estadual: "101" }] }).expect(400);
    await g.post("/pdv/fiscal/tributos", { ...pedaco, vigenciaFim: "2026-10-01" }).expect(400);
    expect((await g.post("/pdv/fiscal/tributos", pedaco).expect(200)).body).toEqual({ recebidas: 2, inseridas: 2 });
    expect((await g.post("/pdv/fiscal/tributos", pedaco).expect(200)).body).toEqual({ recebidas: 2, inseridas: 0 });
    await g.post("/pdv/fiscal/tributos", { ...pedaco, vigenciaFim: "2027-02-28" }).expect(409);
    const cadastros = await g.get("/pdv/fiscal/cadastros").expect(200);
    expect(cadastros.body.tributos).toMatchObject({ versao: "26.1.A", linhas: 2, vigente: true });
    const prato = (await g.get("/pdv/fiscal/produtos").expect(200)).body.find((p: { id: string }) => p.id === ids.prato);
    expect(prato.semTributoAproximado).toBe(false);
  });

  test("fiscal: credenciadoras com uma só padrão", async () => {
    const g = como("gerente");
    const primeira = await g.post("/pdv/fiscal/credenciadoras", { nome: "Credenciadora Fictícia A", cnpj: CNPJ_OUTRA_EMPRESA, padrao: true }).expect(201);
    await g.post("/pdv/fiscal/credenciadoras", { nome: "Duplicada", cnpj: CNPJ_OUTRA_EMPRESA }).expect(409);
    await g.post("/pdv/fiscal/credenciadoras", { nome: "Inativa padrão", cnpj: CNPJ_FILIAL, padrao: true, ativo: false }).expect(422);
    const segunda = await g.post("/pdv/fiscal/credenciadoras", { nome: "Credenciadora Fictícia B", cnpj: CNPJ_CREDENCIADORA, padrao: true }).expect(201);
    const lista = await prisma.pdvCredenciadora.findMany({ where: { padrao: true } });
    expect(lista.map((c) => c.id)).toEqual([segunda.body.id]);
    await g.put(`/pdv/fiscal/credenciadoras/${primeira.body.id}`, { nome: "Credenciadora Fictícia A", cnpj: CNPJ_OUTRA_EMPRESA, ativo: false }).expect(200);
    ids.credenciadoraInativa = primeira.body.id;
  });
}
