// Fase A1 (c) no banco local de teste (nunca produção): travas das tabelas novas, preenchimento idempotente e o
// script de papéis. Roda só com PDV_TESTE_DATABASE_URL apontando para um banco "_teste" local, já com as migrations:
//   PDV_TESTE_DATABASE_URL=postgresql://.../pdv_teste npx vitest run src/modules/pdv/a1
// As tabelas novas não aceitam DELETE: cada execução usa ids novos e o que grava fica no banco de teste.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, test, vi } from "vitest";

const URL_TESTE = vi.hoisted(() => {
  const url = process.env.PDV_TESTE_DATABASE_URL ?? "";
  const seguro = /\/[A-Za-z0-9_]+_teste(\?|$)/.test(url) && /@(127\.0\.0\.1|localhost)[:/]/.test(url);
  if (seguro) process.env.DATABASE_URL = url;
  return seguro ? url : "";
});

import { prisma } from "../../../../config/database.js";
import { aplicar, conferir, efetivoNoPdv, planejar } from "../papeis.js";
import { usarPonte } from "../../erp/ponte.js";
import { ponteErp } from "../../erp/ponte-erp.js";

// Os papéis saem dos perfis do ERP (como no script).
usarPonte(ponteErp);

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const marca = randomUUID().slice(0, 8);

/** Os comandos do preenchimento, um por um (o Prisma não manda vários num comando só). */
function comandosDoPreenchimento() {
  const sql = readFileSync(resolve(RAIZ, "scripts/pdv-a1-preencher.sql"), "utf8").replace(/\r\n/g, "\n");
  const corpo = sql.slice(sql.indexOf("-- ── Preenchimento da A1 (docs"), sql.indexOf("-- ── Preenchimento da A1 ── fim"));
  return corpo.replace(/--.*$/gm, "").split(/;\s*$/m).map((c) => c.trim()).filter(Boolean);
}

async function preencher() {
  await prisma.$transaction(comandosDoPreenchimento().map((c) => prisma.$executeRawUnsafe(c)));
}

const contar = async () => ({
  pessoas: await prisma.pdvPessoa.count(),
  categorias: await prisma.pdvCategoria.count(),
  auditoria: await prisma.pdvAuditoria.count(),
});

