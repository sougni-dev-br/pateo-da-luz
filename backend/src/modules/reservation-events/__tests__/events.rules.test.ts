import { describe, expect, test } from "vitest";

import { atrasada, erroDeEtapa, PROXIMOS_DO_EVENTO, resumoDasParcelas, totaisDoEvento } from "../events.rules.js";
import { d, extra, festa, evento, parcela } from "./apoio.js";

describe("etapas comerciais", () => {
  test("avança, pode pular para a frente e nunca volta", () => {
    expect(PROXIMOS_DO_EVENTO.ORCAMENTO).toEqual(["ORCAMENTO_ENVIADO", "APROVADO", "CONTRATO_ASSINADO", "REALIZADO", "PERDIDO"]);
    expect(PROXIMOS_DO_EVENTO.CONTRATO_ASSINADO).toEqual(["REALIZADO", "PERDIDO"]);
    expect(PROXIMOS_DO_EVENTO.REALIZADO).toEqual([]);
    expect(PROXIMOS_DO_EVENTO.PERDIDO).toEqual([]);
    expect(erroDeEtapa("APROVADO", "ORCAMENTO_ENVIADO", "CONFIRMADA")).toMatch(/não pode passar/);
  });

  test.each(["PRE_RESERVA", "CONFIRMADA", "NO_SHOW", "CANCELADA"] as const)("realizado não vale com a reserva em %s", (status) => {
    expect(erroDeEtapa("APROVADO", "REALIZADO", status)).toMatch(/check-in/);
  });

  test.each(["CHEGOU", "CONCLUIDA"] as const)("realizado vale com a reserva em %s", (status) => {
    expect(erroDeEtapa("APROVADO", "REALIZADO", status)).toBeNull();
  });

  test.each(["CHEGOU", "CONCLUIDA"] as const)("quem já chegou (%s) não vira perdido", (status) => {
    expect(erroDeEtapa("APROVADO", "PERDIDO", status)).toMatch(/chegou/i);
  });

  test("reserva cancelada ou sem comparecimento só pode ser dada como perdida", () => {
    expect(erroDeEtapa("ORCAMENTO", "APROVADO", "CANCELADA")).toMatch(/reserva/i);
    expect(erroDeEtapa("ORCAMENTO", "APROVADO", "NO_SHOW")).toMatch(/reserva/i);
    expect(erroDeEtapa("ORCAMENTO", "PERDIDO", "NO_SHOW")).toBeNull();
  });
});

describe("total do evento", () => {
  const base = { ...evento, items: [extra], reservation: festa };

  test("cobra o mínimo garantido quando há menos pessoas", () => {
    // 22 pagantes (20 adultos + 2 crianças), mínimo 30: 30×100 + 2×150 − 50
    expect(totaisDoEvento(base)).toEqual({ billableGuests: 30, packageAmount: 3000, extrasAmount: 300, discountAmount: 50, total: 3250 });
  });

  test("o número final manda sobre o previsto", () => {
    expect(totaisDoEvento({ ...base, finalGuests: 45 })).toMatchObject({ billableGuests: 45, total: 4750 });
  });

  test("sem mínimo e sem final, vale adultos mais crianças pagantes", () => {
    expect(totaisDoEvento({ ...base, minGuests: null })).toMatchObject({ billableGuests: 22, total: 2450 });
  });

  test("sem preço e sem extras não há total", () => {
    expect(totaisDoEvento({ ...base, pricePerPerson: null, items: [], discountAmount: d(0) }).total).toBeNull();
  });

  test("só extras já forma um total, e desconto nunca o deixa negativo", () => {
    expect(totaisDoEvento({ ...base, pricePerPerson: null }).total).toBe(250);
    expect(totaisDoEvento({ ...base, pricePerPerson: null, discountAmount: d(9999) }).total).toBe(0);
  });

  test("extra com quantidade quebrada arredonda por linha", () => {
    const quebrado = { ...extra, quantity: d("0.333"), unitPrice: d("10.00") };
    expect(totaisDoEvento({ ...base, items: [quebrado, quebrado] }).extrasAmount).toBe(6.66);
  });
});

describe("parcelas", () => {
  test("atrasada é a pendente vencida antes de hoje", () => {
    expect(atrasada(parcela, "2026-10-10")).toBe(true);
    expect(atrasada(parcela, "2026-10-05")).toBe(false);
    expect(atrasada({ ...parcela, status: "PAGO" }, "2026-10-10")).toBe(false);
    expect(atrasada({ ...parcela, status: "CANCELADO" }, "2026-10-10")).toBe(false);
  });

  test("resume o combinado, o pago e o que falta; cancelada não conta", () => {
    const lista = [
      { ...parcela, status: "PAGO", amount: d("1000.10") },
      { ...parcela, amount: d("500.20") },
      { ...parcela, status: "CANCELADO", amount: d("9999") },
    ];
    expect(resumoDasParcelas(3250, lista)).toEqual({ total: 3250, scheduled: 1500.3, paid: 1000.1, balance: 2249.9, unscheduled: 1749.7 });
    expect(resumoDasParcelas(null, lista)).toEqual({ total: null, scheduled: 1500.3, paid: 1000.1, balance: null, unscheduled: null });
  });
});
