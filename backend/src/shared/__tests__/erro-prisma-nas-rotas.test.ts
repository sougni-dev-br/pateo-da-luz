import express, { type Router } from "express";
import { Prisma } from "@prisma/client";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

// Os catches locais das rotas não passam pelo handler global. Erro do Prisma tem de responder com texto seguro
// (detalhe só no log); erro lançado de propósito pelo código mantém mensagem e status. Dados fictícios.

const falha = vi.hoisted(() => ({ atual: null as unknown }));
const rejeita = vi.hoisted(() => () => vi.fn(async () => { throw falha.atual; }));

vi.mock("../../config/database.js", () => ({ prisma: {} }));
vi.mock("../../modules/security/security-utils.js", () => ({
  requireRole: vi.fn(async () => ({ id: "u1", role: "ADMIN", name: "Pessoa Exemplo" })),
  requireAdmin: vi.fn(async () => ({ id: "u1", role: "ADMIN" })),
  requireMenuPermission: vi.fn(async () => ({ id: "u1", role: "ADMIN" })),
  auditLog: vi.fn(async () => undefined),
  requestIp: vi.fn(() => "127.0.0.1"),
}));
vi.mock("../../modules/security/menu-permissions.js", async (original) => ({
  ...(await original<object>()), userHasPermission: vi.fn(async () => true),
}));
vi.mock("../../modules/cmv-real/cmv-real.service.js", async (original) => ({
  ...(await original<object>()), getCmvPeriod: rejeita(), closeCmvPeriod: rejeita(), assertPeriodWritableForDate: rejeita(),
}));
vi.mock("../../modules/monthly-closure/historico-do-mes.service.js", () => ({ getVisaoDosMeses: rejeita(), getHistoricoDoMes: rejeita() }));
vi.mock("../../modules/dishes/dish-custo-referencia.simulacao.js", () => ({ simularCustoDeReferencia: rejeita() }));
vi.mock("../../modules/integrations/delivery/noventa-nove/noventa-nove.service.js", async (original) => ({
  ...(await original<object>()), syncStoresFromPlatform: rejeita(),
}));
vi.mock("../../modules/integrations/delivery/ifood/ifood.service.js", async (original) => ({
  ...(await original<object>()), updateStore: rejeita(),
}));
vi.mock("../../modules/imports/catalog-import.service.js", async (original) => ({
  ...(await original<object>()), confirmProductCatalogImport: rejeita(), undoCatalogImportBatch: rejeita(),
}));
vi.mock("../../modules/imports/purchase-import.service.js", async (original) => ({
  ...(await original<object>()), confirmPurchaseImport: rejeita(),
}));
vi.mock("../../modules/imports/excel-preview.service.js", async (original) => ({
  ...(await original<object>()), previewPurchaseSpreadsheet: rejeita(),
}));

import { cmvRealRouter } from "../../modules/cmv-real/cmv-real.routes.js";
import { dishesRouter } from "../../modules/dishes/dishes.routes.js";
import { importConflictRouter } from "../../modules/import-conflicts/import-conflict.routes.js";
import { importRouter } from "../../modules/imports/import.routes.js";
import { ifoodDeliveryRouter } from "../../modules/integrations/delivery/ifood/ifood.routes.js";
import { noventaNoveDeliveryRouter } from "../../modules/integrations/delivery/noventa-nove/noventa-nove.routes.js";
import { monthlyClosureRouter } from "../../modules/monthly-closure/monthly-closure.routes.js";
import { validarBaixa } from "../../modules/payroll/folha-baixa.js";
import { prisma } from "../../config/database.js";

function app(router: Router) {
  const a = express();
  a.use(express.json());
  a.use(router);
  return a;
}

const SEGREDOS = /TabelaFicticia|db\.exemplo\.invalid|prisma\.|\/srv\/exemplo/i;
const errosDoPrisma = {
  desconhecido: () => new Prisma.PrismaClientUnknownRequestError("Invalid `prisma.x.findMany()` invocation in /srv/exemplo/a.ts: relation TabelaFicticia", { clientVersion: "5.22.0" }),
  conexao: () => new Prisma.PrismaClientInitializationError("Can't reach database server at `db.exemplo.invalid:5432`", "5.22.0"),
  conhecido: () => new Prisma.PrismaClientKnownRequestError("The table `public.TabelaFicticia` does not exist", { code: "P2021", clientVersion: "5.22.0" }),
};
const PROPOSITAL = "Mês fechado: nada foi gravado (exemplo).";

