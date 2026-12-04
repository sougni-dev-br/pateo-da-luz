import { Prisma } from "@prisma/client";
import request from "supertest";
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../../config/database.js", async () => {
  const { criarBancoFalso } = await import("./fake-db.js");
  return { prisma: criarBancoFalso() };
});
vi.mock("../../security/security-utils.js", () => ({
  getSessionUser: vi.fn(), auditLog: vi.fn(), requestIp: vi.fn(() => "127.0.0.1"),
}));

import { prisma } from "../../../config/database.js";
import { auditLog, getSessionUser } from "../../security/security-utils.js";
import { resumoDoConsumo, subtotalDe } from "../reservations.consumption.js";
import { criarApp } from "./app-de-teste.js";
import { AGORA, cliente, prepararBanco, reserva } from "./fake-db.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = criarApp();
const d = (v: number | string) => new Prisma.Decimal(v);
const naMesa = { ...reserva, status: "CHEGOU", arrivedAt: AGORA, actualPeople: 4 };
const prato = { id: "p1", name: "Prato Exemplo", isActive: true, salePriceDefault: d("42.90"), fichaDeBuffet: false, fichaDeProducao: false, menu: "CARDAPIO", alsoMenu: null };
const forma = { id: "f1", name: "PIX", isActive: true, type: "PIX" };
const usado = {
  consumptionItems: [{ dishId: "p1", subtotal: d("85.80") }, { dishId: null, subtotal: d("10.00") }],
  payments: [{ paymentMethodId: "f1", methodLabel: "PIX ANTIGO", amount: d("50.00") }],
};
const consumo = {
  updatedAt: AGORA.toISOString(),
  items: [{ dishId: "p1", quantity: 2, unitPrice: 42.9 }, { description: "  Bolo da casa ", quantity: 0.5, unitPrice: 33.33 }],
  payments: [{ paymentMethodId: "f1", amount: 100 }, { methodLabel: "Vale-presente", amount: 2.47 }],
  pdvSaleRef: " 12345 ",
};
const salvar = (corpo: object = consumo) => request(app).put("/reservations/r1/consumption").send(corpo);

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AGORA);
  vi.mocked(getSessionUser).mockResolvedValue({ id: "u1", name: "Operador", role: "GESTAO_COMPLETA", mustChangePassword: false } as never);
  prepararBanco(db);
  db.reservation.findUnique.mockResolvedValue(naMesa);
  db.dish.findMany.mockResolvedValue([prato]);
  db.paymentMethod.findMany.mockResolvedValue([forma]);
});

describe("contas", () => {
  test.each([[2, 42.9, "85.80"], [0.5, 33.33, "16.67"], [0.333, 10, "3.33"], [3, 0, "0.00"]])("%d × %d = %s", (q, preco, esperado) => {
    expect(subtotalDe(q, preco).toFixed(2)).toBe(esperado);
  });

  test("total, pago, diferença e por pessoa sem erro de ponto flutuante", () => {
    const r = resumoDoConsumo({
      actualPeople: 3, pdvSaleRef: null,
      consumptionItems: [0.1, 0.2].map((v) => ({ dishId: null, description: "x", quantity: d(1), unitPrice: d(v), subtotal: d(v) })),
      payments: [{ paymentMethodId: null, methodLabel: "PIX", amount: d("0.1") }],
    });
    expect(r).toMatchObject({ total: 0.3, paidTotal: 0.1, difference: 0.2, perPerson: 0.1 });
  });

  test("o sinal pago na reserva sai do que falta receber, sem contar como pagamento", () => {
    const r = resumoDoConsumo({
      actualPeople: 4, pdvSaleRef: null, depositAmount: d("200"),
      consumptionItems: [{ dishId: null, description: "x", quantity: d(1), unitPrice: d(1000), subtotal: d("1000") }],
      payments: [{ paymentMethodId: null, methodLabel: "PIX", amount: d("300") }],
    });
    expect(r).toMatchObject({ total: 1000, deposit: 200, paidTotal: 300, difference: 500 });
  });

  test("sinal maior que o consumo deixa a diferença negativa; sem sinal ele é zero", () => {
    const vazio = { actualPeople: null, pdvSaleRef: null, consumptionItems: [], payments: [] };
    expect(resumoDoConsumo({ ...vazio, depositAmount: d("50.10") })).toMatchObject({ deposit: 50.1, difference: -50.1 });
    expect(resumoDoConsumo(vazio)).toMatchObject({ deposit: 0, difference: 0 });
  });

  test("sem itens ou sem número de pessoas não há valor por pessoa", () => {
    expect(resumoDoConsumo({ actualPeople: 3, pdvSaleRef: null, consumptionItems: [], payments: [] }).perPerson).toBeNull();
  });
});

