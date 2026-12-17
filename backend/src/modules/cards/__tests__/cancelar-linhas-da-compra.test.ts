import { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, test, vi } from "vitest";

// Cancelar compra no cartão: parcela em fatura aberta some; parcela em fatura fechada/paga fica
// (o banco cobrou) e ganha um crédito de estorno, no mesmo cartão, na próxima fatura aberta.

vi.mock("../../../config/database.js", () => ({ prisma: {} }));

import { cancelarLinhasDaCompra, jaCobradaNaFatura, marcaDeEstornoDeCancelamento } from "../cards.service.js";

const cartao = { id: "c1", name: "Cartão", bankName: "Banco", last4Digits: "1111", closingDay: 5, dueDay: 18 };
const fatura = (id: string, mes: number, status: string, ano = 2026) =>
  ({ id, creditCardId: "c1", competenceYear: ano, competenceMonth: mes, status, creditCard: cartao });
const linha = (id: string, parcela: number, statement: ReturnType<typeof fatura>, valor = 100, cardFinalId: string | null = "f-virtual") =>
  ({ id, statementId: statement.id, installment: parcela, totalInstallments: 3, value: new Prisma.Decimal(valor), cardFinalId, description: "Anuidade", statement });

const tx = {
  creditCardStatementItem: { findMany: vi.fn(), deleteMany: vi.fn() },
  creditCardStatement: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), findUnique: vi.fn(async () => null) },
  creditCardStatementAdjustment: { create: vi.fn() },
  $queryRaw: vi.fn(async () => [{ total: 0 }]),
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = tx as any;

beforeEach(() => vi.clearAllMocks());

describe("cancelarLinhasDaCompra", () => {
  test("parcelas em fatura aberta, não conferidas e antes do fechamento, são removidas, sem estorno", async () => {
    t.creditCardStatementItem.findMany.mockResolvedValue([linha("i1", 1, fatura("s9", 9, "OPEN")), linha("i2", 2, fatura("s10", 10, "OPEN"))]);
    const r = await cancelarLinhasDaCompra(t, "p1", "u1");
    expect(r).toEqual({ removidas: 2, estornos: 0 });
    expect(t.creditCardStatementItem.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["i1", "i2"] } } });
    expect(t.creditCardStatementAdjustment.create).not.toHaveBeenCalled();
  });

  test("parcela em fatura paga fica e vira crédito de estorno na próxima fatura aberta, no mesmo cartão", async () => {
    const paga = fatura("s9", 9, "PAID");
    const aberta = fatura("s10", 10, "OPEN");
    t.creditCardStatementItem.findMany.mockResolvedValue([linha("i1", 1, paga, 100, "f-fisico"), linha("i2", 2, aberta)]);
    t.creditCardStatement.findFirst.mockResolvedValue(aberta);
    const r = await cancelarLinhasDaCompra(t, "p1", "u1");
    expect(r).toEqual({ removidas: 1, estornos: 1 });
    expect(t.creditCardStatement.findFirst.mock.calls[0][0].where).toMatchObject({ competenceYear: 2026, competenceMonth: 10 });
    // a parcela da fatura paga NÃO é apagada
    expect(t.creditCardStatementItem.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["i2"] } } });
    const dados = t.creditCardStatementAdjustment.create.mock.calls[0][0].data;
    expect(dados).toMatchObject({ statementId: "s10", cardFinalId: "f-fisico", kind: "ESTORNO", createdByUserId: "u1", notes: marcaDeEstornoDeCancelamento("p1") });
    expect(Number(dados.amount)).toBe(-100);
    expect(dados.description).toMatch(/Estorno.*Anuidade.*1\/3/);
  });

  test("fatura do mês seguinte ainda não existe: cria essa, sem pular para meses mais distantes", async () => {
    t.creditCardStatementItem.findMany.mockResolvedValue([linha("i1", 1, fatura("s12", 12, "CLOSED"))]);
    t.creditCardStatement.findFirst.mockResolvedValue(null);
    t.creditCardStatement.create.mockResolvedValue(fatura("novo", 1, "OPEN", 2027));
    await cancelarLinhasDaCompra(t, "p1", "u1");
    expect(t.creditCardStatement.create.mock.calls[0][0].data).toMatchObject({ competenceYear: 2027, competenceMonth: 1, status: "OPEN" });
    expect(t.creditCardStatementAdjustment.create.mock.calls[0][0].data.statementId).toBe("novo");
  });

  test("mês seguinte também fechado: avança para o próximo", async () => {
    t.creditCardStatementItem.findMany.mockResolvedValue([linha("i1", 1, fatura("s9", 9, "PAID"))]);
    t.creditCardStatement.findFirst.mockResolvedValueOnce(fatura("s10", 10, "CLOSED")).mockResolvedValueOnce(fatura("s11", 11, "OPEN"));
    await cancelarLinhasDaCompra(t, "p1", "u1");
    expect(t.creditCardStatementAdjustment.create.mock.calls[0][0].data.statementId).toBe("s11");
  });

  test("recalcula o total da fatura que recebeu o estorno", async () => {
    const aberta = fatura("s10", 10, "OPEN");
    t.creditCardStatementItem.findMany.mockResolvedValue([linha("i1", 1, fatura("s9", 9, "PAID"))]);
    t.creditCardStatement.findFirst.mockResolvedValue(aberta);
    await cancelarLinhasDaCompra(t, "p1", "u1");
    expect(t.creditCardStatement.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "s10" } }));
  });
});

