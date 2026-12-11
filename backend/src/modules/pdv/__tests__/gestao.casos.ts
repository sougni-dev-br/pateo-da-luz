// Casos da fase A1, PR (f): gestão no aparelho sem o ERP (nome e senha do gestor a cada ação) e o código de
// cadastro de senha (§8.4). Rodam DENTRO de pdv.integracao.test.ts, com o 2º turno aberto (mesmo banco de teste e
// limpeza). Dados fictícios.
import type { AddressInfo } from "node:net";
import { app } from "../../../app.js";
import { createHash, randomUUID } from "node:crypto";

import { expect, test } from "vitest";
import type { Test } from "supertest";

import { prisma } from "../../../config/database.js";
import { MAX_FALHAS_CODIGO_SENHA_POR_APARELHO, zerarLimitesDePareamento } from "../pareamento.limite.js";

type Cliente = { get: (rota: string) => Test; post: (rota: string, corpo?: object) => Test; put?: (rota: string, corpo: object) => Test };
type Como = (quem: "gerente" | "caixa" | "leitor" | "estoque" | null) => Cliente;
type Ap = (token?: string) => Cliente;
type Contexto = { gerenteId: string; caixaId: string; senhaCaixa: string; pin: string; gerarCodigo: (terminalId: string) => Promise<string> };

const sha256 = (valor: string) => createHash("sha256").update(valor).digest("hex");
const SENHA_NOVA = "583920";
/** CNPJ fictício, com dígitos válidos, só para a credenciadora cadastrada pela gestão do aparelho. */
const CNPJ_DA_GESTAO = "47381526000122";
const SO_VENDE = { view: true, create: true, edit: false, delete: false, approve: false, admin: false };
const SO_VER = { ...SO_VENDE, create: false };
const ADMINISTRA = { view: true, create: true, edit: true, delete: true, approve: false, admin: true };

