import { describe, expect, test, vi } from "vitest";

vi.mock("../../../config/database.js", () => ({ prisma: {} }));
import { getCardStatementPeriod, getCardStatementPeriodForInstallment } from "../cards.service.js";

// Cartão fecha dia 5 e vence dia 18. No próprio dia do fechamento o banco joga a compra para a fatura seguinte.
const cartao = { id: "c1", name: "Cartão", bankName: "B", last4Digits: "1111", closingDay: 5, dueDay: 18 };
const compet = (d: Date) => { const p = getCardStatementPeriod(cartao, d); return `${p.competenceMonth}/${p.competenceYear}`; };

describe("fatura de uma compra perto do dia de fechamento", () => {
  test("dia anterior ao fechamento fica na fatura do mês", () => expect(compet(new Date(2026, 10, 4))).toBe("11/2026"));
  test("no próprio dia de fechamento vai para a fatura seguinte (05/11 → dezembro)", () => expect(compet(new Date(2026, 10, 5))).toBe("12/2026"));
  test("depois do fechamento também vai para a seguinte", () => expect(compet(new Date(2026, 10, 6))).toBe("12/2026"));
  test("virada de ano: 05/12 vai para janeiro", () => expect(compet(new Date(2026, 11, 5))).toBe("1/2027"));
  test("as parcelas seguem a partir da fatura de dezembro, vencendo dia 18", () => {
    const p1 = getCardStatementPeriodForInstallment(cartao, new Date(2026, 10, 5), 0);
    const p3 = getCardStatementPeriodForInstallment(cartao, new Date(2026, 10, 5), 2);
    expect([p1.competenceMonth, p1.dueDate.getDate()]).toEqual([12, 18]);
    expect([p3.competenceMonth, p3.competenceYear]).toEqual([2, 2027]);
  });
  test("compra de 27/10 (depois do fechamento de outubro) continua indo para novembro", () => expect(compet(new Date(2026, 9, 27))).toBe("11/2026"));
});
