import request from "supertest";
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../../config/database.js", async () => {
  const { criarBancoFalso } = await import("../../reservations/__tests__/fake-db.js");
  return { prisma: criarBancoFalso() };
});
vi.mock("../../security/security-utils.js", () => ({
  getSessionUser: vi.fn(), auditLog: vi.fn(), requestIp: vi.fn(() => "127.0.0.1"),
}));
vi.mock("../../security/menu-permissions.js", () => ({ userHasPermission: vi.fn() }));

import { prisma } from "../../../config/database.js";
import { userHasPermission } from "../../security/menu-permissions.js";
import { auditLog, getSessionUser } from "../../security/security-utils.js";
import { criarApp } from "../../reservations/__tests__/app-de-teste.js";
import { AGORA, prepararBanco } from "../../reservations/__tests__/fake-db.js";
import { indicadoresDeEventos } from "../events.indicators.js";
import { reaberturaAoDesfazer } from "../events.link.js";
import { d, eventoCompleto, festa, permitir, SEM_VALORES, TUDO, VERSAO } from "./apoio.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = criarApp();
const permissoes = (p: typeof TUDO) => vi.mocked(userHasPermission).mockImplementation(permitir(p) as never);
// O evento foi antes da devolução: o cliente não veio em 05/10.
const naoCompareceu = { ...festa, date: new Date("2026-10-05T00:00:00Z"), status: "NO_SHOW" };
const devolucao = { date: "2026-10-09", amount: 500, notes: "Devolvido por Pix" };
const registrar = (corpo: object = { updatedAt: VERSAO, refund: devolucao }) => request(app).put("/reservation-events/r1/refund").send(corpo);
const gravado = () => db.reservationEvent.updateMany.mock.calls[0][0];

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AGORA);
  vi.mocked(getSessionUser).mockResolvedValue({ id: "u1", name: "Operador", role: "GESTAO_COMPLETA", mustChangePassword: false } as never);
  prepararBanco(db);
  permissoes(TUDO);
  db.reservation.findUnique.mockResolvedValue(naoCompareceu);
  db.reservationEvent.findUnique.mockResolvedValue({ ...eventoCompleto, commercialStatus: "CONTRATO_ASSINADO" });
  db.user.findUnique.mockResolvedValue({ id: "u1", isActive: true });
});

describe("registrar devolução", () => {
  test("grava data, valor e observação, conferindo versão e não comparecimento no próprio UPDATE", async () => {
    const r = await registrar();
    expect(r.status).toBe(200);
    expect(gravado().where).toMatchObject({ id: "e1", updatedAt: AGORA, reservation: { status: "NO_SHOW", customer: { anonymizedAt: null } } });
    expect(gravado().data).toMatchObject({ refundDate: new Date("2026-10-09T00:00:00Z"), refundAmount: 500, refundNotes: "Devolvido por Pix" });
    expect(JSON.stringify(vi.mocked(auditLog).mock.calls[0][0])).toMatch(/SET_EVENT_REFUND.*500\.00/);
    expect(JSON.stringify(vi.mocked(auditLog).mock.calls[0][0])).not.toMatch(/Pix/);
  });

  test("remover a devolução limpa os três campos", async () => {
    db.reservationEvent.findUnique.mockResolvedValue({ ...eventoCompleto, refundDate: new Date("2026-10-09T00:00:00Z"), refundAmount: d(500), refundNotes: null });
    expect((await registrar({ updatedAt: VERSAO, refund: null })).status).toBe(200);
    expect(gravado().data).toMatchObject({ refundDate: null, refundAmount: null, refundNotes: null });
  });

  test("remover sem devolução registrada é 409", async () => {
    expect((await registrar({ updatedAt: VERSAO, refund: null })).status).toBe(409);
    expect(db.reservationEvent.updateMany).not.toHaveBeenCalled();
  });

  test.each(["CONFIRMADA", "CANCELADA", "CHEGOU", "CONCLUIDA"])("reserva %s não recebe devolução", async (status) => {
    db.reservation.findUnique.mockResolvedValue({ ...festa, status });
    const r = await registrar();
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/não compareceu/);
    expect(db.reservationEvent.updateMany).not.toHaveBeenCalled();
  });

  test("cliente anonimizado não recebe devolução", async () => {
    db.reservation.findUnique.mockResolvedValue({ ...naoCompareceu, customer: { ...festa.customer, anonymizedAt: AGORA } });
    expect((await registrar()).status).toBe(409);
    expect(db.reservationEvent.updateMany).not.toHaveBeenCalled();
  });

  test("versão antiga e corrida respondem 409", async () => {
    expect((await registrar({ updatedAt: "2026-10-01T00:00:00.000Z", refund: devolucao })).status).toBe(409);
    db.reservationEvent.updateMany.mockResolvedValue({ count: 0 });
    expect((await registrar()).status).toBe(409);
  });

  test("data anterior ao dia do evento é recusada", async () => {
    const r = await registrar({ updatedAt: VERSAO, refund: { ...devolucao, date: "2026-10-04" } });
    expect(r.status).toBe(400);
    expect(r.body.message ?? r.body.error).toMatch(/anterior ao dia do evento/);
    expect(db.reservationEvent.updateMany).not.toHaveBeenCalled();
  });

  test("devolução no próprio dia do evento vale", async () => {
    expect((await registrar({ updatedAt: VERSAO, refund: { ...devolucao, date: "2026-10-05" } })).status).toBe(200);
  });

  test("data no futuro é recusada", async () => {
    expect((await registrar({ updatedAt: VERSAO, refund: { ...devolucao, date: "2026-10-11" } })).status).toBe(400);
  });

  test.each([
    ["valor zero", { amount: 0 }], ["valor negativo", { amount: -1 }], ["três casas", { amount: 1.005 }],
    ["data inválida", { date: "2026-02-30" }], ["campo desconhecido", { extra: 1 }],
  ])("recusa %s", async (_n, campo) => {
    expect((await registrar({ updatedAt: VERSAO, refund: { ...devolucao, ...campo } })).status).toBe(400);
  });

  test("sem editar valores é 403", async () => {
    permissoes({ ...SEM_VALORES, "reservation-events-values": ["view"] });
    const r = await registrar();
    expect(r.status).toBe(403);
    expect(db.reservationEvent.updateMany).not.toHaveBeenCalled();
  });
});

