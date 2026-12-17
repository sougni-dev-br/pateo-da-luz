import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, test, vi } from "vitest";

// Crédito/estorno maior que as compras trava o fechamento: precisa poder passar para outra fatura aberta.

const tx = {
  creditCardStatementAdjustment: { update: vi.fn() },
  creditCardStatement: { update: vi.fn(), findUnique: vi.fn(async () => null) },
  $queryRaw: vi.fn(async () => [{ total: 0 }]),
};
vi.mock("../../../config/database.js", () => ({
  prisma: {
    creditCardStatementAdjustment: { findUnique: vi.fn() },
    creditCardStatement: { findUnique: vi.fn(), findFirst: vi.fn() },
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
  },
}));
const auditLog = vi.fn();
vi.mock("../../security/security-utils.js", () => ({
  requireRole: vi.fn(async () => ({ id: "u1", role: "ADMIN" })), requireAdmin: vi.fn(), auditLog: (...a: unknown[]) => auditLog(...a), requestIp: vi.fn(),
}));
vi.mock("../../cmv-real/cmv-real.service.js", () => ({ assertPeriodWritableForDate: vi.fn() }));

import { prisma } from "../../../config/database.js";
import { cardsRouter } from "../cards.routes.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = express();
app.use(express.json());
app.use("/cards", cardsRouter);

const fatura = (id: string, mes: number, status = "OPEN", creditCardId = "c1") => ({ id, creditCardId, competenceYear: 2026, competenceMonth: mes, status });
const url = "/cards/statements/s9/adjustments/a1/move";

beforeEach(() => {
  vi.clearAllMocks();
  db.creditCardStatementAdjustment.findUnique.mockResolvedValue({ id: "a1", statementId: "s9" });
  db.creditCardStatement.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
    ({ s9: fatura("s9", 9), s10: fatura("s10", 10), sx: fatura("sx", 10, "OPEN", "c2"), sc: fatura("sc", 10, "CLOSED") } as Record<string, unknown>)[where.id] ?? null);
});

describe("mover crédito/estorno entre faturas", () => {
  test("sem destino informado, vai para a próxima fatura aberta do cartão", async () => {
    db.creditCardStatement.findFirst.mockResolvedValue(fatura("s10", 10));
    const r = await request(app).post(url).send({});
    expect(r.status).toBe(200);
    expect(tx.creditCardStatementAdjustment.update).toHaveBeenCalledWith({ where: { id: "a1" }, data: { statementId: "s10" } });
    expect(tx.creditCardStatement.update).toHaveBeenCalledTimes(2); // totais de origem e destino
  });

  test("sem fatura aberta seguinte: 409 explicando", async () => {
    db.creditCardStatement.findFirst.mockResolvedValue(null);
    const r = await request(app).post(url).send({});
    expect(r.status).toBe(409);
    expect(tx.creditCardStatementAdjustment.update).not.toHaveBeenCalled();
  });

  test("destino de outro cartão é recusado", async () => {
    const r = await request(app).post(url).send({ targetStatementId: "sx" });
    expect(r.status).toBe(400);
    expect(tx.creditCardStatementAdjustment.update).not.toHaveBeenCalled();
  });

  test("destino fechado é recusado", async () => {
    const r = await request(app).post(url).send({ targetStatementId: "sc" });
    expect(r.status).toBe(409);
  });

  test("fatura de origem fechada não deixa mover", async () => {
    db.creditCardStatement.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => (where.id === "s9" ? fatura("s9", 9, "CLOSED") : null));
    const r = await request(app).post(url).send({});
    expect(r.status).toBe(409);
  });

  test("crédito de outra fatura dá 404", async () => {
    db.creditCardStatementAdjustment.findUnique.mockResolvedValue({ id: "a1", statementId: "outra" });
    expect((await request(app).post(url).send({})).status).toBe(404);
  });
});
