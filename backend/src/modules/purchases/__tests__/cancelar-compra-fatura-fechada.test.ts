import express from "express";
import request from "supertest";
import { Prisma } from "@prisma/client";
import { beforeEach, expect, test, vi } from "vitest";

// Cancelar a compra apaga as linhas dela nas faturas. Numa fatura fechada ou
// paga, o titulo continuaria com o valor antigo e — como o titulo da fatura nao
// entra no DRE — o dinheiro sairia do caixa sem despesa nenhuma. Cancelamento
// recusado: a fatura precisa ser reaberta antes.

vi.mock("../../../config/database.js", () => ({
  prisma: {
    $queryRaw: vi.fn(), $transaction: vi.fn(),
    creditCardStatementItem: { findMany: vi.fn(async () => []), deleteMany: vi.fn() },
  },
}));
vi.mock("../../security/security-utils.js", () => ({
  requireRole: vi.fn(async () => ({ id: "u1", role: "ADMIN" })), requireAdmin: vi.fn(async () => ({ id: "u1", role: "ADMIN" })),
  auditLog: vi.fn(), requestIp: vi.fn(),
}));
vi.mock("../../cmv-real/cmv-real.service.js", () => ({ assertPeriodWritableForDate: vi.fn(), assertPeriodWritableForRange: vi.fn() }));
vi.mock("../../payroll/extras-payables.js", () => ({ extrasParaPayables: vi.fn(async () => []), extrasParaPayablesPdf: vi.fn(async () => []) }));
vi.mock("../../payroll/folha-lote-payables.js", () => ({ lotesParaPayables: vi.fn(async () => []), lotesParaPayablesPdf: vi.fn(async () => []) }));
vi.mock("../payables-financial-pdf.js", () => ({ createPayablesFinancialPdf: vi.fn(async () => Buffer.from("%PDF")) }));

import { prisma } from "../../../config/database.js";
import { purchaseRouter } from "../purchase.routes.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = express();
app.use(express.json());
app.use("/purchases", purchaseRouter);

const sqlDe = (c: unknown[]) => Prisma.sql(c[0] as TemplateStringsArray, ...(c.slice(1) as Prisma.Sql[])).sql;

function faturas(lista: Array<{ status: string }>) {
  db.$queryRaw.mockImplementation(async (...c: unknown[]) => {
    const s = sqlDe(c);
    if (s.includes('"CreditCardStatementItem"')) {
      return lista.map((f) => ({ ...f, competenceYear: 2026, competenceMonth: 9, cardName: "Cartão da loja" }));
    }
    if (s.includes('FROM "Purchase" p')) return [{ id: "p1", purchaseDate: "2026-09-10", receivedAt: null, items: [] }];
    return [];
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockResolvedValue({ removidas: 0, estornos: 0 });
});

test("compra em fatura fechada ou paga NAO é mais recusada: segue para o cancelamento (estorno na fatura aberta)", async () => {
  for (const status of ["CLOSED", "PAID"]) {
    vi.clearAllMocks();
    db.$transaction.mockResolvedValue({ removidas: 0, estornos: 1 });
    faturas([{ status }]);
    const r = await request(app).patch("/purchases/p1/cancel").send({ reason: "lançada errado" });
    expect(r.status).not.toBe(409);
    expect(db.$transaction).toHaveBeenCalled();
  }
});

test("compra em fatura aberta segue para o cancelamento", async () => {
  faturas([]);
  await request(app).patch("/purchases/p1/cancel").send({ reason: "lançada errado" });
  expect(db.$transaction).toHaveBeenCalled();
});

test("restaurar recusa quando o cancelamento deixou estorno lançado na fatura", async () => {
  db.$queryRaw.mockImplementation(async (...c: unknown[]) => {
    const s = sqlDe(c);
    if (s.includes('"CreditCardStatementAdjustment"')) return [{ n: 1 }];
    if (s.includes('FROM "Purchase"')) return [{ id: "p1", purchaseDate: "2026-09-10", receivedAt: null, status: "CANCELLED" }];
    return [];
  });
  const r = await request(app).patch("/purchases/p1/restore").send({});
  expect(r.status).toBe(409);
  expect(r.body.message).toMatch(/estorno/i);
  expect(db.$transaction).not.toHaveBeenCalled();
});

test("cancelar compra já cancelada é recusado (não duplica estorno nem mexe no estoque)", async () => {
  db.$queryRaw.mockImplementation(async (...c: unknown[]) => {
    const s = sqlDe(c);
    if (s.includes('FROM "Purchase" p')) return [{ id: "p1", purchaseDate: "2026-09-10", receivedAt: null, status: "CANCELLED", items: [] }];
    return [];
  });
  const r = await request(app).patch("/purchases/p1/cancel").send({ reason: "de novo" });
  expect(r.status).toBe(409);
  expect(r.body.message).toMatch(/ja esta cancelada/i);
  expect(db.$transaction).not.toHaveBeenCalled();
});

test("restaurar compra que não está cancelada é recusado (não duplica estoque nem linhas)", async () => {
  db.$queryRaw.mockImplementation(async (...c: unknown[]) => {
    const s = sqlDe(c);
    if (s.includes('FROM "Purchase"')) return [{ id: "p1", purchaseDate: "2026-09-10", receivedAt: null, status: "ACTIVE" }];
    return [];
  });
  const r = await request(app).patch("/purchases/p1/restore").send({});
  expect(r.status).toBe(409);
  expect(r.body.message).toMatch(/nao esta cancelada/i);
  expect(db.$transaction).not.toHaveBeenCalled();
});

test("cancelar roda numa transação com prazo folgado (não estoura os 5 s padrão)", async () => {
  faturas([]);
  await request(app).patch("/purchases/p1/cancel").send({ reason: "lançada errado" });
  const opcoes = db.$transaction.mock.calls[0][1];
  expect(opcoes?.timeout).toBeGreaterThanOrEqual(30000);
});

test("restaurar: duas restaurações ao mesmo tempo — a segunda não grava e recebe 409", async () => {
  db.$queryRaw.mockImplementation(async (...c: unknown[]) => {
    const s = sqlDe(c);
    if (s.includes('"CreditCardStatementAdjustment"')) return [{ n: 0 }];
    if (s.includes('FROM "Purchase"')) return [{ id: "p1", purchaseDate: "2026-09-10", receivedAt: null, status: "CANCELLED" }];
    return [];
  });
  const tx = { $executeRaw: vi.fn(async () => 0), $queryRaw: vi.fn(async () => []) };
  db.$transaction.mockImplementation(async (fn: (t: typeof tx) => unknown) => fn(tx));
  const r = await request(app).patch("/purchases/p1/restore").send({});
  expect(r.status).toBe(409);
  expect(r.body.message).toMatch(/ja foi restaurada/i);
  expect(tx.$queryRaw).not.toHaveBeenCalled();
});
