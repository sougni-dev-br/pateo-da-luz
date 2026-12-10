// Casos da fase A1, PR (e): trilha própria das ações de gestão (PdvAuditoria) com cópia no AuditLog e a contagem do
// resumo; do PR (g): categorias próprias do PDV e as chaves da contração. Rodam DENTRO de pdv.integracao.test.ts
// (mesmo banco de teste e limpeza).
// Dados fictícios.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, expect, test } from "vitest";
import type { Test } from "supertest";

import { prisma } from "../../../config/database.js";
import { usarPonte } from "../erp/ponte.js";
import { ponteErp } from "../erp/ponte-erp.js";
import { ponteVazia } from "../erp/ponte-vazia.js";
import { dadosDoTurno } from "../resumo.texto.js";
import { aguardarCopiaDaTrilha, auditar, copiarTrilhaParaErp, registrarNaTrilha } from "../trilha.service.js";
import type { Autor } from "../pdv.erros.js";

type Cliente = { get: (rota: string) => Test; post: (rota: string, corpo?: object) => Test };
type Como = (quem: "gerente" | "caixa" | "leitor" | "estoque" | null) => Cliente;

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "scripts", "pdv-a1-preencher.sql");

/** O passo 0 do script de preenchimento (cópia do AuditLog para a PdvAuditoria), sem comentários. */
function passoZeroDoPreenchimento() {
  const texto = readFileSync(SCRIPT, "utf8");
  const trecho = texto.slice(texto.indexOf("-- 0."), texto.indexOf("-- ── Preenchimento da A1"));
  return trecho.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").trim().replace(/;$/, "");
}

