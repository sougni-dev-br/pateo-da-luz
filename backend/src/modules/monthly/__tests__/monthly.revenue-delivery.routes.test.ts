import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, test, vi } from "vitest";

// Lançamento manual de delivery não pode repetir um dia que a integração já cobre.
vi.mock("../../../config/database.js", () => ({
  prisma: { $queryRaw: vi.fn(), $executeRaw: vi.fn() }
}));
vi.mock("../../security/security-utils.js", () => ({
  requireRole: vi.fn(),
  requireAdmin: vi.fn(),
  auditLog: vi.fn(),
  requestIp: vi.fn(() => "127.0.0.1")
}));
vi.mock("../../cmv-real/cmv-real.service.js", () => ({ assertPeriodWritableForDate: vi.fn() }));
vi.mock("../monthly.service.js", () => ({ ensureCompetenceOpen: vi.fn() }));

import { prisma } from "../../../config/database.js";
import { requireRole } from "../../security/security-utils.js";
import { monthlyRouter } from "../monthly.routes.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = express();
app.use(express.json());
app.use("/monthly", monthlyRouter);

const daIntegracao = {
  id: "nnfood-loja-20260410",
  date: new Date("2026-04-10T12:00:00.000Z"),
  sourcePlatform: "NOVENTA_NOVE",
  importBatchId: null,
  description: null
};
const lancamento = { date: "2026-04-10", channel: "Delivery", sourcePlatform: "99Food", grossAmount: 100 };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({ id: "u1", role: "ADMIN" } as never);
  db.$queryRaw.mockResolvedValue([daIntegracao]);
  db.$executeRaw.mockResolvedValue(1);
});

describe("POST /monthly/revenue — delivery", () => {
  test("recusa dia e plataforma que a integração já cobre", async () => {
    const r = await request(app).post("/monthly/revenue").send(lancamento);
    expect(r.status).toBe(400);
    expect(r.body.message).toContain("99Food");
    expect(db.$executeRaw).not.toHaveBeenCalled();
  });

  test("aceita outra plataforma no mesmo dia", async () => {
    const r = await request(app).post("/monthly/revenue").send({ ...lancamento, sourcePlatform: "Keeta" });
    expect(r.status).toBe(201);
  });

  test("aceita outro canal sem consultar o delivery", async () => {
    const r = await request(app).post("/monthly/revenue").send({ ...lancamento, channel: "Outros" });
    expect(r.status).toBe(201);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });
});

describe("PUT /monthly/revenue/:id — delivery", () => {
  const anterior = {
    id: "m1",
    channel: "Delivery",
    sourcePlatform: "Keeta",
    date: new Date("2026-04-10T12:00:00.000Z"),
    competenceYear: 2026,
    competenceMonth: 4
  };

  test("recusa mudar a plataforma para uma já coberta", async () => {
    db.$queryRaw.mockResolvedValueOnce([anterior]).mockResolvedValue([daIntegracao]);
    const r = await request(app).put("/monthly/revenue/m1").send(lancamento);
    expect(r.status).toBe(400);
    expect(db.$executeRaw).not.toHaveBeenCalled();
  });

  test("editar o valor sem mudar dia nem plataforma continua permitido", async () => {
    db.$queryRaw.mockResolvedValueOnce([{ ...anterior, sourcePlatform: "99Food" }]).mockResolvedValue([daIntegracao]);
    const r = await request(app).put("/monthly/revenue/m1").send(lancamento);
    expect(r.status).toBe(200);
  });
});
