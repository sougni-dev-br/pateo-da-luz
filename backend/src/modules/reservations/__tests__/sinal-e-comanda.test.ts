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
import { d, eventoCompleto, festa, parcela, permitir, pix, TUDO, VERSAO } from "../../reservation-events/__tests__/apoio.js";
import { userHasPermission } from "../../security/menu-permissions.js";
import { auditLog, getSessionUser } from "../../security/security-utils.js";
import { criarApp } from "./app-de-teste.js";
import { AGORA, HOJE, prepararBanco, reserva } from "./fake-db.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = criarApp();

const nova = { customer: { phone: "(11) 90000-0001", name: "Cliente Novo" }, typeId: "t1", date: HOJE, shift: "ALMOCO", adults: 4 };
const sinal = { amount: 200.5, date: "2026-10-09", paymentMethodId: "f1", notes: "Combinado fictício" };
const comSinal = {
  depositAmount: d("200.50"), depositDate: new Date("2026-10-09T00:00:00Z"), depositMethodId: "f1",
  depositMethodLabel: "PIX", depositNotes: "Combinado fictício",
};
const edicao = {
  updatedAt: VERSAO, typeId: "t1", date: HOJE, shift: "ALMOCO", arrivalTime: "12:30", adults: 4, childrenPaid: 1, childrenFree: 1,
  areaId: null, tables: null, channel: null, occasion: null, onSiteContactName: null, onSiteContactPhone: null, dietaryRestrictions: null,
  needsHighChair: false, needsAccessibility: false, bringsCake: false, needsDecoration: false, notes: null, billingMode: null, deposit: null, courtesyPeople: 0, courtesyNotes: null,
};
const criada = () => db.reservation.create.mock.calls[0][0].data;
const editada = () => db.reservation.updateMany.mock.calls[0][0].data;

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AGORA);
  vi.mocked(getSessionUser).mockResolvedValue({ id: "u1", name: "Operador", role: "GESTAO_COMPLETA", mustChangePassword: false } as never);
  vi.mocked(userHasPermission).mockImplementation(permitir(TUDO) as never);
  prepararBanco(db);
  db.paymentMethod.findMany.mockResolvedValue([pix]);
});

describe("nova reserva com sinal e comanda", () => {
  test("sem informar, fica sem sinal e com a comanda a definir", async () => {
    expect((await request(app).post("/reservations").send(nova)).status).toBe(201);
    expect(criada()).toMatchObject({ billingMode: null, depositAmount: null, depositDate: null, depositMethodId: null, depositMethodLabel: null, depositNotes: null });
    expect(criada()).not.toHaveProperty("deposit");
  });

  test("grava valor, data, forma (com o nome da época), observação e o tipo de comanda", async () => {
    const r = await request(app).post("/reservations").send({ ...nova, billingMode: "UNICA", deposit: sinal });
    expect(r.status).toBe(201);
    expect(criada()).toMatchObject({ billingMode: "UNICA", depositAmount: 200.5, depositMethodId: "f1", depositMethodLabel: "PIX", depositNotes: "Combinado fictício" });
    expect(criada().depositDate).toEqual(new Date("2026-10-09T00:00:00Z"));
  });

  test.each([
    ["valor zero", { amount: 0 }],
    ["três casas", { amount: 10.001 }],
    ["data futura", { date: "2026-10-11" }],
    ["sem forma", { paymentMethodId: "" }],
    ["sem data", { date: undefined }],
  ])("recusa sinal com %s", async (_nome, mudou) => {
    const r = await request(app).post("/reservations").send({ ...nova, deposit: { ...sinal, ...mudou } });
    expect(r.status).toBe(400);
    expect(db.reservation.create).not.toHaveBeenCalled();
  });

  test.each([
    ["que não existe", []],
    ["desativada", [{ ...pix, isActive: false }]],
    ["de reembolso", [{ ...pix, type: "REIMBURSEMENT" }]],
  ])("recusa forma de pagamento %s", async (_nome, formas) => {
    db.paymentMethod.findMany.mockResolvedValue(formas);
    const r = await request(app).post("/reservations").send({ ...nova, deposit: sinal });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/forma de pagamento/i);
    expect(db.reservation.create).not.toHaveBeenCalled();
  });

  test("recusa tipo de comanda desconhecido", async () => {
    expect((await request(app).post("/reservations").send({ ...nova, billingMode: "MISTA" })).status).toBe(400);
  });
});