describe("ficha do evento", () => {
  const comDevolucao = { ...eventoCompleto, refundDate: new Date("2026-10-09T00:00:00Z"), refundAmount: d(500), refundNotes: "Devolvido por Pix" };

  test("com valores traz a devolução", async () => {
    db.reservationEvent.findUnique.mockResolvedValue(comDevolucao);
    const r = await request(app).get("/reservation-events/r1");
    expect(r.body.event).toMatchObject({ hasRefund: true, refund: { date: "2026-10-09", amount: 500, notes: "Devolvido por Pix" } });
  });

  test("sem valores só diz que houve devolução", async () => {
    permissoes(SEM_VALORES);
    db.reservationEvent.findUnique.mockResolvedValue(comDevolucao);
    const r = await request(app).get("/reservation-events/r1");
    expect(r.body.event.hasRefund).toBe(true);
    expect(r.body.event).not.toHaveProperty("refund");
    expect(JSON.stringify(r.body)).not.toMatch(/Pix|"500"|: ?500[,}]/);
  });
});

describe("receita contratada", () => {
  const contratado = (o: object = {}) => ({
    date: new Date("2026-10-09T00:00:00Z"), adults: 10, childrenPaid: 0, courtesyPeople: 0,
    event: { commercialStatus: "CONTRATO_ASSINADO" as const, lostReason: null, pricePerPerson: d(100), discountAmount: d(0), minGuests: null, finalGuests: null, items: [], refundDate: null, ...o },
  });

  test("não comparecimento sem devolução continua contando; com devolução sai", () => {
    const [mes] = indicadoresDeEventos([contratado(), contratado({ refundDate: new Date("2026-10-09T00:00:00Z") })], true).contractedByMonth;
    expect(mes).toMatchObject({ month: "2026-10", events: 1, revenue: 1000 });
  });
});

describe("desfazer o não comparecimento", () => {
  test("com devolução registrada, pede remover a devolução antes", async () => {
    db.reservationEvent.findUnique.mockResolvedValue({ ...eventoCompleto, refundDate: new Date("2026-10-09T00:00:00Z"), refundAmount: d(500) });
    await expect(reaberturaAoDesfazer("r1", "NO_SHOW", { userId: "u1", ipAddress: "", userAgent: "" }, async () => true))
      .rejects.toMatchObject({ status: 409, message: expect.stringMatching(/devolução/) });
  });

  const autor = { userId: "u1", ipAddress: "", userAgent: "" };

  test("sem devolução, trava o evento na mesma transação conferindo que continua sem devolução", async () => {
    db.reservationEvent.updateMany.mockResolvedValue({ count: 1 });
    const junto = await reaberturaAoDesfazer("r1", "NO_SHOW", autor, async () => true);
    expect(junto).toBeTypeOf("function");
    await junto!(db);
    expect(gravado().where).toEqual({ id: "e1", updatedAt: AGORA, refundDate: null });
  });

  test("devolução gravada entre a leitura e a gravação faz o desfazer falhar com 409", async () => {
    db.reservationEvent.updateMany.mockResolvedValue({ count: 0 });
    const junto = await reaberturaAoDesfazer("r1", "NO_SHOW", autor, async () => true);
    await expect(junto!(db)).rejects.toMatchObject({ status: 409 });
  });

  test("desfazer cancelamento não ganha a trava da devolução", async () => {
    expect(await reaberturaAoDesfazer("r1", "CANCELADA", autor, async () => true)).toBeUndefined();
  });
});
