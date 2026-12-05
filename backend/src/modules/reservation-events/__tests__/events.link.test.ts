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
import { getSessionUser } from "../../security/security-utils.js";
import { criarApp } from "../../reservations/__tests__/app-de-teste.js";
import { AGORA, prepararBanco, reserva, tipo } from "../../reservations/__tests__/fake-db.js";
import { evento, festa, permitir, tipoDeEvento, TUDO, VERSAO } from "./apoio.js";

// O que a reserva e o evento fazem um com o outro.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = criarApp();
const cancelar = (extra: object = {}) => request(app).post("/reservations/r1/status").send({ status: "CANCELADA", reason: "Motivo fictício", ...extra });
const desfazer = (from: string) => request(app).post("/reservations/r1/undo-status").send({ from, reason: "motivo fictício" });
const historico = (fromStatus: string) => db.reservationEventStatusHistory.findMany.mockResolvedValue([{ fromStatus }]);
const eventoGravado = () => db.reservationEvent.updateMany.mock.calls[0][0];

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AGORA);
  vi.mocked(getSessionUser).mockResolvedValue({ id: "u1", name: "Operador", role: "GESTAO_COMPLETA", mustChangePassword: false } as never);
  vi.mocked(userHasPermission).mockImplementation(permitir(TUDO) as never);
  prepararBanco(db);
  db.reservation.findUnique.mockResolvedValue(festa);
  db.reservationEvent.findUnique.mockResolvedValue(evento);
});

describe("cancelar a reserva de um evento", () => {
  test("pede o motivo da perda", async () => {
    const r = await cancelar();
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/motivo da perda/i);
    expect(db.reservation.updateMany).not.toHaveBeenCalled();
  });

  test("dá o evento como perdido na mesma transação", async () => {
    expect((await cancelar({ lostReason: "DATA" })).status).toBe(200);
    expect(eventoGravado()).toMatchObject({ where: { id: "e1", commercialStatus: "ORCAMENTO", updatedAt: AGORA }, data: { commercialStatus: "PERDIDO", lostReason: "DATA", lostNotes: "Motivo fictício" } });
    expect(db.reservationEventStatusHistory.create.mock.calls[0][0].data).toMatchObject({ fromStatus: "ORCAMENTO", toStatus: "PERDIDO" });
  });

  test("exige poder editar eventos", async () => {
    vi.mocked(userHasPermission).mockImplementation(permitir({ reservations: ["view", "edit"] }) as never);
    expect((await cancelar({ lostReason: "DATA" })).status).toBe(403);
    expect(db.reservation.updateMany).not.toHaveBeenCalled();
  });

  test("evento alterado no caminho desfaz tudo", async () => {
    db.reservationEvent.updateMany.mockResolvedValue({ count: 0 });
    expect((await cancelar({ lostReason: "DATA" })).status).toBe(409);
  });

  test.each([null, { ...evento, commercialStatus: "PERDIDO", lostReason: "PRECO" }])("sem evento aberto o cancelamento segue como antes", async (atual) => {
    db.reservationEvent.findUnique.mockResolvedValue(atual);
    expect((await cancelar()).status).toBe(200);
    expect(db.reservationEvent.updateMany).not.toHaveBeenCalled();
  });
});