describe("salvar consumo", () => {
  test("substitui itens e pagamentos, calcula subtotais e usa o nome do prato e da forma", async () => {
    const r = await salvar();
    expect(r.status).toBe(200);
    expect(db.reservation.updateMany).toHaveBeenCalledWith({
      where: { id: "r1", status: "CHEGOU", updatedAt: AGORA, customer: { anonymizedAt: null } }, data: { pdvSaleRef: "12345" },
    });
    expect(db.reservationConsumptionItem.deleteMany).toHaveBeenCalledWith({ where: { reservationId: "r1" } });
    expect(db.reservationPayment.deleteMany).toHaveBeenCalledWith({ where: { reservationId: "r1" } });
    const itens = db.reservationConsumptionItem.createMany.mock.calls[0][0].data;
    expect(itens.map((i: { description: string; subtotal: Prisma.Decimal; sortOrder: number }) => [i.description, i.subtotal.toFixed(2), i.sortOrder]))
      .toEqual([["Prato Exemplo", "85.80", 0], ["Bolo da casa", "16.67", 1]]);
    expect(db.reservationPayment.createMany.mock.calls[0][0].data.map((p: { methodLabel: string }) => p.methodLabel)).toEqual(["PIX", "Vale-presente"]);
  });

  test("lista vazia apaga o consumo", async () => {
    const r = await salvar({ ...consumo, items: [], payments: [], pdvSaleRef: null });
    expect(r.status).toBe(200);
    expect(db.reservationConsumptionItem.deleteMany).toHaveBeenCalled();
    expect(db.reservationConsumptionItem.createMany).not.toHaveBeenCalled();
    expect(db.reservationPayment.createMany).not.toHaveBeenCalled();
  });

  test("a auditoria recebe contagens e valores, antes e depois, sem texto livre", async () => {
    db.reservation.findUnique.mockResolvedValueOnce({ ...naMesa, ...usado });
    await salvar();
    const registrado = vi.mocked(auditLog).mock.calls[0][0];
    expect(registrado.previousValue).toEqual({ itens: 2, pagamentos: 1, total: "95.80", pago: "50.00" });
    expect(registrado.newValue).toEqual({ itens: 2, pagamentos: 2, total: "102.47", pago: "102.47" });
    expect(JSON.stringify(registrado)).not.toMatch(/Bolo|Vale|PIX|12345/);
  });

  test("grava a ordem dos pagamentos", async () => {
    await salvar();
    expect(db.reservationPayment.createMany.mock.calls[0][0].data.map((p: { sortOrder: number }) => p.sortOrder)).toEqual([0, 1]);
  });

  test("forma já usada conserva o nome da época", async () => {
    db.reservation.findUnique.mockResolvedValueOnce({ ...naMesa, ...usado });
    await salvar();
    expect(db.reservationPayment.createMany.mock.calls[0][0].data[0].methodLabel).toBe("PIX ANTIGO");
  });

  test("nome de cadastro comprido é cortado no limite que a regravação aceita", async () => {
    db.dish.findMany.mockResolvedValue([{ ...prato, name: "P".repeat(200) }]);
    db.paymentMethod.findMany.mockResolvedValue([{ ...forma, name: "F".repeat(90) }]);
    await salvar({ ...consumo, items: [{ dishId: "p1", quantity: 1, unitPrice: 1 }], payments: [{ paymentMethodId: "f1", amount: 1 }] });
    expect(db.reservationConsumptionItem.createMany.mock.calls[0][0].data[0].description).toHaveLength(160);
    expect(db.reservationPayment.createMany.mock.calls[0][0].data[0].methodLabel).toHaveLength(60);
  });

  test.each(["PRE_RESERVA", "CONFIRMADA", "CANCELADA", "NO_SHOW"])("em %s não há consumo", async (status) => {
    db.reservation.findUnique.mockResolvedValue({ ...naMesa, status });
    expect((await salvar()).status).toBe(409);
    expect(db.reservationConsumptionItem.deleteMany).not.toHaveBeenCalled();
  });

  test.each([
    ["tela desatualizada", {}, { ...consumo, updatedAt: "2026-10-10T14:00:00.000Z" }],
    ["cliente anonimizado", { customer: { ...cliente, anonymizedAt: AGORA } }, consumo],
  ])("recusa %s", async (_nome, extra, corpo) => {
    db.reservation.findUnique.mockResolvedValue({ ...naMesa, ...extra });
    expect((await salvar(corpo)).status).toBe(409);
    expect(db.reservation.updateMany).not.toHaveBeenCalled();
  });

  test("só a versão antiga vem marcada como tela desatualizada", async () => {
    const velha = await salvar({ ...consumo, updatedAt: "2020-01-01T00:00:00.000Z" });
    expect(velha.status).toBe(409);
    expect(velha.body.stale).toBe(true);
  });

  test("alteração simultânea responde 409 sem apagar nada", async () => {
    db.reservation.updateMany.mockResolvedValue({ count: 0 });
    expect((await salvar()).status).toBe(409);
    expect(db.reservationConsumptionItem.deleteMany).not.toHaveBeenCalled();
  });

  test("reserva inexistente responde 404", async () => {
    db.reservation.findUnique.mockResolvedValue(null);
    expect((await salvar()).status).toBe(404);
  });

  test.each([
    ["prato inexistente", () => db.dish.findMany.mockResolvedValue([])],
    ["prato desativado", () => db.dish.findMany.mockResolvedValue([{ ...prato, isActive: false }])],
    ["forma inexistente", () => db.paymentMethod.findMany.mockResolvedValue([])],
    ["forma desativada", () => db.paymentMethod.findMany.mockResolvedValue([{ ...forma, isActive: false }])],
    ["ficha de buffet", () => db.dish.findMany.mockResolvedValue([{ ...prato, fichaDeBuffet: true }])],
    ["ficha de produção", () => db.dish.findMany.mockResolvedValue([{ ...prato, fichaDeProducao: true }])],
    ["prato só de delivery", () => db.dish.findMany.mockResolvedValue([{ ...prato, menu: "DELIVERY" }])],
    ["forma de reembolso", () => db.paymentMethod.findMany.mockResolvedValue([{ ...forma, type: "REIMBURSEMENT" }])],
    ["forma antiga parcelada", () => db.paymentMethod.findMany.mockResolvedValue([{ ...forma, name: "CARTAO CREDITO 3X" }])],
  ])("recusa %s", async (_nome, preparar) => {
    preparar();
    expect((await salvar()).status).toBe(400);
    expect(db.reservation.updateMany).not.toHaveBeenCalled();
  });

  test("mantém prato e forma desativados que o consumo já usava", async () => {
    db.dish.findMany.mockResolvedValue([{ ...prato, isActive: false }]);
    db.paymentMethod.findMany.mockResolvedValue([{ ...forma, isActive: false }]);
    db.reservation.findUnique.mockResolvedValueOnce({ ...naMesa, ...usado });
    expect((await salvar()).status).toBe(200);
  });

  const item = { description: "Item", quantity: 1, unitPrice: 10 };
  test.each([
    [{ items: [] }, /updatedAt/],
    [{ ...consumo, items: [{ ...item, quantity: 0 }] }, /quantity/],
    [{ ...consumo, items: [{ ...item, quantity: 1.0005 }] }, /casas/],
    [{ ...consumo, items: [{ ...item, unitPrice: -1 }] }, /unitPrice/],
    [{ ...consumo, items: [{ ...item, unitPrice: 1.001 }] }, /casas/],
    [{ ...consumo, items: [{ ...item, unitPrice: 1e9 }] }, /unitPrice/],
    [{ ...consumo, items: [{ quantity: 1, unitPrice: 1 }] }, /descri/i],
    [{ ...consumo, items: [{ ...item, subtotal: 999 }] }, /subtotal/],
    [{ ...consumo, items: Array.from({ length: 201 }, () => item) }, /items/],
    [{ ...consumo, payments: [{ amount: 10 }] }, /forma/i],
    [{ ...consumo, payments: [{ methodLabel: "PIX", amount: 0 }] }, /amount/],
    [{ ...consumo, payments: Array.from({ length: 21 }, () => ({ methodLabel: "PIX", amount: 1 })) }, /payments/],
  ])("valida a entrada %#", async (corpo, mensagem) => {
    const r = await salvar(corpo as object);
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(mensagem);
    expect(db.reservation.updateMany).not.toHaveBeenCalled();
  });
});

