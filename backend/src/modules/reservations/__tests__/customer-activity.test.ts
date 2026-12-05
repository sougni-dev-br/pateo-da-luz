import { Prisma } from "@prisma/client";
import express from "express";
import "express-async-errors";
import request from "supertest";
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../../config/database.js", async () => {
  const { criarBancoFalso } = await import("./fake-db.js");
  return { prisma: criarBancoFalso() };
});
vi.mock("../../security/security-utils.js", () => ({
  getSessionUser: vi.fn(), auditLog: vi.fn(), requestIp: vi.fn(() => "127.0.0.1"),
}));
vi.mock("../../security/menu-permissions.js", () => ({ userHasPermission: vi.fn() }));

import { prisma } from "../../../config/database.js";
import { customersRouter } from "../../customers/customers.routes.js";
import { userHasPermission } from "../../security/menu-permissions.js";
import { getSessionUser } from "../../security/security-utils.js";
import { resumoDoCliente } from "../customer-activity.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = express();
app.use("/customers", customersRouter);

const d = (v: number | string) => new Prisma.Decimal(v);
const visita = (id: string, date: string, status: string, extra: object = {}) => ({
  id, code: `RES-2026-${id}`, date: new Date(`${date}T00:00:00Z`), shift: "ALMOCO", status, adults: 2, childrenPaid: 0, childrenFree: 0,
  actualPeople: null, type: { name: "Buffet Livre" }, consumptionItems: [], ...extra,
});
const historico = [
  visita("5", "2026-12-20", "CONFIRMADA"),
  visita("4", "2026-11-10", "CONCLUIDA", { actualPeople: 4, consumptionItems: [{ subtotal: d("100.10") }, { subtotal: d("50.20") }] }),
  visita("3", "2026-10-05", "CHEGOU", { actualPeople: 10 }),
  visita("2", "2026-09-01", "NO_SHOW"),
  visita("1", "2026-08-01", "CANCELADA"),
];

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getSessionUser).mockResolvedValue({ id: "u1", role: "GESTAO_COMPLETA" } as never);
  vi.mocked(userHasPermission).mockResolvedValue(true);
  db.customer.findUnique.mockResolvedValue({ id: "c1" });
  db.reservation.findMany.mockResolvedValue(historico);
});

describe("números do cliente", () => {
  test("conta reservas, visitas e faltas; ticket usa só visitas com consumo", () => {
    expect(resumoDoCliente(historico as never)).toEqual({
      reservations: 5, visits: 2, noShows: 1, firstVisit: "2026-10-05", lastVisit: "2026-11-10", totalConsumed: 150.3, ticketPerPerson: 37.58,
    });
  });

  test("cliente sem histórico", () => {
    expect(resumoDoCliente([])).toEqual({ reservations: 0, visits: 0, noShows: 0, firstVisit: null, lastVisit: null, totalConsumed: 0, ticketPerPerson: null });
  });
});

describe("GET /customers/:id/activity", () => {
  test("devolve números e histórico do próprio cliente", async () => {
    const r = await request(app).get("/customers/c1/activity");
    expect(r.status).toBe(200);
    expect(db.reservation.findMany.mock.calls[0][0].where).toEqual({ customerId: "c1" });
    expect(r.body.summary.visits).toBe(2);
    expect(r.body.history[1]).toEqual({ id: "4", code: "RES-2026-4", date: "2026-11-10", shift: "ALMOCO", status: "CONCLUIDA", typeName: "Buffet Livre", people: 4, total: 150.3 });
    expect(r.body.history[0]).toMatchObject({ people: 2, total: null });
  });

  test("o histórico mostra as 50 mais recentes; os números contam todas", async () => {
    db.reservation.findMany.mockResolvedValue(Array.from({ length: 60 }, (_, i) => visita(String(i), "2026-10-05", "CONCLUIDA")));
    const r = await request(app).get("/customers/c1/activity");
    expect(r.body.history).toHaveLength(50);
    expect(r.body.summary.reservations).toBe(60);
  });

  test("sem acesso a Reservas responde 403 com explicação, sem consultar", async () => {
    vi.mocked(userHasPermission).mockResolvedValue(false);
    const r = await request(app).get("/customers/c1/activity");
    expect(r.status).toBe(403);
    expect(r.body.message).toMatch(/Reservas/);
    expect(userHasPermission).toHaveBeenCalledWith(expect.objectContaining({ id: "u1" }), "reservations", "view");
    expect(db.reservation.findMany).not.toHaveBeenCalled();
  });

  test("sem sessão 401; cliente inexistente 404", async () => {
    db.customer.findUnique.mockResolvedValue(null);
    expect((await request(app).get("/customers/c9/activity")).status).toBe(404);
    vi.mocked(getSessionUser).mockResolvedValue(null as never);
    expect((await request(app).get("/customers/c1/activity")).status).toBe(401);
  });
});