describe("cortesia", () => {
  test("sem informar, ninguém é cortesia", async () => {
    await request(app).post("/reservations").send(nova);
    expect(criada()).toMatchObject({ courtesyPeople: 0, courtesyNotes: null });
  });

  test("grava quantas pessoas não pagam e o motivo", async () => {
    const r = await request(app).post("/reservations").send({ ...nova, courtesyPeople: 2, courtesyNotes: " Aniversariante e acompanhante " });
    expect(r.status).toBe(201);
    expect(criada()).toMatchObject({ courtesyPeople: 2, courtesyNotes: "Aniversariante e acompanhante" });
  });

  test("aceita só a descrição, para cortesia que não é de pessoa", async () => {
    expect((await request(app).post("/reservations").send({ ...nova, courtesyNotes: "Sobremesa fictícia" })).status).toBe(201);
  });

  test.each([
    ["mais cortesias que pagantes", { adults: 2, childrenPaid: 1, childrenFree: 3, courtesyPeople: 4 }],
    ["número negativo", { courtesyPeople: -1 }],
    ["fração", { courtesyPeople: 1.5 }],
  ])("recusa %s", async (_nome, mudou) => {
    expect((await request(app).post("/reservations").send({ ...nova, ...mudou })).status).toBe(400);
    expect(db.reservation.create).not.toHaveBeenCalled();
  });

  test("na edição, reduzir os pagantes abaixo das cortesias é recusado", async () => {
    expect((await request(app).put("/reservations/r1").send({ ...edicao, adults: 1, childrenPaid: 0, courtesyPeople: 2 })).status).toBe(400);
  });

  test("no evento, quem é cortesia sai do número cobrado, sem furar o mínimo garantido", async () => {
    db.reservationEvent.findUnique.mockResolvedValue(eventoCompleto);
    db.reservation.findUnique.mockResolvedValue({ ...festa, adults: 40, childrenPaid: 0, courtesyPeople: 2 });
    expect((await request(app).get("/reservation-events/r1/installments")).body.totals.total).toBe(4050); // 38 × 100 + 300 − 50
    db.reservation.findUnique.mockResolvedValue({ ...festa, adults: 30, childrenPaid: 0, courtesyPeople: 2 });
    expect((await request(app).get("/reservation-events/r1/installments")).body.totals.total).toBe(3250); // mínimo de 30
  });
});

describe("reenvio do mesmo formulário", () => {
  const enviada = { ...nova, clientRequestId: "pedido-0001", childrenPaid: 1, childrenFree: 1, arrivalTime: "12:30", billingMode: "INDIVIDUAL", deposit: sinal };
  const gravada = { ...reserva, clientRequestId: "pedido-0001", billingMode: "INDIVIDUAL", ...comSinal };

  test("com os mesmos dados devolve a reserva já criada", async () => {
    db.reservation.findUnique.mockResolvedValue(gravada);
    const r = await request(app).post("/reservations").send(enviada);
    expect(r.status).toBe(200);
    expect(db.reservation.create).not.toHaveBeenCalled();
  });

  test.each([
    ["outro valor de sinal", { deposit: { ...sinal, amount: 300 } }],
    ["sem o sinal", { deposit: null }],
    ["outra comanda", { billingMode: "UNICA" }],
  ])("com %s avisa que não foi gravado", async (_nome, mudou) => {
    db.reservation.findUnique.mockResolvedValue(gravada);
    expect((await request(app).post("/reservations").send({ ...enviada, ...mudou })).status).toBe(409);
  });
});

describe("ficha e edição", () => {
  test("a ficha traz o sinal agrupado, sem as colunas soltas", async () => {
    db.reservation.findUnique.mockResolvedValue({ ...reserva, billingMode: "UNICA", ...comSinal });
    const r = await request(app).get("/reservations/r1");
    expect(r.body.billingMode).toBe("UNICA");
    expect(r.body.deposit).toEqual({ amount: 200.5, date: "2026-10-09", paymentMethodId: "f1", notes: "Combinado fictício", methodLabel: "PIX" });
    expect(r.body).not.toHaveProperty("depositAmount");
  });

  test("forma desativada depois continua valendo se não mudou, com o nome da época", async () => {
    db.reservation.findUnique.mockResolvedValue({ ...reserva, ...comSinal, depositMethodLabel: "Nome antigo" });
    db.paymentMethod.findMany.mockResolvedValue([{ ...pix, isActive: false }]);
    const r = await request(app).put("/reservations/r1").send({ ...edicao, deposit: { ...sinal, amount: 250 } });
    expect(r.status).toBe(200);
    expect(editada()).toMatchObject({ depositAmount: 250, depositMethodLabel: "Nome antigo" });
  });

  test("tirar o sinal limpa todas as colunas e a auditoria guarda só o nome do campo", async () => {
    db.reservation.findUnique.mockResolvedValue({ ...reserva, ...comSinal });
    expect((await request(app).put("/reservations/r1").send(edicao)).status).toBe(200);
    expect(editada()).toMatchObject({ depositAmount: null, depositDate: null, depositMethodId: null, depositMethodLabel: null, depositNotes: null });
    expect(vi.mocked(auditLog).mock.calls[0][0].newValue).toEqual({ campos: ["deposit"] });
  });

  test("sinal igual ao gravado não conta como alteração", async () => {
    db.reservation.findUnique.mockResolvedValue({ ...reserva, ...comSinal });
    await request(app).put("/reservations/r1").send({ ...edicao, deposit: sinal });
    expect(vi.mocked(auditLog).mock.calls[0][0].newValue).toEqual({ campos: [] });
  });

  test("a edição exige as chaves de sinal e comanda: tela antiga não apaga o sinal", async () => {
    const { deposit: _sem, ...parcial } = edicao;
    expect((await request(app).put("/reservations/r1").send(parcial)).status).toBe(400);
  });

  test("não registra o sinal na reserva se o evento já tem parcela de sinal", async () => {
    db.reservationEventInstallment.count.mockResolvedValue(1);
    const r = await request(app).put("/reservations/r1").send({ ...edicao, deposit: sinal });
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/sinal/i);
    expect(db.reservationEventInstallment.count.mock.calls[0][0].where).toEqual({ kind: "SINAL", status: { not: "CANCELADO" }, event: { reservationId: "r1" } });
    // Conferido depois do UPDATE, que trava a reserva; o erro desfaz a transação.
    expect(db.reservation.updateMany.mock.invocationCallOrder[0]).toBeLessThan(db.reservationEventInstallment.count.mock.invocationCallOrder[0]);
    expect(auditLog).not.toHaveBeenCalled();
  });

  describe("reserva com evento", () => {
    beforeEach(() => {
      db.reservationEvent.findUnique.mockResolvedValue({ id: "e1" });
      vi.mocked(userHasPermission).mockImplementation(permitir({ reservations: ["view", "edit"] }) as never);
    });

    test.each([
      ["o sinal", { deposit: sinal }],
      ["as cortesias", { courtesyPeople: 1 }],
    ])("sem a permissão de valores, não muda %s", async (_nome, mudou) => {
      const r = await request(app).put("/reservations/r1").send({ ...edicao, ...mudou });
      expect(r.status).toBe(403);
      expect(r.body.message).toMatch(/valores de eventos/i);
      expect(db.reservation.updateMany).not.toHaveBeenCalled();
    });

    test("sem a permissão de valores, o resto continua editável", async () => {
      expect((await request(app).put("/reservations/r1").send({ ...edicao, tables: "7" })).status).toBe(200);
    });

    test("com a permissão de valores, muda", async () => {
      vi.mocked(userHasPermission).mockImplementation(permitir(TUDO) as never);
      expect((await request(app).put("/reservations/r1").send({ ...edicao, courtesyPeople: 1 })).status).toBe(200);
      expect(userHasPermission).toHaveBeenCalledWith(expect.anything(), "reservation-events-values", "edit");
    });
  });
});