describe("desfazer na reserva", () => {
  const perdido = { ...evento, commercialStatus: "PERDIDO", lostReason: "PRECO" };

  test.each(["CANCELADA", "NO_SHOW"])("desfazer %s reabre o evento na etapa anterior", async (status) => {
    db.reservation.findUnique.mockResolvedValue({ ...festa, status });
    db.reservationEvent.findUnique.mockResolvedValue(perdido);
    historico("APROVADO");
    expect((await desfazer(status)).status).toBe(200);
    expect(eventoGravado().data).toMatchObject({ commercialStatus: "APROVADO", lostReason: null, lostNotes: null });
    expect(db.reservationEventStatusHistory.findMany.mock.calls[0][0].where).toEqual({ eventId: "e1", toStatus: "PERDIDO" });
  });

  test("desfazer a chegada tira o evento de realizado", async () => {
    db.reservation.findUnique.mockResolvedValue({ ...festa, status: "CHEGOU", arrivedAt: AGORA });
    db.reservationEvent.findUnique.mockResolvedValue({ ...evento, commercialStatus: "REALIZADO" });
    historico("CONTRATO_ASSINADO");
    expect((await desfazer("CHEGOU")).status).toBe(200);
    expect(eventoGravado().data).toMatchObject({ commercialStatus: "CONTRATO_ASSINADO" });
  });

  test("sem histórico, volta para orçamento", async () => {
    db.reservation.findUnique.mockResolvedValue({ ...festa, status: "CANCELADA" });
    db.reservationEvent.findUnique.mockResolvedValue(perdido);
    await desfazer("CANCELADA");
    expect(eventoGravado().data.commercialStatus).toBe("ORCAMENTO");
  });

  test.each([["CANCELADA", perdido], ["CHEGOU", { ...evento, commercialStatus: "REALIZADO" }]])("desfazer %s que mexe no evento exige poder editar eventos", async (status, atual) => {
    vi.mocked(userHasPermission).mockImplementation(permitir({ reservations: ["view", "edit", "approve"] }) as never);
    db.reservation.findUnique.mockResolvedValue({ ...festa, status });
    db.reservationEvent.findUnique.mockResolvedValue(atual);
    expect((await desfazer(status as string)).status).toBe(403);
    expect(db.reservation.updateMany).not.toHaveBeenCalled();
  });

  test("desfazer sem evento a reabrir não pede permissão de eventos", async () => {
    vi.mocked(userHasPermission).mockResolvedValue(false as never);
    db.reservation.findUnique.mockResolvedValue({ ...festa, status: "CANCELADA" });
    db.reservationEvent.findUnique.mockResolvedValue(null);
    expect((await desfazer("CANCELADA")).status).toBe(200);
  });

  test("desfazer a conclusão não mexe no evento", async () => {
    db.reservation.findUnique.mockResolvedValue({ ...festa, status: "CONCLUIDA" });
    db.reservationEvent.findUnique.mockResolvedValue({ ...evento, commercialStatus: "REALIZADO" });
    expect((await desfazer("CONCLUIDA")).status).toBe(200);
    expect(db.reservationEvent.updateMany).not.toHaveBeenCalled();
  });
});

describe("edição e ficha da reserva", () => {
  const edicao = { ...Object.fromEntries(["arrivalTime", "areaId", "tables", "channel", "occasion", "onSiteContactName", "onSiteContactPhone", "dietaryRestrictions", "notes"].map((c) => [c, null])),
    date: "2026-11-20", shift: "ALMOCO", adults: 20, childrenPaid: 2, childrenFree: 1, needsHighChair: false, needsAccessibility: false, bringsCake: false, needsDecoration: false, updatedAt: VERSAO,
    billingMode: null, deposit: null, courtesyPeople: 0, courtesyNotes: null };

  test("reserva com orçamento não vira tipo comum", async () => {
    db.reservationType.findUnique.mockResolvedValue(tipo);
    const r = await request(app).put("/reservations/r1").send({ ...edicao, typeId: "t1" });
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/orçamento/i);
  });

  test("pode trocar para outro tipo de evento", async () => {
    db.reservationType.findUnique.mockResolvedValue({ ...tipoDeEvento, id: "t3" });
    expect((await request(app).put("/reservations/r1").send({ ...edicao, typeId: "t3" })).status).toBe(200);
  });

  test("a ficha da reserva diz a etapa do evento, sem valores", async () => {
    db.reservation.findUnique.mockResolvedValue({ ...festa, event: { commercialStatus: "APROVADO" } });
    const r = await request(app).get("/reservations/r1");
    expect(r.body.eventStatus).toBe("APROVADO");
    expect(r.body).not.toHaveProperty("event");
    db.reservation.findUnique.mockResolvedValue(reserva);
    expect((await request(app).get("/reservations/r1")).body.eventStatus).toBeNull();
  });
});
