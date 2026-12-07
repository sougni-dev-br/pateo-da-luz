import { Prisma } from "@prisma/client";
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
import { d, eventoCompleto, festa, parcela, permitir, pix, TUDO, VERSAO } from "./apoio.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = criarApp();
const base = "/reservation-events/r1/installments";
const nova = { eventUpdatedAt: VERSAO, kind: "PARCELA", amount: 500.5, dueDate: "2026-11-01", notes: " Combinado fictício " };
const edicao = { updatedAt: VERSAO, kind: "SINAL", amount: 800, dueDate: "2026-11-02", notes: null };
const pagamento = { updatedAt: VERSAO, paidDate: "2026-10-10", paymentMethodId: "f1" };
const paga = { ...parcela, status: "PAGO", paidDate: new Date("2026-10-09T00:00:00Z"), paymentMethodId: "f1", paymentMethod: { name: "PIX" } };
const gravado = () => db.reservationEventInstallment.updateMany.mock.calls[0][0];

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AGORA);
  vi.mocked(getSessionUser).mockResolvedValue({ id: "u1", name: "Operador", role: "GESTAO_COMPLETA", mustChangePassword: false } as never);
  vi.mocked(userHasPermission).mockImplementation(permitir(TUDO) as never);
  prepararBanco(db);
  db.reservation.findUnique.mockResolvedValue(festa);
  db.reservationEvent.findUnique.mockResolvedValue(eventoCompleto);
  db.reservationEventInstallment.findMany.mockResolvedValue([parcela]);
  db.reservationEventInstallment.findUnique.mockResolvedValue(parcela);
  db.paymentMethod.findMany.mockResolvedValue([pix]);
});

describe("lista", () => {
  test("traz as parcelas, o atraso calculado, os totais e as formas de pagamento", async () => {
    const r = await request(app).get(base);
    expect(r.status).toBe(200);
    expect(r.body.items[0]).toMatchObject({ id: "pa1", kind: "SINAL", sequence: 1, amount: 1000, dueDate: "2026-10-05", status: "PENDENTE", overdue: true });
    expect(r.body.totals).toEqual({ total: 3250, scheduled: 1000, paid: 0, balance: 3250, unscheduled: 2250 });
    expect(r.body.paymentMethods).toEqual([{ id: "f1", name: "PIX", isActive: true, type: "PIX" }]);
  });

  test("sem evento, 404", async () => {
    db.reservationEvent.findUnique.mockResolvedValue(null);
    expect((await request(app).get(base)).status).toBe(404);
  });
});

describe("lançar", () => {
  test("numera depois da última e trava a versão do evento (toque duplo não duplica)", async () => {
    db.reservationEventInstallment.findMany.mockResolvedValue([{ ...parcela, sequence: 3 }]);
    const r = await request(app).post(base).send(nova);
    expect(r.status).toBe(201);
    expect(db.reservationEvent.updateMany.mock.calls[0][0].where).toMatchObject({ id: "e1", updatedAt: AGORA });
    expect(db.reservationEventInstallment.create.mock.calls[0][0].data).toMatchObject({ eventId: "e1", sequence: 4, amount: 500.5, notes: "Combinado fictício", createdById: "u1" });
    expect(JSON.stringify(vi.mocked(auditLog).mock.calls)).not.toMatch(/fictício/);
  });

  test("não cria lançamento em nenhum outro módulo", async () => {
    await request(app).post(base).send(nova);
    // O banco de mentira não tem Caixa, Contas a Receber nem DRE: qualquer tentativa viraria erro 500.
    expect(db.reservationEventInstallment.create).toHaveBeenCalledTimes(1);
  });

  test("versão antiga do evento responde 409", async () => {
    db.reservationEvent.updateMany.mockResolvedValue({ count: 0 });
    expect((await request(app).post(base).send(nova)).status).toBe(409);
    expect(db.reservationEventInstallment.create).not.toHaveBeenCalled();
  });

  test("evento perdido não recebe parcela", async () => {
    db.reservationEvent.findUnique.mockResolvedValue({ ...eventoCompleto, commercialStatus: "PERDIDO" });
    expect((await request(app).post(base).send(nova)).status).toBe(409);
  });

  test.each([{ amount: 0 }, { amount: 10.001 }, { dueDate: "ontem" }, { kind: "OUTRO" }, { status: "PAGO" }])("recusa %o", async (campo) => {
    expect((await request(app).post(base).send({ ...nova, ...campo })).status).toBe(400);
  });
});