describe("evento de uma reserva com sinal", () => {
  const base = "/reservation-events/r1/installments";
  beforeEach(() => {
    db.reservation.findUnique.mockResolvedValue({ ...festa, ...comSinal });
    db.reservationEvent.findUnique.mockResolvedValue(eventoCompleto);
    db.reservationEventInstallment.findMany.mockResolvedValue([{ ...parcela, kind: "PARCELA" }]);
    db.reservationEventInstallment.findUnique.mockResolvedValue({ ...parcela, kind: "PARCELA" });
  });

  test("o sinal da reserva conta como recebido no evento", async () => {
    const r = await request(app).get(base);
    expect(r.body.totals).toEqual({ total: 3250, scheduled: 1200.5, paid: 200.5, balance: 3049.5, unscheduled: 2049.5 });
    expect(r.body.reservationDeposit).toMatchObject({ amount: 200.5, methodLabel: "PIX" });
  });

  test("sinal gravado na reserva no meio do caminho também barra a parcela", async () => {
    db.reservation.findUnique.mockResolvedValue(festa);
    db.$queryRaw.mockResolvedValue([{ depositAmount: d("200.50") }]);
    const r = await request(app).post(base).send({ eventUpdatedAt: VERSAO, kind: "SINAL", amount: 100, dueDate: "2026-11-01" });
    expect(r.status).toBe(409);
    expect(db.reservationEventInstallment.create).not.toHaveBeenCalled();
    const alterar = await request(app).put(`${base}/pa1`).send({ updatedAt: VERSAO, kind: "SINAL", amount: 100, dueDate: "2026-11-01", notes: null });
    expect(alterar.status).toBe(409);
    expect(db.reservationEventInstallment.updateMany).not.toHaveBeenCalled();
  });

  test("não aceita lançar um segundo sinal como parcela", async () => {
    const r = await request(app).post(base).send({ eventUpdatedAt: VERSAO, kind: "SINAL", amount: 100, dueDate: "2026-11-01" });
    expect(r.status).toBe(409);
    expect(db.reservationEventInstallment.create).not.toHaveBeenCalled();
  });

  test("nem transformar uma parcela em sinal", async () => {
    const r = await request(app).put(`${base}/pa1`).send({ updatedAt: VERSAO, kind: "SINAL", amount: 100, dueDate: "2026-11-01", notes: null });
    expect(r.status).toBe(409);
    expect(db.reservationEventInstallment.updateMany).not.toHaveBeenCalled();
  });

  test("a lista de eventos soma o sinal no recebido", async () => {
    const naLista = { ...eventoCompleto, installments: [], reservation: { ...festa, ...comSinal, type: { name: "Confraternização" } } };
    db.reservationEvent.findMany.mockResolvedValue([naLista]);
    const r = await request(app).get("/reservation-events");
    expect(r.body.items[0].paid).toBe(200.5);
  });
});
