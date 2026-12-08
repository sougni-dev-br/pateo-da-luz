// Casos da fase A1, PR (e): trilha própria das ações de gestão (PdvAuditoria) com cópia no AuditLog, espelho das
// categorias do ERP e a contagem do resumo. Rodam DENTRO de pdv.integracao.test.ts (mesmo banco de teste e limpeza).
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
    usarPonte();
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

    usarPonte();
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
    usarPonte();
    await copiarTrilhaParaErp();
    expect(await prisma.auditLog.count({ where: { id: semErp!.id } })).toBe(1);
  });

  test("A1 (e): categorias do PDV espelham o ERP (nova, renomeada, subcategoria, desativada)", async () => {
    const pai = await prisma.dishCategory.create({ data: { name: `Bebidas ${marca}`, sortOrder: 3 } });
    const filha = await prisma.dishCategory.create({ data: { name: `Sucos ${marca}`, parentId: pai.id } });
    const lista = async () => ((await como("gerente").get("/pdv/cadastros").expect(200)).body.categorias as Array<{ id: string; name: string }>);
    let categorias = await lista();
    expect(categorias.find((c) => c.id === pai.id)?.name).toBe(`Bebidas ${marca}`);
    expect(categorias.find((c) => c.id === filha.id)?.name).toBe(`Bebidas ${marca} › Sucos ${marca}`);
    expect(await prisma.pdvCategoria.findUnique({ where: { id: filha.id }, select: { categoriaErpId: true } })).toEqual({ categoriaErpId: filha.id });

    await prisma.dishCategory.update({ where: { id: pai.id }, data: { name: `Bebidas geladas ${marca}` } });
    await prisma.dishCategory.update({ where: { id: filha.id }, data: { isActive: false } });
    categorias = await lista();
    expect(categorias.find((c) => c.id === pai.id)?.name).toBe(`Bebidas geladas ${marca}`);
    expect(categorias.some((c) => c.id === filha.id)).toBe(false);
    expect(await prisma.pdvCategoria.findUnique({ where: { id: filha.id }, select: { ativa: true, nome: true } }))
      .toEqual({ ativa: false, nome: `Bebidas geladas ${marca} › Sucos ${marca}` });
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