describe.skipIf(!URL_TESTE)("A1 (c): tabelas novas no banco local de teste", { timeout: 60_000 }, () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  test("pessoa não se apaga; código de operador só com 6 dígitos ou mais", async () => {
    const pessoa = await prisma.pdvPessoa.create({ data: { nome: `Pessoa de teste ${marca}`, origem: "PDV" } });
    await expect(prisma.pdvPessoa.delete({ where: { id: pessoa.id } })).rejects.toThrow();
    await expect(prisma.pdvPessoa.create({ data: { nome: "Código curto", origem: "PDV", codigoOperador: "123" } })).rejects.toThrow();
    await expect(prisma.pdvPessoa.create({ data: { nome: "   ", origem: "PDV" } })).rejects.toThrow();
    await expect(prisma.pdvPessoa.create({ data: { nome: "Origem errada", origem: "OUTRA" } })).rejects.toThrow();
    expect(await prisma.pdvPessoa.findUnique({ where: { id: pessoa.id } })).not.toBeNull();
  });

  test("auditoria do PDV: só se marca a cópia para o ERP, uma vez", async () => {
    const linha = await prisma.pdvAuditoria.create({ data: { acao: "PDV_TESTE_A1", entidade: "Teste", origem: "PDV" } });
    await expect(prisma.pdvAuditoria.update({ where: { id: linha.id }, data: { acao: "OUTRA" } })).rejects.toThrow(/não se reescreve/);
    const marcada = await prisma.pdvAuditoria.update({ where: { id: linha.id }, data: { copiadaParaErpEm: new Date() } });
    expect(marcada.copiadaParaErpEm).not.toBeNull();
    await expect(prisma.pdvAuditoria.update({ where: { id: linha.id }, data: { copiadaParaErpEm: new Date(Date.now() + 1000) } })).rejects.toThrow();
    await expect(prisma.pdvAuditoria.delete({ where: { id: linha.id } })).rejects.toThrow();
  });

  test("preenchimento: cria a pessoa do usuário, a do id órfão e copia a auditoria; rodar de novo não muda nada", async () => {
    const usuario = await prisma.user.create({
      data: { id: `a1-usuario-${marca}`, name: `Usuário A1 ${marca}`, email: `a1-${marca}@exemplo.test`, passwordHash: "x", role: "VISUALIZACAO" },
    });
    const deFerias = await prisma.user.create({
      data: { id: `a1-ferias-${marca}`, name: `De férias A1 ${marca}`, email: `a1-ferias-${marca}@exemplo.test`, passwordHash: "x", role: "VISUALIZACAO", isActive: false },
    });
    const orfao = `a1-orfao-${marca}`;
    await prisma.auditLog.createMany({
      data: [
        { id: `a1-log-1-${marca}`, userId: usuario.id, action: "PDV_TESTE_A1", entity: "Teste" },
        { id: `a1-log-4-${marca}`, userId: deFerias.id, action: "PDV_TESTE_A1", entity: "Teste" },
        { id: `a1-log-2-${marca}`, userId: orfao, action: "FISCAL_TESTE_A1", entity: "Teste" },
        { id: `a1-log-3-${marca}`, userId: `a1-fora-${marca}`, action: "ESTOQUE_TESTE_A1", entity: "Teste" },
      ],
    });

    await preencher();
    const depois = await contar();

    const pessoa = await prisma.pdvPessoa.findUniqueOrThrow({ where: { id: usuario.id } });
    expect(pessoa).toMatchObject({ nome: usuario.name, ativo: true, usuarioErpId: usuario.id, origem: "MIGRACAO_A1" });
    // Inativo no ERP entra ativo no PDV: o desligamento no ERP chega pela ponte, não é gravado aqui (D-A1-14).
    expect(await prisma.pdvPessoa.findUniqueOrThrow({ where: { id: deFerias.id } })).toMatchObject({ ativo: true, usuarioErpId: deFerias.id });
    expect(await prisma.pdvPessoa.findUniqueOrThrow({ where: { id: orfao } }))
      .toMatchObject({ nome: "Pessoa sem cadastro no ERP", ativo: false, usuarioErpId: null });
    // Ação que não é do PDV nem do fiscal não vira pessoa nem auditoria.
    expect(await prisma.pdvPessoa.findUnique({ where: { id: `a1-fora-${marca}` } })).toBeNull();
    expect(await prisma.pdvAuditoria.findUnique({ where: { id: `a1-log-3-${marca}` } })).toBeNull();
    expect(await prisma.pdvAuditoria.findUniqueOrThrow({ where: { id: `a1-log-1-${marca}` } }))
      .toMatchObject({ pessoaId: usuario.id, acao: "PDV_TESTE_A1", origem: "AUDITLOG" });

    // Mudar o nome no ERP depois não reescreve a pessoa: o preenchimento só insere.
    await prisma.user.update({ where: { id: usuario.id }, data: { name: `Outro nome ${marca}` } });
    await preencher();
    expect(await contar()).toEqual(depois);
    expect((await prisma.pdvPessoa.findUniqueOrThrow({ where: { id: usuario.id } })).nome).toBe(usuario.name);
  });

  test("script de papéis: o PDV fica igual ao ERP, rodar de novo não grava nada, usuário inativo não vira pessoa", async () => {
    const caixa = await prisma.user.create({
      data: { id: `a1-caixa-${marca}`, name: `Caixa A1 ${marca}`, email: `a1-caixa-${marca}@exemplo.test`, passwordHash: "x", role: "GESTAO_COMPLETA" },
    });
    const inativo = await prisma.user.create({
      data: { id: `a1-inativo-${marca}`, name: `Inativo A1 ${marca}`, email: `a1-inativo-${marca}@exemplo.test`, passwordHash: "x", role: "GESTAO_COMPLETA", isActive: false },
    });
    // Ajuste individual: o caixa não supervisiona, e no fiscal só olha.
    await prisma.userMenuPermission.createMany({
      data: [
        { userId: caixa.id, menuId: "pdv-supervisao", accessLevel: "NONE", canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAdmin: false },
        { userId: caixa.id, menuId: "pdv-fiscal", accessLevel: "VIEW", canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAdmin: false },
      ],
    });

    // Só as pessoas deste teste: o banco de teste é dividido com o pdv.integracao, que mexe em usuários e ajustes.
    const meus = { soIds: [caixa.id, inativo.id] };
    await aplicar(await planejar(meus));

    expect(await conferir(meus)).toEqual([]);
    expect(await prisma.pdvPessoa.findUnique({ where: { id: inativo.id } })).toBeNull();
    const pessoa = await prisma.pdvPessoa.findUniqueOrThrow({ where: { id: caixa.id }, include: { papel: true } });
    expect(pessoa.papel?.nome).toBe("Gestão completa");
    const efetivo = await efetivoNoPdv(caixa.id);
    expect(efetivo["pdv-supervisao"].view).toBe(false);
    expect(efetivo["pdv-fiscal"]).toMatchObject({ view: true, create: false, edit: false });

    const deNovo = await planejar(meus);
    expect(deNovo.pessoasNovas).toEqual([]);
    expect(deNovo.papelDaPessoa).toEqual([]);
    expect(deNovo.ajustesGravar).toEqual([]);
    expect(deNovo.ajustesTirar).toEqual([]);

    // O ERP mudou (ajuste tirado): o script tira o ajuste do PDV também, e a conferência volta a zero.
    await prisma.userMenuPermission.deleteMany({ where: { userId: caixa.id, menuId: "pdv-fiscal" } });
    const mudou = await planejar(meus);
    expect(mudou.ajustesTirar).toEqual([{ pessoaId: caixa.id, chave: "pdv-fiscal" }]);
    await aplicar(mudou);
    expect(await conferir(meus)).toEqual([]);
  });
});