export function casosDaGestaoNoAparelho(como: Como, ap: Ap, { gerenteId, caixaId, senhaCaixa, pin, gerarCodigo }: Contexto) {
  const marca = randomUUID().slice(0, 8);
  const ids: Record<string, string> = {};
  let token = "";
  /** O aparelho com o gestor digitado em cada requisição, como a tela faz. */
  const gestao = (gestorId: string, senha: string) => {
    const h = { Authorization: `Bearer ${token}`, "X-Pdv-Gestor": gestorId, "X-Pdv-Gestor-Senha": senha };
    return {
      get: (rota: string) => ap(token).get(`/gestao${rota}`).set(h),
      post: (rota: string, corpo: object = {}) => ap(token).post(`/gestao${rota}`, corpo).set(h),
      put: (rota: string, corpo: object) => ap(token).put!(`/gestao${rota}`, corpo).set(h),
    };
  };
  const doGerente = () => gestao(gerenteId, pin);
  const gerarPeloAparelho = async (pessoaId: string) => (await doGerente().post(`/cadastros/pessoas/${pessoaId}/codigo-senha`).expect(201)).body as { codigo: string; expiraEm: string; pessoa: string };

  test("A1 (f) gestão no aparelho: sem nome e senha não entra; senha errada conta; o gestor entra a cada ação", async () => {
    zerarLimitesDePareamento();
    const terminal = (await como("gerente").post("/pdv/cadastros/terminais", { nome: `Tablet da gestão ${marca}`, tipo: "CAIXA" }).expect(201)).body.id;
    token = (await ap().post("/parear", { codigo: await gerarCodigo(terminal) }).expect(201)).body.token;
    ids.aparelho = (await prisma.pdvAparelho.findFirstOrThrow({ where: { terminalId: terminal } })).id;

    const eu = await ap(token).get("/eu").expect(200);
    expect(eu.body.gestores.map((g: { id: string }) => g.id)).toContain(gerenteId);
    expect(JSON.stringify(eu.body)).not.toMatch(/senhaHash|codigoHash/);

    const sem = await ap(token).get("/gestao/cadastros/pessoas").expect(401);
    expect(sem.body.code).toBe("GESTOR_NECESSARIO");
    await ap().get("/gestao/cadastros/pessoas").set({ "X-Pdv-Gestor": gerenteId, "X-Pdv-Gestor-Senha": pin }).expect(401);
    const errada = await gestao(gerenteId, "907312").get("/cadastros/pessoas").expect(403);
    expect(errada.body.code).toBe("GESTOR_NEGADO");
    expect((await prisma.pdvSenha.findUniqueOrThrow({ where: { pessoaId: gerenteId } })).tentativasFalhas).toBe(1);

    const lista = await doGerente().get("/cadastros/pessoas").expect(200);
    expect(lista.body.length).toBeGreaterThan(0);
    expect((await prisma.pdvSenha.findUniqueOrThrow({ where: { pessoaId: gerenteId } })).tentativasFalhas).toBe(0);
    expect((await doGerente().get("/eu").expect(200)).body.pessoa.id).toBe(gerenteId);
    await doGerente().get("/estado").expect(200);
    // Turno já aberto: a rota existe e chega ao serviço, que recusa.
    expect((await doGerente().post("/turno/abrir", { fundoTroco: "0.00" })).status).not.toBeOneOf([401, 403, 404, 428]);
  });

  test("quem só vê os relatórios entra com a própria senha, e só neles", async () => {
    const linha = { ver: false, criar: false, editar: false, excluir: false, aprovar: false, administrar: false };
    const antes = await prisma.pdvPessoaPermissao.findMany({ where: { pessoaId: caixaId } });
    const permitir = (chave: string, ver: boolean) => prisma.pdvPessoaPermissao.upsert({
      where: { pessoaId_chave: { pessoaId: caixaId, chave } }, update: { ...linha, ver }, create: { pessoaId: caixaId, chave, ...linha, ver },
    });
    await permitir("pdv-cadastros", false);
    await permitir("pdv-relatorios", true);
    const caixa = gestao(caixaId, senhaCaixa);
    await caixa.get("/relatorios/painel?de=2000-01-01").expect(200);
    await caixa.get("/eu").expect(200);
    await caixa.get("/cadastros/pessoas").expect(403);
    await caixa.get("/estado").expect(403);
    // O aviso ao vivo abre só com o aparelho pareado, sem ninguém identificado.
    const servidor = app.listen(0);
    const parar = new AbortController();
    try {
      const { port } = servidor.address() as AddressInfo;
      const aviso = await fetch(`http://127.0.0.1:${port}/pdv-aparelho/ao-vivo`, { headers: { Authorization: `Bearer ${token}` }, signal: parar.signal });
      expect(aviso.status).toBe(200);
      expect((await fetch(`http://127.0.0.1:${port}/pdv-aparelho/ao-vivo`)).status).toBe(401);
    } finally {
      parar.abort();
      servidor.closeAllConnections();
      servidor.close();
    }
    // Na lista do aparelho ele aparece só para o relatório; o gestor dos cadastros, só para a gestão se não vê relatório.
    const { gestores } = (await ap(token).get("/eu").expect(200)).body as { gestores: Array<{ id: string; cadastros: boolean; relatorios: boolean }> };
    expect(gestores.find((x) => x.id === caixaId)).toMatchObject({ cadastros: false, relatorios: true });
    expect(gestores.find((x) => x.id === gerenteId)).toMatchObject({ cadastros: true });
    await permitir("pdv-relatorios", false);
    await caixa.get("/relatorios/painel?de=2000-01-01").expect(403);
    // Deixa o caixa como estava para os casos seguintes.
    await prisma.pdvPessoaPermissao.deleteMany({ where: { pessoaId: caixaId, chave: "pdv-relatorios" } });
    if (!antes.some((p) => p.chave === "pdv-cadastros")) await prisma.pdvPessoaPermissao.deleteMany({ where: { pessoaId: caixaId, chave: "pdv-cadastros" } });
  });

  test("A1 (h) fiscal na gestão do aparelho: sem o ERP, no nome do gestor e com a regra de rota do /pdv", async () => {
    await gestao(gerenteId, "907312").get("/fiscal/cadastros").expect(403);
    const cadastros = (await doGerente().get("/fiscal/cadastros").expect(200)).body as { emitirNfce: boolean; temErp: boolean };
    expect(cadastros).toHaveProperty("temErp");
    await doGerente().get("/fiscal/produtos?situacao=incompletos").expect(200);
    // A chave com o mesmo valor passa pela rota e não muda nada para os outros casos.
    await doGerente().put("/fiscal/emissao", { emitirNfce: cadastros.emitirNfce }).expect(200);
    const nova = await doGerente().post("/fiscal/credenciadoras", { nome: `Credenciadora da gestão ${marca}`, cnpj: CNPJ_DA_GESTAO }).expect(201);
    const trilha = await prisma.pdvAuditoria.findFirstOrThrow({ where: { acao: "PDV_CREDENCIADORA_CRIADA", entidadeId: nova.body.id } });
    expect(trilha).toMatchObject({ pessoaId: gerenteId, origem: "PDV" });
    // Zod de sempre: corpo inválido não chega ao serviço.
    await doGerente().put("/fiscal/emitente", { cnpj: "x" }).expect(400);
  });

  test("A1 (f) gestão no aparelho: cadastrar pessoa fica no nome do gestor, com o aparelho na trilha", async () => {
    const nova = await doGerente().post("/cadastros/pessoas", { clientId: randomUUID(), nome: `Pessoa do código ${marca}` }).expect(201);
    ids.pessoa = nova.body.id;
    // Só vende: ajuste individual sem "pdv-cadastros" administrar.
    await como("gerente").put!(`/pdv/cadastros/pessoas/${ids.pessoa}`, { clientId: randomUUID(), ajustes: { pdv: SO_VENDE } }).expect(200);
    const trilha = await prisma.pdvAuditoria.findFirstOrThrow({ where: { entidadeId: ids.pessoa }, orderBy: { em: "desc" } });
    expect(trilha.pessoaId).toBe(gerenteId);
  });

  test("A1 (f) código de cadastro de senha: só o hash, um por vez, nunca para si nem para quem já tem senha", async () => {
    const primeiro = await gerarPeloAparelho(ids.pessoa);
    expect(primeiro.codigo).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const segundo = await gerarPeloAparelho(ids.pessoa);
    ids.primeiro = primeiro.codigo;
    ids.codigo = segundo.codigo;
    const registros = await prisma.pdvCodigoSenha.findMany({ where: { pessoaId: ids.pessoa } });
    expect(registros).toHaveLength(2);
    expect(registros.filter((r) => !r.canceladoEm)).toHaveLength(1);
    expect(registros.map((r) => r.codigoHash)).toContain(sha256(segundo.codigo.replace("-", "")));
    expect(JSON.stringify(registros)).not.toContain(segundo.codigo.replace("-", ""));
    const gerado = await prisma.pdvEvento.findFirstOrThrow({ where: { tipo: "CODIGO_SENHA_GERADO", depois: { path: ["pessoa"], equals: ids.pessoa } }, orderBy: { em: "desc" } });
    expect(gerado).toMatchObject({ operadorId: gerenteId, aparelhoId: ids.aparelho, forma: "SENHA_PDV" });

    await doGerente().post(`/cadastros/pessoas/${gerenteId}/codigo-senha`).expect(403);
    await doGerente().post(`/cadastros/pessoas/${caixaId}/codigo-senha`).expect(409);
    // Quem aprova ou administra não recebe código (um gestor sozinho criaria uma "segunda pessoa" para aprovar).
    const comPoder = await doGerente().post("/cadastros/pessoas", { clientId: randomUUID(), nome: `Supervisora ${marca}` }).expect(201);
    await como("gerente").put!(`/pdv/cadastros/pessoas/${comPoder.body.id}`, { clientId: randomUUID(), ajustes: { pdv: SO_VENDE, "pdv-supervisao": { ...SO_VENDE, approve: true } } }).expect(200);
    const recusa = await doGerente().post(`/cadastros/pessoas/${comPoder.body.id}/codigo-senha`).expect(409);
    expect(recusa.body.message).toMatch(/aprova ou administra/);
    // Pelo /pdv do ERP também, com a mesma regra.
    await como("leitor").post(`/pdv/cadastros/pessoas/${ids.pessoa}/codigo-senha`).expect(403);

    const grade = (await ap(token).get("/eu").expect(200)).body.pessoas as Array<{ id: string; cadastrarSenha: boolean }>;
    expect(grade.find((p) => p.id === ids.pessoa)?.cadastrarSenha).toBe(true);
  });

  test("A1 (f) código de cadastro de senha: só na entrada de quem recebeu, senha fraca não gasta, uso único", async () => {
    const pc = ap(token);
    const naEntradaDoCaixa = await pc.post("/codigo-senha", { pessoaId: caixaId, codigo: ids.codigo, senha: SENHA_NOVA }).expect(403);
    expect(naEntradaDoCaixa.body.message).toMatch(/Código inválido/);
    expect(await prisma.pdvEvento.count({ where: { tipo: "CODIGO_SENHA_FALHOU", operadorId: caixaId, aparelhoId: ids.aparelho } })).toBe(1);
    await pc.post("/codigo-senha", { pessoaId: ids.pessoa, codigo: ids.primeiro, senha: SENHA_NOVA }).expect(403);
    await pc.post("/codigo-senha", { pessoaId: ids.pessoa, codigo: ids.codigo, senha: "111111" }).expect(422);

    const usado = await pc.post("/codigo-senha", { pessoaId: ids.pessoa, codigo: ids.codigo.toLowerCase(), senha: SENHA_NOVA }).expect(200);
    expect(JSON.stringify(usado.body)).not.toMatch(/Hash|583920/);
    const registro = await prisma.pdvCodigoSenha.findFirstOrThrow({ where: { pessoaId: ids.pessoa, usadoEm: { not: null } } });
    expect(registro.usadoNoAparelhoId).toBe(ids.aparelho);
    const evento = await prisma.pdvEvento.findFirstOrThrow({ where: { tipo: "CODIGO_SENHA_USADO", operadorId: ids.pessoa } });
    expect(evento).toMatchObject({ aparelhoId: ids.aparelho, forma: "SENHA_PDV" });
    expect(evento.depois).toMatchObject({ geradoPor: gerenteId });
    await pc.post("/codigo-senha", { pessoaId: ids.pessoa, codigo: ids.codigo, senha: "604918" }).expect(403);
    // Já tem senha: o gestor não gera outro código sem zerar antes.
    await doGerente().post(`/cadastros/pessoas/${ids.pessoa}/codigo-senha`).expect(409);
    // Na lista do gestor, a senha aparece como vinda de código até a própria pessoa trocar.
    const lista = (await doGerente().get("/cadastros/pessoas").expect(200)).body as Array<{ id: string; senhaPorCodigo: { geradoPorId: string } | null }>;
    expect(lista.find((p) => p.id === ids.pessoa)?.senhaPorCodigo).toMatchObject({ geradoPorId: gerenteId });
  });

  test("A1 (f) código de cadastro de senha: a primeira identificação avisa; a segunda não", async () => {
    const primeira = await ap(token).post("/identificar", { operadorId: ids.pessoa, senha: SENHA_NOVA }).expect(200);
    expect(primeira.body.senhaPorCodigo).toMatchObject({ aparelho: expect.any(String) });
    expect(new Date(primeira.body.senhaPorCodigo.definidaEm).getTime()).toBeGreaterThan(0);
    const segunda = await ap(token).post("/identificar", { operadorId: ids.pessoa, senha: SENHA_NOVA }).expect(200);
    expect(segunda.body.senhaPorCodigo).toBeNull();
    // Sem "pdv-cadastros" administrar, a senha certa não abre a gestão.
    const vendedora = await gestao(ids.pessoa, SENHA_NOVA).get("/cadastros/pessoas").expect(403);
    expect(vendedora.body.message).toMatch(/administra os cadastros/);
  });

  test("A1 (h) fiscal na gestão do aparelho: administrar os cadastros não basta para administrar o fiscal", async () => {
    const ajustar = (ajustes: object) => como("gerente").put!(`/pdv/cadastros/pessoas/${ids.pessoa}`, { clientId: randomUUID(), ajustes }).expect(200);
    await ajustar({ pdv: SO_VENDE, "pdv-cadastros": ADMINISTRA, "pdv-fiscal": { ...SO_VER, edit: true } });
    try {
      const gestora = gestao(ids.pessoa, SENHA_NOVA);
      await gestora.get("/fiscal/cadastros").expect(200);
      await gestora.put("/fiscal/emissao", { emitirNfce: false }).expect(403);
      await gestora.post("/fiscal/credenciadoras", { nome: `Sem poder ${marca}`, cnpj: CNPJ_DA_GESTAO }).expect(403);
      // Editar alcança só o cadastro fiscal do produto: a rota passa e chega ao serviço.
      const produto = await prisma.pdvProduto.findFirstOrThrow({ select: { id: true } });
      expect((await gestora.put(`/fiscal/produtos/${produto.id}`, {})).status).not.toBeOneOf([401, 403, 404]);
    } finally {
      await ajustar({ pdv: SO_VENDE });
    }
  });

  test("A1 (f) código de cadastro de senha: vencido não vale; erros demais param o aparelho por 10 minutos", async () => {
    await prisma.pdvSenha.update({ where: { pessoaId: gerenteId }, data: { tentativasFalhas: 0, bloqueadoAte: null } });
    const outra = await doGerente().post("/cadastros/pessoas", { clientId: randomUUID(), nome: `Pessoa vencida ${marca}` }).expect(201);
    await como("gerente").put!(`/pdv/cadastros/pessoas/${outra.body.id}`, { clientId: randomUUID(), ajustes: { pdv: SO_VENDE } }).expect(200);
    const vencido = await gerarPeloAparelho(outra.body.id);
    await prisma.pdvCodigoSenha.updateMany({ where: { pessoaId: outra.body.id, usadoEm: null, canceladoEm: null }, data: { criadoEm: new Date(Date.now() - 20 * 60_000), expiraEm: new Date(Date.now() - 10 * 60_000) } });
    await ap(token).post("/codigo-senha", { pessoaId: outra.body.id, codigo: vencido.codigo, senha: SENHA_NOVA }).expect(403);

    const valido = await gerarPeloAparelho(outra.body.id);
    let status = 0;
    for (let i = 0; i < MAX_FALHAS_CODIGO_SENHA_POR_APARELHO + 1 && status !== 429; i += 1) {
      status = (await ap(token).post("/codigo-senha", { pessoaId: outra.body.id, codigo: "ABCD-EFGH", senha: SENHA_NOVA })).status;
    }
    expect(status).toBe(429);
    // Nem o código certo entra por este aparelho agora, e ele continua valendo.
    await ap(token).post("/codigo-senha", { pessoaId: outra.body.id, codigo: valido.codigo, senha: SENHA_NOVA }).expect(429);
    expect(await prisma.pdvCodigoSenha.count({ where: { pessoaId: outra.body.id, usadoEm: null, canceladoEm: null } })).toBe(1);
    zerarLimitesDePareamento();
  });

  test("A1 (f) código de cadastro de senha: desligar a pessoa cancela o código pendente", async () => {
    const outra = await doGerente().post("/cadastros/pessoas", { clientId: randomUUID(), nome: `Pessoa desligada ${marca}` }).expect(201);
    await como("gerente").put!(`/pdv/cadastros/pessoas/${outra.body.id}`, { clientId: randomUUID(), ajustes: { pdv: SO_VENDE } }).expect(200);
    const codigo = await gerarPeloAparelho(outra.body.id);
    await doGerente().post(`/cadastros/pessoas/${outra.body.id}/desligar`, { clientId: randomUUID(), motivo: "saiu da casa" }).expect(200);
    expect(await prisma.pdvCodigoSenha.count({ where: { pessoaId: outra.body.id, usadoEm: null, canceladoEm: null } })).toBe(0);
    await ap(token).post("/codigo-senha", { pessoaId: outra.body.id, codigo: codigo.codigo, senha: SENHA_NOVA }).expect(403);
    zerarLimitesDePareamento();
  });
}