describe("alterar", () => {
  test("só a parcela pendente, com a versão lida", async () => {
    expect((await request(app).put(`${base}/pa1`).send(edicao)).status).toBe(200);
    expect(gravado()).toMatchObject({ where: { id: "pa1", status: "PENDENTE", updatedAt: AGORA }, data: { kind: "SINAL", amount: 800 } });
    expect(vi.mocked(auditLog).mock.calls[0][0]).toMatchObject({ previousValue: { amount: "1000.00", dueDate: "2026-10-05" }, newValue: { amount: "800.00", dueDate: "2026-11-02" } });
  });

  test("paga precisa ser estornada antes", async () => {
    db.reservationEventInstallment.findUnique.mockResolvedValue(paga);
    expect((await request(app).put(`${base}/pa1`).send(edicao)).status).toBe(409);
  });

  test("parcela de outro evento é 404", async () => {
    db.reservationEventInstallment.findUnique.mockResolvedValue({ ...parcela, eventId: "e9" });
    expect((await request(app).put(`${base}/pa1`).send(edicao)).status).toBe(404);
  });

  test("identificador estranho é 404", async () => {
    expect((await request(app).put(`${base}/a%00b`).send(edicao)).status).toBe(404);
  });
});

describe("pagamento e estorno", () => {
  const pagar = (corpo: object = pagamento) => request(app).post(`${base}/pa1/payment`).send(corpo);

  test("registra a data e a forma", async () => {
    expect((await pagar()).status).toBe(200);
    expect(gravado()).toMatchObject({ where: { id: "pa1", status: "PENDENTE", updatedAt: AGORA }, data: { status: "PAGO", paidDate: new Date("2026-10-10T00:00:00Z"), paymentMethodId: "f1" } });
  });

  test("forma de pagamento é opcional", async () => {
    expect((await pagar({ ...pagamento, paymentMethodId: null })).status).toBe(200);
  });

  test("não aceita data futura nem reembolso", async () => {
    expect((await pagar({ ...pagamento, paidDate: "2026-10-11" })).status).toBe(400);
    db.paymentMethod.findMany.mockResolvedValue([{ ...pix, type: "REIMBURSEMENT" }]);
    expect((await pagar()).status).toBe(400);
  });

  test.each([
    ["pagar", () => pagar()],
    ["alterar", () => request(app).put(`${base}/pa1`).send(edicao)],
  ])("%s trava a linha do evento: perda simultânea não passa junto", async (_n, acao) => {
    expect((await acao()).status).toBe(200);
    expect(db.reservationEvent.updateMany.mock.calls[0][0].where).toEqual({ id: "e1", commercialStatus: { not: "PERDIDO" } });
    db.reservationEvent.updateMany.mockResolvedValue({ count: 0 });
    db.reservationEventInstallment.updateMany.mockClear();
    expect((await acao()).status).toBe(409);
    expect(db.reservationEventInstallment.updateMany).not.toHaveBeenCalled();
  });

  test("segundo toque não paga de novo", async () => {
    db.reservationEventInstallment.updateMany.mockResolvedValue({ count: 0 });
    expect((await pagar()).status).toBe(409);
    expect(auditLog).not.toHaveBeenCalled();
  });

  test("estorno volta para pendente e a auditoria guarda o que foi desfeito", async () => {
    db.reservationEventInstallment.findUnique.mockResolvedValue(paga);
    expect((await request(app).post(`${base}/pa1/reverse`).send({ updatedAt: VERSAO })).status).toBe(200);
    expect(gravado().data).toMatchObject({ status: "PENDENTE", paidDate: null, paymentMethodId: null });
    expect(vi.mocked(auditLog).mock.calls[0][0]).toMatchObject({ previousValue: { status: "PAGO", paidDate: "2026-10-09", paymentMethodId: "f1" } });
  });

  test("cliente anonimizado: a baixa é recusada", async () => {
    db.reservation.findUnique.mockResolvedValue({ ...festa, customer: { ...festa.customer, anonymizedAt: AGORA } });
    const r = await pagar();
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/anonimizad/i);
    expect(db.reservationEventInstallment.updateMany).not.toHaveBeenCalled();
  });

  test("cliente anonimizado: estornar continua valendo, para acertar o que foi devolvido", async () => {
    db.reservation.findUnique.mockResolvedValue({ ...festa, customer: { ...festa.customer, anonymizedAt: AGORA } });
    db.reservationEventInstallment.findUnique.mockResolvedValue(paga);
    expect((await request(app).post(`${base}/pa1/reverse`).send({ updatedAt: VERSAO })).status).toBe(200);
  });

  test("não estorna o que não foi pago", async () => {
    expect((await request(app).post(`${base}/pa1/reverse`).send({ updatedAt: VERSAO })).status).toBe(409);
  });
});

