import express from "express";
import "express-async-errors";
import request from "supertest";
import { beforeEach, describe, expect, test, vi } from "vitest";

// Anonimização (LGPD). Dados fictícios (repositório público).
vi.mock("../../../config/database.js", async () => {
  const { criarBancoFalso } = await import("../../reservations/__tests__/fake-db.js");
  return { prisma: criarBancoFalso() };
});
vi.mock("../../security/security-utils.js", () => ({
  getSessionUser: vi.fn(), auditLog: vi.fn(), requestIp: vi.fn(() => "127.0.0.1"),
}));
vi.mock("../../security/menu-permissions.js", () => ({ userHasPermission: vi.fn() }));

import { prisma } from "../../../config/database.js";
import { AGORA, cliente, prepararBanco } from "../../reservations/__tests__/fake-db.js";
import { auditLog, getSessionUser } from "../../security/security-utils.js";
import { customersRouter } from "../customers.routes.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = express();
app.use(express.json());
app.use("/customers", customersRouter);
app.use((_e: unknown, _q: express.Request, res: express.Response, _n: express.NextFunction) => { res.status(500).json({ message: "erro" }); });

const anonimizar = (corpo: object = { confirm: true }) => request(app).post("/customers/c1/anonymize").send(corpo);
const dados = (tabela: string, chamada = 0) => db[tabela].updateMany.mock.calls[chamada][0];
const doCliente = { reservation: { customerId: "c1" } };
const doEvento = { event: { reservation: { customerId: "c1" } } };

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AGORA);
  vi.mocked(getSessionUser).mockResolvedValue({ id: "u1", name: "Operador", role: "ADMIN", mustChangePassword: false } as never);
  prepararBanco(db);
  db.customer.findUnique.mockResolvedValue({ ...cliente, consentLog: [], source: null });
  db.customer.updateMany.mockResolvedValue({ count: 1 });
  db.reservation.updateMany.mockResolvedValue({ count: 3 });
  db.reservation.count.mockResolvedValue(0);
  db.reservationEvent.updateMany.mockResolvedValue({ count: 1 });
  db.reservationConsumptionItem.findMany.mockResolvedValue([]);
  db.reservationEventItem.findMany.mockResolvedValue([]);
  db.reservationEvent.count.mockResolvedValue(0);
  db.reservationEventInstallment.count.mockResolvedValue(0);
});

describe("quando não pode", () => {
  test.each([{}, { confirm: false }, { confirm: true, outro: 1 }])("exige confirmação explícita: %j", async (corpo) => {
    expect((await anonimizar(corpo)).status).toBe(400);
    expect(db.customer.updateMany).not.toHaveBeenCalled();
  });

  test("cliente inexistente", async () => {
    db.customer.findUnique.mockResolvedValue(null);
    expect((await anonimizar()).status).toBe(404);
  });

  test("já anonimizado", async () => {
    db.customer.findUnique.mockResolvedValue({ ...cliente, anonymizedAt: AGORA });
    expect((await anonimizar()).status).toBe(409);
    expect(db.customer.updateMany).not.toHaveBeenCalled();
  });

  test("dois toques: o segundo encontra o cliente já anonimizado", async () => {
    db.customer.updateMany.mockResolvedValue({ count: 0 });
    expect((await anonimizar()).status).toBe(409);
    expect(db.reservation.updateMany).not.toHaveBeenCalled();
    expect(auditLog).not.toHaveBeenCalled();
  });

  test("reserva em aberto impede, sem registrar nada", async () => {
    db.reservation.count.mockResolvedValue(1);
    const r = await anonimizar();
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/em aberto/i);
    expect(db.reservation.count.mock.calls[0][0].where).toEqual({ customerId: "c1", status: { in: ["PRE_RESERVA", "CONFIRMADA", "CHEGOU"] } });
    expect(auditLog).not.toHaveBeenCalled();
  });

  test("evento sem desfecho impede: depois não haveria como marcá-lo", async () => {
    db.reservationEvent.count.mockResolvedValue(1);
    const r = await anonimizar();
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/realizado ou perdido/i);
    expect(db.reservationEvent.count.mock.calls[0][0].where).toEqual({ ...doCliente, commercialStatus: { notIn: ["REALIZADO", "PERDIDO"] } });
    expect(auditLog).not.toHaveBeenCalled();
  });

  test("parcela pendente impede: sem a pessoa não há de quem cobrar nem a quem devolver", async () => {
    db.reservationEventInstallment.count.mockResolvedValue(1);
    const r = await anonimizar();
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/parcela pendente/i);
    expect(db.reservationEventInstallment.count.mock.calls[0][0].where).toEqual({ ...doEvento, status: "PENDENTE" });
    expect(auditLog).not.toHaveBeenCalled();
  });

  test("sem sessão", async () => {
    vi.mocked(getSessionUser).mockResolvedValue(null as never);
    expect((await anonimizar()).status).toBe(401);
  });
});