export function casosDaTrilha(como: Como, gerenteId: string) {
  const marca = randomUUID().slice(0, 8);
  const autor: Autor = { userId: gerenteId, ipAddress: "127.0.0.1", userAgent: "teste", forma: "LOGIN", contaLogadaId: gerenteId, pessoaDaContaLogadaId: gerenteId };

  afterEach(async () => {
    await aguardarCopiaDaTrilha();
    usarPonte(ponteErp);
  });

  test("A1 (e): a ação de gestão grava na PdvAuditoria e copia no AuditLog com o MESMO id (D-A1-13)", async () => {
    const criada = (await como("gerente").post("/pdv/cadastros/pessoas", { clientId: randomUUID(), nome: `Trilha ${marca}` }).expect(201)).body;
    const linha = await prisma.pdvAuditoria.findFirst({ where: { acao: "PDV_PESSOA_CRIADA", entidadeId: criada.id } });
    expect(linha).toMatchObject({ origem: "PDV", pessoaId: gerenteId, usuarioErpId: gerenteId, entidade: "PdvPessoa" });
    expect(linha?.copiadaParaErpEm).toBeInstanceOf(Date);
    const copia = await prisma.auditLog.findUnique({ where: { id: linha!.id } });
    expect(copia).toMatchObject({ action: "PDV_PESSOA_CRIADA", userId: gerenteId, entityId: criada.id });
    expect(copia?.createdAt.getTime()).toBe(linha!.em.getTime());

    // O preenchimento rodado de novo não duplica: a linha do AuditLog já está na PdvAuditoria com o mesmo id.
    // (O passo também copia o que o fiscal ainda grava direto no AuditLog: por isso a conta é desta ação.)
    await prisma.$executeRawUnsafe(passoZeroDoPreenchimento());
    expect(await prisma.pdvAuditoria.count({ where: { acao: "PDV_PESSOA_CRIADA", entidadeId: criada.id } })).toBe(1);
    expect(await prisma.pdvAuditoria.findUnique({ where: { id: linha!.id }, select: { origem: true } })).toEqual({ origem: "PDV" });
  });

  test("A1 (e): o passo 0 do preenchimento dá a conta certa: pessoa só do PDV (fiscal) fica sem conta do ERP", async () => {
    const so = await prisma.pdvPessoa.create({ data: { nome: `Só do PDV ${marca}`, origem: "PDV" } });
    const id = randomUUID();
    // O fiscal (até o PR (g)) grava o id da pessoa em userId, direto no AuditLog.
    await prisma.auditLog.create({ data: { id, userId: so.id, action: "FISCAL_TESTE_TRILHA", entity: "NotaFiscal" } });
    await prisma.$executeRawUnsafe(passoZeroDoPreenchimento());
    expect(await prisma.pdvAuditoria.findUnique({ where: { id }, select: { pessoaId: true, usuarioErpId: true, origem: true } }))
      .toEqual({ pessoaId: so.id, usuarioErpId: null, origem: "AUDITLOG" });
  });

  test("A1 (e): cópia que falha não desfaz a ação; a próxima rodada copia", async () => {
    usarPonte({ ...ponteErp, auditarNoErp: async () => { throw new Error("ERP fora do ar (teste)"); } });
    const criada = (await como("gerente").post("/pdv/cadastros/pessoas", { clientId: randomUUID(), nome: `Sem cópia ${marca}` }).expect(201)).body;
    const linha = await prisma.pdvAuditoria.findFirst({ where: { acao: "PDV_PESSOA_CRIADA", entidadeId: criada.id } });
    expect(linha?.copiadaParaErpEm).toBeNull();
    expect(await prisma.auditLog.findUnique({ where: { id: linha!.id } })).toBeNull();

    usarPonte(ponteErp);
    await copiarTrilhaParaErp();
    expect((await prisma.pdvAuditoria.findUnique({ where: { id: linha!.id } }))?.copiadaParaErpEm).toBeInstanceOf(Date);
    expect(await prisma.auditLog.findUnique({ where: { id: linha!.id }, select: { action: true } })).toEqual({ action: "PDV_PESSOA_CRIADA" });
    // Copiar de novo não duplica nem falha.
    await copiarTrilhaParaErp();
    expect(await prisma.auditLog.count({ where: { id: linha!.id } })).toBe(1);
  });

  test("A1 (e): dentro de transação a linha entra com a ação e é copiada depois; sem ERP, não há cópia", async () => {
    const id = await prisma.$transaction((tx) => registrarNaTrilha(tx, autor, { acao: "PDV_TESTE_TRILHA", entidade: "Teste", depois: { marca } }));
    expect((await prisma.pdvAuditoria.findUnique({ where: { id } }))?.depois).toEqual({ marca });
    await copiarTrilhaParaErp();
    const copia = await prisma.auditLog.findUnique({ where: { id } });
    expect(copia?.newValue).toMatchObject({ marca, nomeDaPessoa: expect.any(String) });

    usarPonte(ponteVazia);
    await auditar(autor, { acao: "PDV_TESTE_SEM_ERP", entidade: "Teste", entidadeId: marca });
    const semErp = await prisma.pdvAuditoria.findFirst({ where: { acao: "PDV_TESTE_SEM_ERP", entidadeId: marca } });
    expect(semErp?.copiadaParaErpEm).toBeNull();
    expect(await prisma.auditLog.findUnique({ where: { id: semErp!.id } })).toBeNull();
    // A linha pendente fica para quando houver ERP (aqui, a ponte do ERP volta e copia).
    usarPonte(ponteErp);
    await copiarTrilhaParaErp();
    expect(await prisma.auditLog.count({ where: { id: semErp!.id } })).toBe(1);
  });

  test("A1 (g): categorias próprias do PDV; a categoria nova do ERP não entra mais (o espelho parou)", async () => {
    // `como` troca quem está logado para as próximas requisições: o leitor vem antes do cliente do gerente.
    await como("leitor").post("/pdv/cadastros/categorias", { nome: `Bebidas ${marca}` }).expect(403);
    const g = como("gerente");
    const criada = await g.post("/pdv/cadastros/categorias", { nome: `Bebidas ${marca}`, ordem: 3 }).expect(201);
    expect(criada.body).toMatchObject({ nome: `Bebidas ${marca}`, ordem: 3, ativa: true, veioDoErp: false });
    const doErp = await prisma.dishCategory.create({ data: { name: `Sucos do ERP ${marca}` } });
    let cadastros = (await g.get("/pdv/cadastros").expect(200)).body as {
      categorias: Array<{ id: string; name: string }>; categoriasDoPdv: Array<{ id: string; ativa: boolean; produtos: number }>;
    };
    expect(cadastros.categorias.find((c) => c.id === criada.body.id)?.name).toBe(`Bebidas ${marca}`);
    expect(cadastros.categorias.some((c) => c.id === doErp.id)).toBe(false);
    expect(await prisma.pdvCategoria.findUnique({ where: { id: doErp.id } })).toBeNull();
    // Produto só aceita categoria do PDV: a do ERP é "inexistente".
    await g.post("/pdv/cadastros/produtos", { nome: "Água", categoriaId: doErp.id, precoBase: "4" }).expect(422);
    await g.post("/pdv/cadastros/produtos", { nome: "Água", categoriaId: criada.body.id, precoBase: "4" }).expect(201);

    const g2 = g as Cliente & { put: (rota: string, corpo: object) => Test };
    await g2.put(`/pdv/cadastros/categorias/${randomUUID()}`, { nome: "Nenhuma" }).expect(404);
    await g2.put(`/pdv/cadastros/categorias/${criada.body.id}`, { nome: `Bebidas geladas ${marca}`, ordem: 3, ativa: false }).expect(200);
    cadastros = (await g.get("/pdv/cadastros").expect(200)).body;
    expect(cadastros.categorias.some((c) => c.id === criada.body.id)).toBe(false);
    expect(cadastros.categoriasDoPdv.find((c) => c.id === criada.body.id)).toMatchObject({ ativa: false, produtos: 1 });
    const trilha = await prisma.pdvAuditoria.findMany({ where: { entidade: "PdvCategoria", entidadeId: criada.body.id }, orderBy: { em: "asc" } });
    expect(trilha.map((t) => t.acao)).toEqual(["PDV_CATEGORIA_CRIADA", "PDV_CATEGORIA_ALTERADA"]);
    expect(trilha[1].antes).toMatchObject({ nome: `Bebidas ${marca}`, ativa: true });
  });

  test("grupos em árvore: código automático, cor, sem ciclo, e a venda recebe os grupos ativos", async () => {
    const g = como("gerente") as Cliente & { put: (rota: string, corpo: object) => Test };
    const bebidas = (await g.post("/pdv/cadastros/categorias", { nome: `Bebidas ${marca}`, cor: "#1f7a8c" }).expect(201)).body;
    const cervejas = (await g.post("/pdv/cadastros/categorias", { nome: "Cervejas", paiId: bebidas.id }).expect(201)).body;
    const artesanais = (await g.post("/pdv/cadastros/categorias", { nome: "Artesanais", paiId: cervejas.id }).expect(201)).body;
    expect(bebidas.cor).toBe("#1F7A8C");
    expect([cervejas.codigo, artesanais.codigo]).toEqual([bebidas.codigo + 1, bebidas.codigo + 2]);
    await g.post("/pdv/cadastros/categorias", { nome: "Cor ruim", cor: "azul" }).expect(400);
    await g.post("/pdv/cadastros/categorias", { nome: "Sem pai", paiId: randomUUID() }).expect(422);
    // Sem ciclo: nem dentro de si, nem dentro de um subgrupo seu.
    await g.put(`/pdv/cadastros/categorias/${bebidas.id}`, { nome: bebidas.nome, paiId: bebidas.id }).expect(422);
    await g.put(`/pdv/cadastros/categorias/${bebidas.id}`, { nome: bebidas.nome, paiId: artesanais.id }).expect(422);
    // O código não muda ao alterar; o produto mostra o caminho do grupo.
    const movido = await g.put(`/pdv/cadastros/categorias/${artesanais.id}`, { nome: "Artesanais", paiId: bebidas.id, codigo: 1 }).expect(200);
    expect(movido.body).toMatchObject({ codigo: artesanais.codigo, paiId: bebidas.id });
    await g.post("/pdv/cadastros/produtos", { nome: `IPA ${marca}`, categoriaId: artesanais.id, precoBase: "18" }).expect(201);
    const cadastros = (await g.get("/pdv/cadastros").expect(200)).body as { produtos: Array<{ nome: string; categoria: string }>; categoriasDoPdv: Array<{ id: string; nivel: number; caminho: string }> };
    expect(cadastros.produtos.find((p) => p.nome === `IPA ${marca}`)?.categoria).toBe(`Bebidas ${marca} › Artesanais`);
    expect(cadastros.categoriasDoPdv.find((c) => c.id === artesanais.id)).toMatchObject({ nivel: 1, caminho: `Bebidas ${marca} › Artesanais` });
    // Grupo com subgrupo ativo não desativa; subgrupo ativo não fica dentro de grupo desativado.
    await g.put(`/pdv/cadastros/categorias/${bebidas.id}`, { nome: bebidas.nome, ativa: false }).expect(409);
    await g.put(`/pdv/cadastros/categorias/${cervejas.id}`, { nome: "Cervejas", paiId: bebidas.id, ativa: false }).expect(200);
    await g.put(`/pdv/cadastros/categorias/${artesanais.id}`, { nome: "Artesanais", paiId: cervejas.id }).expect(422);
    // Subgrupo que já estava sob um grupo desativado (como pode vir do cardápio do ERP) continua editável no lugar.
    const sob = await prisma.pdvCategoria.create({ data: { nome: "Ales", paiId: cervejas.id } });
    await g.put(`/pdv/cadastros/categorias/${sob.id}`, { nome: "Ales inglesas", paiId: cervejas.id }).expect(200);
    const catalogo = (await g.get("/pdv/catalogo").expect(200)).body as { grupos: Array<{ id: string; paiId: string | null; cor: string | null }> };
    expect(catalogo.grupos.find((x) => x.id === bebidas.id)).toMatchObject({ paiId: null, cor: "#1F7A8C" });
    expect(catalogo.grupos.some((x) => x.id === cervejas.id)).toBe(false);
    const trilha = await prisma.pdvAuditoria.findFirst({ where: { entidade: "PdvCategoria", entidadeId: artesanais.id, acao: "PDV_CATEGORIA_ALTERADA" } });
    expect(trilha?.antes).toMatchObject({ paiId: cervejas.id });
    expect(trilha?.depois).toMatchObject({ paiId: bebidas.id, codigo: artesanais.codigo });
  });

  test("A1 (g): contração — senha e identificação só de pessoa do PDV; produto sem FK com o ERP", async () => {
    await expect(prisma.pdvSenha.create({ data: { pessoaId: `sem-pessoa-${marca}`, senhaHash: "x" } })).rejects.toThrow();
    const restricoes = await prisma.$queryRaw<Array<{ nome: string; alvo: string }>>`
      SELECT conname AS nome, confrelid::regclass::text AS alvo FROM pg_constraint
      WHERE contype = 'f' AND conrelid::regclass::text IN ('"PdvProduto"', '"PdvModificadorOpcao"', '"PdvSenha"', '"PdvIdentificacao"')
        AND confrelid::regclass::text NOT IN ('"PdvAparelho"', '"PdvSessao"', '"PdvProduto"')
      ORDER BY 1`;
    expect(restricoes).toEqual([
      { nome: "PdvIdentificacao_operadorId_fkey", alvo: '"PdvPessoa"' },
      { nome: "PdvModificadorOpcao_categoriaId_fkey", alvo: '"PdvCategoria"' },
      // Ambiente de produção é do próprio PDV.
      { nome: "PdvProduto_ambienteProducaoId_fkey", alvo: '"PdvAmbienteProducao"' },
      { nome: "PdvProduto_categoriaId_fkey", alvo: '"PdvCategoria"' },
      { nome: "PdvSenha_userId_fkey", alvo: '"PdvPessoa"' },
    ]);
  });

  test("A1 (e): o resumo conta a autoaprovação recusada pela trilha do PDV, não pelo AuditLog", async () => {
    const turno = await prisma.turnoCaixa.findFirst({ orderBy: { abertoEm: "desc" }, select: { id: true, abertoEm: true } });
    expect(turno).not.toBeNull();
    const recusas = async () => {
      const alerta = (await dadosDoTurno(turno!.id)).alertas.find((a) => a.includes("de autorizar a própria ação")) ?? "";
      return Number(alerta.match(/^(\d+)/)?.[1] ?? 0);
    };
    const antes = await recusas();
    // Só no AuditLog (sem passar pela trilha): não conta.
    await prisma.auditLog.create({ data: { id: randomUUID(), action: "PDV_AUTOAPROVACAO_RECUSADA", entity: "PdvSenha", createdAt: turno!.abertoEm } });
    expect(await recusas()).toBe(antes);
    // Na trilha, dentro da janela do turno: conta (é o caso da cópia do histórico, origem AUDITLOG).
    await prisma.pdvAuditoria.create({ data: { acao: "PDV_AUTOAPROVACAO_RECUSADA", entidade: "PdvSenha", em: turno!.abertoEm, origem: "AUDITLOG", copiadaParaErpEm: turno!.abertoEm } });
    expect(await recusas()).toBe(antes + 1);
  });
}
