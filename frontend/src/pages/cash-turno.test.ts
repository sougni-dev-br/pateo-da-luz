import { describe, expect, test } from "vitest";
import { totalDoTurno, turnoDoLancamento, turnoVazio } from "./cash-turno";

describe("turnoDoLancamento — crédito e débito por turno", () => {
  test("dia com a separação: traz crédito e débito e marca o turno como separado", () => {
    const turno = turnoDoLancamento(
      { shift1Cash: "10", shift1Pix: "20", shift1Card: "150", shift1Credit: "100", shift1Debit: "50", shift1Ticket: "0", shift1Service: "15", shift1Tcs: "0" },
      1
    );

    expect(turno.cartaoSeparado).toBe(true);
    expect(turno.credit).toBe("100");
    expect(turno.debit).toBe("50");
    expect(turno.card).toBe("150");
  });

  test("dia anterior à separação (crédito e débito vazios): mostra o Cartão junto, sem inventar divisão", () => {
    const turno = turnoDoLancamento({ shift2Card: "300", shift2Credit: null, shift2Debit: null }, 2);

    expect(turno.cartaoSeparado).toBe(false);
    expect(turno.card).toBe("300");
    expect(turno.credit).toBe("");
    expect(turno.debit).toBe("");
  });

  test("lê o turno pedido, não o outro", () => {
    const entry = { shift1Credit: "1", shift1Debit: "2", shift2Credit: "30", shift2Debit: "40" };

    expect(turnoDoLancamento(entry, 2).credit).toBe("30");
    expect(turnoDoLancamento(entry, 2).debit).toBe("40");
  });

  test("zero é dado (não houve cartão), não ausência", () => {
    const turno = turnoDoLancamento({ shift1Card: "0", shift1Credit: "0", shift1Debit: "0" }, 1);

    expect(turno.cartaoSeparado).toBe(true);
  });
});

describe("totalDoTurno", () => {
  test("com a separação soma crédito + débito (não o Cartão)", () => {
    const turno = { ...turnoVazio(), cash: "10", pix: "5", credit: "100", debit: "50", card: "999", service: "15" };

    expect(totalDoTurno(turno)).toBe(180);
  });

  test("sem a separação soma o Cartão", () => {
    const turno = { ...turnoVazio(), cartaoSeparado: false, cash: "10", card: "150" };

    expect(totalDoTurno(turno)).toBe(160);
  });

  test("formulário novo já nasce separado", () => {
    expect(turnoVazio().cartaoSeparado).toBe(true);
  });
});