describe("o que apaga", () => {
  test("a ficha do cliente, travando antes de mexer no resto", async () => {
    expect((await anonimizar()).status).toBe(200);
    expect(dados("customer")).toEqual({ where: { id: "c1", anonymizedAt: null }, data: { updatedAt: AGORA } });
    expect(dados("customer", 2)).toEqual({
      where: { id: "c1", anonymizedAt: null },
      data: {
        name: "Cliente anonimizado", nameKey: "cliente anonimizado", phone: null, secondaryPhone: null, email: null, isWhatsapp: false,
        birthDay: null, birthMonth: null, birthYear: null, city: null, neighborhood: null, companyName: null, tags: [], notes: null,
        marketingConsent: false, consentAt: null, consentChannel: null, consentByUserId: null, anonymizedAt: AGORA,
      },
    });
    const ordem = (tabela: string) => db[tabela].updateMany.mock.invocationCallOrder[0];
    expect(ordem("customer")).toBeLessThan(ordem("reservation"));
    expect(ordem("reservation")).toBeLessThan(ordem("reservationEvent"));
    expect(ordem("reservationEvent")).toBeLessThan(ordem("reservationEventInstallment"));
  });

  test("quem tinha consentido ganha o registro do fim, preservando a prova antiga", async () => {
    await anonimizar();
    expect(dados("customer", 1)).toEqual({ where: { id: "c1", anonymizedAt: null, marketingConsent: true }, data: { marketingConsent: false } });
    expect(db.customerConsentEvent.create.mock.calls).toEqual([[{ data: { customerId: "c1", granted: false, channel: "OUTRO", userId: "u1" } }]]);
  });

  test("quem não tinha consentido não ganha registro", async () => {
    db.customer.updateMany.mockImplementation(async ({ where }: { where: { marketingConsent?: boolean } }) => ({ count: where.marketingConsent ? 0 : 1 }));
    expect((await anonimizar()).status).toBe(200);
    expect(db.customerConsentEvent.create).not.toHaveBeenCalled();
  });

  test("textos livres das reservas, dos eventos, dos históricos e das parcelas, trocando a versão", async () => {
    await anonimizar();
    expect(dados("reservation")).toEqual({
      where: { customerId: "c1" },
      data: { notes: null, occasion: null, onSiteContactName: null, onSiteContactPhone: null, dietaryRestrictions: null, tables: null, cancelReason: null, pdvSaleRef: null, depositNotes: null, courtesyNotes: null, updatedAt: AGORA },
    });
    expect(dados("reservationEvent")).toEqual({
      where: doCliente, data: { lostNotes: null, packageName: null, menuDescription: null, documentUrl: null, updatedAt: AGORA },
    });
    expect(dados("reservationStatusHistory")).toEqual({ where: doCliente, data: { reason: null } });
    expect(dados("reservationEventStatusHistory")).toEqual({ where: doEvento, data: { reason: null } });
    expect(dados("reservationEventScheduleItem")).toEqual({ where: doEvento, data: { label: "Momento removido" } });
    expect(dados("reservationEventInstallment")).toEqual({ where: doEvento, data: { notes: null, updatedAt: AGORA } });
    expect(dados("reservationPayment")).toEqual({ where: { ...doCliente, paymentMethodId: null }, data: { methodLabel: "Forma removida" } });
  });

  test("descrições digitadas viram genéricas; item de prato volta ao nome do prato", async () => {
    db.reservationConsumptionItem.findMany.mockResolvedValue([
      { id: "i1", description: "Bolo da pessoa", dish: { name: "Prato Exemplo" } },
      { id: "i2", description: "Prato Exemplo", dish: { name: "Prato Exemplo" } },
    ]);
    db.reservationEventItem.findMany.mockResolvedValue([{ id: "e9", description: "Mesa da pessoa", dish: { name: "Outro Prato" } }]);
    await anonimizar();
    expect(dados("reservationConsumptionItem")).toEqual({ where: { ...doCliente, dishId: null }, data: { description: "Item removido" } });
    expect(dados("reservationEventItem")).toEqual({ where: { ...doEvento, dishId: null }, data: { description: "Item removido" } });
    expect(db.reservationConsumptionItem.update.mock.calls).toEqual([[{ where: { id: "i1" }, data: { description: "Prato Exemplo" } }]]);
    expect(db.reservationEventItem.update.mock.calls).toEqual([[{ where: { id: "e9" }, data: { description: "Outro Prato" } }]]);
  });

  test("não toca em datas, quantidades, valores nem apaga a prova de consentimento", async () => {
    await anonimizar();
    const tudo = JSON.stringify(Object.values(db).flatMap((t) => (t as { updateMany?: { mock: { calls: Array<[{ data: object }]> } } }).updateMany?.mock.calls.map(([c]) => Object.keys(c.data)) ?? []));
    expect(tudo).not.toMatch(/"date"|quantity|amount|subtotal|unitPrice|actualPeople|adults/);
    expect(db.customerConsentEvent.updateMany).not.toHaveBeenCalled();
    expect(db.customerConsentEvent.deleteMany).not.toHaveBeenCalled();
  });

  test("a auditoria leva só contagens, na mesma transação", async () => {
    await anonimizar();
    expect(auditLog).toHaveBeenCalledWith(
      { userId: "u1", ipAddress: "127.0.0.1", userAgent: "", action: "ANONYMIZE_CUSTOMER", entity: "Customer", entityId: "c1", newValue: { reservas: 3, eventos: 1 } },
      db,
    );
  });
});
