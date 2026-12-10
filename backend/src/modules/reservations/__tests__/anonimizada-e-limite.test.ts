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
import { userHasPermission } from "../../security/menu-permissions.js";
import { getSessionUser } from "../../security/security-utils.js";
import { criarApp } from "./app-de-teste.js";
import { AGORA, cliente, prepararBanco, reserva } from "./fake-db.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = criarApp();
const logado = (id: string) => vi.mocked(getSessionUser).mockResolvedValue({ id, name: "Operador", role: "GESTAO_COMPLETA", mustChangePassword: false } as never);
const consultar = () => request(app).post("/reservations/customer-lookup").send({ phone: "11 90000-0001" });
const nova = { customerId: "c1", typeId: "t1", date: "2026-10-12", shift: "ALMOCO", adults: 2 };

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AGORA);
  logado("u1");
  vi.mocked(userHasPermission).mockResolvedValue(true as never);
  prepararBanco(db);
});

describe("reserva de cliente anonimizado", () => {
  const anonima = { ...reserva, status: "CANCELADA", customer: { ...cliente, anonymizedAt: AGORA } };

  test.each([
    ["status", { status: "CANCELADA", reason: "motivo fictício" }, "CONFIRMADA"],
    ["check-in", {}, "CONFIRMADA"],
    ["undo-status", { from: "CANCELADA", reason: "motivo fictício" }, "CANCELADA"],
  ])("%s não grava mais nada nela", async (rota, corpo, status) => {
    db.reservation.findUnique.mockResolvedValue({ ...anonima, status });
    const r = await request(app).post(`/reservations/r1/${rota}`).send(corpo);
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/anonimizado/i);
    expect(db.reservation.updateMany).not.toHaveBeenCalled();
  });

  test("anonimização no meio do caminho é barrada pelo próprio UPDATE", async () => {
    await request(app).post("/reservations/r1/status").send({ status: "CANCELADA", reason: "motivo fictício" });
    expect(db.reservation.updateMany.mock.calls[0][0].where).toMatchObject({ customer: { anonymizedAt: null } });
  });

  test("reserva nova trava o cliente e desiste se ele foi anonimizado no meio", async () => {
    db.customer.findUnique.mockResolvedValue(cliente);
    db.$queryRaw.mockResolvedValue([]);
    const r = await request(app).post("/reservations").send(nova);
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/anonimizado/i);
    expect(String(db.$queryRaw.mock.calls[0][0])).toMatch(/FOR SHARE/);
    expect(db.reservation.create).not.toHaveBeenCalled();
  });
});

describe("limite da busca por telefone", () => {
  test("reservar pelo telefone, sem nome, também conta: não serve de busca sem limite", async () => {
    logado("u-sonda");
    const sondar = () => request(app).post("/reservations").send({ typeId: "t1", date: "2026-10-12", shift: "ALMOCO", adults: 2, customer: { phone: "11 90000-0099" } });
    for (let i = 0; i < 60; i += 1) expect((await sondar()).status).toBe(400);
    expect((await sondar()).status).toBe(429);
    expect((await consultar()).status).toBe(429);
  });

  test("reserva de cliente já escolhido não conta", async () => {
    logado("u-escolhido");
    db.customer.findUnique.mockResolvedValue(cliente);
    for (let i = 0; i < 61; i += 1) await request(app).post("/reservations").send(nova);
    expect((await consultar()).status).toBe(200);
  });

  test("depois de 60 em dez minutos, pede para esperar; outro usuário e outro momento passam", async () => {
    logado("u-limite");
    for (let i = 0; i < 60; i += 1) expect((await consultar()).status).toBe(200);
    const r = await consultar();
    expect(r.status).toBe(429);
    expect(Number(r.headers["retry-after"])).toBeGreaterThan(0);
    expect(db.customer.findUnique).toHaveBeenCalledTimes(60);
    logado("u-outro");
    expect((await consultar()).status).toBe(200);
    logado("u-limite");
    vi.setSystemTime(new Date(AGORA.getTime() + 10 * 60_000));
    expect((await consultar()).status).toBe(200);
  });
});