type Caso = { nome: string; router: Router; status: number; chamar: (a: express.Express) => request.Test };
const casos: Caso[] = [
  { nome: "CMV real: abrir apuração", router: cmvRealRouter, status: 404, chamar: (a) => request(a).get("/x1") },
  { nome: "CMV real: fechar apuração", router: cmvRealRouter, status: 400, chamar: (a) => request(a).post("/x1/close").send({}) },
  { nome: "fechamento mensal: visão", router: monthlyClosureRouter, status: 500, chamar: (a) => request(a).get("/overview") },
  { nome: "fichas: simulação de custo", router: dishesRouter, status: 500, chamar: (a) => request(a).get("/custo-referencia/simulacao") },
  { nome: "99: sincronizar lojas", router: noventaNoveDeliveryRouter, status: 400, chamar: (a) => request(a).post("/stores/sync").send({}) },
  { nome: "iFood: atualizar loja", router: ifoodDeliveryRouter, status: 400, chamar: (a) => request(a).put("/stores/x1").send({ externalId: "loja-exemplo", nickname: "Loja Exemplo" }) },
  { nome: "importação: confirmar compras", router: importRouter, status: 400, chamar: (a) => request(a).post("/purchases/confirm").send({ importFileId: "arquivo-exemplo" }) },
  { nome: "importação: confirmar produtos", router: importRouter, status: 400, chamar: (a) => request(a).post("/products/confirm").send({ importFileId: "arquivo-exemplo" }) },
  { nome: "importação: desfazer cadastro", router: importRouter, status: 400, chamar: (a) => request(a).delete("/catalog/lote-exemplo") },
];

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => { log = vi.spyOn(console, "error").mockImplementation(() => undefined); });
afterEach(() => { log.mockRestore(); });

describe.each(casos)("$nome", ({ router, status, chamar }) => {
  test.each(Object.entries(errosDoPrisma))("erro do Prisma (%s) não chega à tela e vai para o log", async (_tipo, criar) => {
    falha.atual = criar();
    const r = await chamar(app(router));
    expect(r.status).toBe(status);
    expect(r.body.message).toBeTruthy();
    expect(JSON.stringify(r.body)).not.toMatch(SEGREDOS);
    expect(log.mock.calls.map((c) => c.join(" ")).join("\n")).toMatch(SEGREDOS);
  });

  test("erro lançado de propósito mantém mensagem e status", async () => {
    falha.atual = new Error(PROPOSITAL);
    const r = await chamar(app(router));
    expect(r.status).toBe(status);
    expect(r.body.message).toBe(PROPOSITAL);
  });
});

describe("conflito de importação (consulta direta ao banco)", () => {
  const corpo = { conflictKey: "k", entityType: "product", conflictType: "CODE", action: "KEEP_CURRENT" };
  test("erro do Prisma não chega à tela", async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    Object.assign(prisma as any, { $queryRaw: vi.fn(async () => { throw errosDoPrisma.desconhecido(); }), $executeRaw: vi.fn(async () => { throw errosDoPrisma.desconhecido(); }) });
    const r = await request(app(importConflictRouter)).post("/decisions").send(corpo);
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).not.toMatch(SEGREDOS);
  });
});

describe("importação: mensagens de que a tela e a rota dependem", () => {
  test("violação de unicidade em SQL cru continua avisando arquivo repetido", async () => {
    falha.atual = new Prisma.PrismaClientKnownRequestError("Raw query failed. Code: `23505`. duplicate key value", { code: "P2010", clientVersion: "5.22.0" });
    const r = await request(app(importRouter)).post("/products/confirm").send({ importFileId: "arquivo-exemplo" });
    expect(r.body.message).toMatch(/ja possui uma previa/);
  });

  test("prévia: erro do Prisma que cita 'sheet' não é tratado como erro da planilha", async () => {
    falha.atual = new Prisma.PrismaClientValidationError("Invalid `prisma.importFile.create()`: Unknown argument sheetName em TabelaFicticia", { clientVersion: "5.22.0" });
    const r = await request(app(importRouter)).post("/purchases/preview").attach("file", Buffer.from("x"), "exemplo.xlsx");
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toMatch(SEGREDOS);
  });
});

describe("trava de período convertida em texto (folha)", () => {
  const campos = { paymentDate: new Date(2026, 0, 5), paidAmount: 10 } as Parameters<typeof validarBaixa>[0];

  test("erro do Prisma na conferência não vira texto de recusa", async () => {
    falha.atual = errosDoPrisma.conexao();
    const r = await validarBaixa(campos, 10, "Baixa de exemplo");
    expect(JSON.stringify(r)).not.toMatch(SEGREDOS);
    expect(r).toHaveProperty("erro");
  });

  test("a recusa do período fechado continua igual", async () => {
    falha.atual = new Error(PROPOSITAL);
    expect(await validarBaixa(campos, 10, "Baixa de exemplo")).toEqual({ erro: PROPOSITAL });
  });
});