describe("jaCobradaNaFatura", () => {
  const hoje = new Date(2026, 11, 17);
  test("fatura conferida, fechada ou paga já foi cobrada", () => {
    for (const status of ["CHECKED", "CLOSED", "PAID"]) expect(jaCobradaNaFatura({ statement: { status } }, hoje)).toBe(true);
  });
  test("linha conferida já foi cobrada, mesmo com a fatura aberta", () => {
    expect(jaCobradaNaFatura({ checked: true, statement: { status: "OPEN" } }, hoje)).toBe(true);
  });
  test("fechamento já passou: o banco já cobrou", () => {
    expect(jaCobradaNaFatura({ statement: { status: "OPEN", closingDate: new Date(2026, 11, 5) } }, hoje)).toBe(true);
  });
  test("fatura aberta com fechamento no futuro ou hoje: ainda não cobrou", () => {
    expect(jaCobradaNaFatura({ statement: { status: "OPEN", closingDate: new Date(2027, 0, 5) } }, hoje)).toBe(false);
    expect(jaCobradaNaFatura({ statement: { status: "OPEN", closingDate: new Date(2026, 11, 17) } }, hoje)).toBe(false);
  });
});

describe("compra cancelada que estava na fatura de dezembro conferida", () => {
  test("a linha de R$ 72 fica em dezembro e o estorno entra em janeiro", async () => {
    const dezembro = { ...fatura("s12", 12, "CHECKED"), closingDate: new Date(2026, 11, 5) };
    const janeiro = fatura("s1", 1, "OPEN", 2027);
    t.creditCardStatementItem.findMany.mockResolvedValue([{ ...linha("i1", 1, dezembro, 72), totalInstallments: null, installment: null, checked: true }]);
    t.creditCardStatement.findFirst.mockResolvedValue(janeiro);
    const r = await cancelarLinhasDaCompra(t, "p1", "u1");
    expect(r).toEqual({ removidas: 0, estornos: 1 });
    expect(t.creditCardStatementItem.deleteMany).not.toHaveBeenCalled();
    const dados = t.creditCardStatementAdjustment.create.mock.calls[0][0].data;
    expect(dados.statementId).toBe("s1");
    expect(Number(dados.amount)).toBe(-72);
  });
});