describe("cancelar", () => {
  const apagar = () => request(app).delete(`${base}/pa1`).send({ updatedAt: VERSAO });

  test("não apaga: marca como cancelada", async () => {
    expect((await apagar()).status).toBe(200);
    expect(gravado().data).toEqual({ status: "CANCELADO" });
    expect(db.reservationEventInstallment.deleteMany).not.toHaveBeenCalled();
  });

  test.each([paga, { ...parcela, status: "CANCELADO" }])("paga ou já cancelada responde 409", async (atual) => {
    db.reservationEventInstallment.findUnique.mockResolvedValue(atual);
    expect((await apagar()).status).toBe(409);
  });
});

describe("erros", () => {
  test("numeração disputada vira 409", async () => {
    db.reservationEventInstallment.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "5" }));
    expect((await request(app).post(base).send(nova)).status).toBe(409);
  });

  test("falha inesperada não vira mensagem de negócio", async () => {
    db.reservationEventInstallment.create.mockRejectedValue(new Error("banco fora"));
    expect((await request(app).post(base).send(nova)).status).toBe(500);
  });

  test("sem sessão, 401", async () => {
    vi.mocked(getSessionUser).mockResolvedValue(null as never);
    expect((await request(app).post(base).send(nova)).status).toBe(401);
  });

  test("valor zero no total não quebra a conta", async () => {
    db.reservationEvent.findUnique.mockResolvedValue({ ...eventoCompleto, pricePerPerson: null, items: [], discountAmount: d(0) });
    expect((await request(app).get(base)).body.totals.total).toBeNull();
  });
});

describe("tela atrasada", () => {
  const antiga = "2020-01-01T00:00:00.000Z";

  test("baixa em parcela que outra pessoa já pagou avisa que a tela está atrasada", async () => {
    db.reservationEventInstallment.findUnique.mockResolvedValue(paga);
    const r = await request(app).post(`${base}/pa1/payment`).send({ ...pagamento, updatedAt: antiga });
    expect(r.status).toBe(409);
    expect(r.body.stale).toBe(true);
  });

  test("lançar com versão antiga num evento já perdido também", async () => {
    db.reservationEvent.findUnique.mockResolvedValue({ ...eventoCompleto, commercialStatus: "PERDIDO" });
    const r = await request(app).post(base).send({ ...nova, eventUpdatedAt: antiga });
    expect(r.body.stale).toBe(true);
  });
});