describe("ficha, desfazer e listas de apoio", () => {
  test("a ficha traz o consumo resumido", async () => {
    db.reservation.findUnique.mockResolvedValue({
      ...naMesa, pdvSaleRef: "12345",
      consumptionItems: [{ dishId: "p1", description: "Prato Exemplo", quantity: d(2), unitPrice: d("42.90"), subtotal: d("85.80") }],
      payments: [{ paymentMethodId: "f1", methodLabel: "PIX", amount: d("85.80") }],
    });
    const r = await request(app).get("/reservations/r1");
    expect(r.body.consumption).toEqual({
      items: [{ dishId: "p1", description: "Prato Exemplo", quantity: 2, unitPrice: 42.9, subtotal: 85.8 }],
      payments: [{ paymentMethodId: "f1", methodLabel: "PIX", amount: 85.8 }],
      total: 85.8, deposit: 0, paidTotal: 85.8, difference: 0, perPerson: 21.45, pdvSaleRef: "12345",
    });
    expect(r.body).not.toHaveProperty("consumptionItems");
    expect(r.body).not.toHaveProperty("pdvSaleRef");
  });

  test.each([["reservationConsumptionItem"], ["reservationPayment"]])("não desfaz a chegada enquanto houver %s", async (tabela) => {
    db[tabela].count.mockResolvedValue(1);
    const r = await request(app).post("/reservations/r1/undo-status").send({ from: "CHEGOU", reason: "engano" });
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/consumo/i);
    expect(db.reservation.updateMany).not.toHaveBeenCalled();
  });

  test("não desfaz a chegada enquanto houver referência do PDV", async () => {
    db.reservation.findUnique.mockResolvedValue({ ...naMesa, pdvSaleRef: "12345" });
    const r = await request(app).post("/reservations/r1/undo-status").send({ from: "CHEGOU", reason: "engano" });
    expect(r.status).toBe(409);
    expect(db.reservation.updateMany).not.toHaveBeenCalled();
  });

  test("busca de pratos ignora acento, devolve nome e preço e nunca custo", async () => {
    db.dish.findMany.mockResolvedValue([
      { id: "p1", name: "Filé à Moda Exemplo", salePriceDefault: d("59.90") }, { id: "p2", name: "Salada", salePriceDefault: null },
    ]);
    const r = await request(app).get("/reservations/dish-search?q=file%20a");
    expect(r.body).toEqual({ items: [{ id: "p1", name: "Filé à Moda Exemplo", price: 59.9 }] });
    const consulta = db.dish.findMany.mock.calls[0][0];
    expect(consulta.where).toMatchObject({ isActive: true, fichaDeBuffet: false, fichaDeProducao: false });
    expect(consulta.select).toEqual({ id: true, name: true, salePriceDefault: true });
  });

  test("busca de pratos limita o resultado e exige ao menos 2 letras", async () => {
    db.dish.findMany.mockResolvedValue(Array.from({ length: 50 }, (_, i) => ({ id: `p${i}`, name: `Prato ${i}`, salePriceDefault: null })));
    expect((await request(app).get("/reservations/dish-search?q=prato")).body.items).toHaveLength(20);
    expect((await request(app).get("/reservations/dish-search?q=!!")).body.items).toEqual([]);
    expect((await request(app).get("/reservations/dish-search?q=p")).status).toBe(400);
    expect((await request(app).get("/reservations/dish-search")).status).toBe(400);
  });

  test("opções trazem as formas de pagamento ativas, sem as antigas parceladas", async () => {
    db.paymentMethod.findMany.mockResolvedValue([{ id: "f1", name: "PIX" }, { id: "f2", name: "CARTAO CREDITO 3X" }]);
    const r = await request(app).get("/reservations/options");
    expect(r.body.paymentMethods).toEqual([{ id: "f1", name: "PIX" }]);
    expect(db.paymentMethod.findMany.mock.calls[0][0]).toMatchObject({ where: { isActive: true, type: { not: "REIMBURSEMENT" } }, select: { id: true, name: true } });
  });
});
