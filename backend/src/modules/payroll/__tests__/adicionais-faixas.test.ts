import { describe, expect, test } from "vitest";
import { adicionaisDoMes, diasDoMesDsr, faixasDoMes, pesosPorFaixa, textosDoMes } from "../hora-extra.js";

// Hora extra, noturno e DSR de quem não tem registro pelo mês civil do salário, dividido nas viradas da
// EC 141/2026 (Decreto 13.173, art. 5º; perguntas frequentes do MTE):
//   até 30/11/2026        divisor 220; DSR = (HE + noturno) × descansos ÷ úteis (Lei 605)
//   01/12/2026–15/12/2027  divisor 210; DSR = 1/6 das extras (5×2 no Pateo desde 01/12; dois repousos, valor único)
//   a partir de 16/12/2027 divisor 200; DSR = 1/6

describe("faixas do mês", () => {
  test("mês sem virada: uma faixa só", () => {
    expect(faixasDoMes(2026, 11)).toEqual([{ inicio: "2026-11-01", fim: "2026-11-30", divisor: 220, dsr: "LEI_605" }]);
    expect(faixasDoMes(2027, 1)).toEqual([{ inicio: "2027-01-01", fim: "2027-01-31", divisor: 210, dsr: "UM_SEXTO" }]);
  });
  test("dezembro/2026: uma faixa só (5×2 no Pateo desde 01/12: divisor 210 e DSR de 1/6)", () => {
    expect(faixasDoMes(2026, 12)).toEqual([{ inicio: "2026-12-01", fim: "2026-12-31", divisor: 210, dsr: "UM_SEXTO" }]);
  });
  test("dezembro/2027: só o divisor muda (210 → 200)", () => {
    expect(faixasDoMes(2027, 12).map((f) => [f.inicio, f.divisor, f.dsr])).toEqual([["2027-12-01", 210, "UM_SEXTO"], ["2027-12-16", 200, "UM_SEXTO"]]);
  });
  test("dezembro/2026 tem 26 úteis e 5 descansos (4 domingos + Natal)", () => {
    expect(diasDoMesDsr(2026, 12)).toEqual({ uteis: 26, descansos: 5 });
  });
});

describe("valores do mês", () => {
  test("mês sem virada dá exatamente o cálculo de antes (setembro/2026)", () => {
    // 10h HE e 7h noturno sobre R$ 2.200 = 150 + 16; DSR = 166 × 5 ÷ 25 = 33,20.
    expect(adicionaisDoMes({ salario: 2200, ano: 2026, mes: 9, horaExtraMin: 600, noturnoMin: 420 }))
      .toEqual({ valorHoraExtra: 150, valorAdicionalNoturno: 16, valorDsr: 33.2 });
  });

  test("janeiro/2027: divisor 210 e DSR de 1/6 (exemplo do MTE: R$ 120 de extras → R$ 20)", () => {
    // R$ 2.100 ÷ 210 = R$ 10 a hora; 8h × 10 × 1,5 = 120.
    expect(adicionaisDoMes({ salario: 2100, ano: 2027, mes: 1, horaExtraMin: 480, noturnoMin: 0 }))
      .toEqual({ valorHoraExtra: 120, valorAdicionalNoturno: 0, valorDsr: 20 });
  });

  test("dezembro/2026: divisor 210 e DSR de 1/6 no mês todo", () => {
    // R$ 2.310 ÷ 210 = 11,00 a hora; 10h × 11 × 1,5 = 165; DSR = 165 ÷ 6 = 27,50.
    const r = adicionaisDoMes({ salario: 2310, ano: 2026, mes: 12, horaExtraMin: 600, noturnoMin: 0, pesos: [{ extraMin: 600, noturnoMin: 0 }] });
    expect(r).toEqual({ valorHoraExtra: 165, valorAdicionalNoturno: 0, valorDsr: 27.5 });
  });

  test("dezembro/2027 com o Ponto: o pago (já descontado o banco) segue a proporção do que foi feito em cada faixa", () => {
    // R$ 2.100: 10,00 a hora (÷210) até 15/12 e 10,50 (÷200) depois. Feito: 2h antes e 6h depois; pago 4h → 1h e 3h.
    const r = adicionaisDoMes({ salario: 2100, ano: 2027, mes: 12, horaExtraMin: 240, noturnoMin: 0, pesos: [{ extraMin: 120, noturnoMin: 0 }, { extraMin: 360, noturnoMin: 0 }] });
    expect(r.valorHoraExtra).toBe(62.25); // 1 × 15,00 + 3 × 15,75
    expect(r.valorDsr).toBe(10.38); // 62,25 ÷ 6
  });

  test("dezembro/2027 sem o Ponto (horas digitadas): divide pelos dias do mês (15 e 16 de 31)", () => {
    const r = adicionaisDoMes({ salario: 2100, ano: 2027, mes: 12, horaExtraMin: 600, noturnoMin: 0 });
    // 600 × 15/31 min a 15,00/h + 600 × 16/31 min a 15,75/h
    expect(r.valorHoraExtra).toBe(153.87);
  });

  test("noturno também vai por faixa e entra no DSR", () => {
    const r = adicionaisDoMes({ salario: 2100, ano: 2027, mes: 2, horaExtraMin: 0, noturnoMin: 420 });
    // 7h × 10 × 0,2 × 60/52,5 = 16,00; DSR = 16 ÷ 6
    expect(r).toEqual({ valorHoraExtra: 0, valorAdicionalNoturno: 16, valorDsr: 2.67 });
  });

  test("antes de setembro/2026 não havia DSR; sem salário, nada", () => {
    expect(adicionaisDoMes({ salario: 2200, ano: 2026, mes: 8, horaExtraMin: 600, noturnoMin: 0 }).valorDsr).toBe(0);
    expect(adicionaisDoMes({ salario: null, ano: 2027, mes: 1, horaExtraMin: 600, noturnoMin: 0 })).toEqual({ valorHoraExtra: 0, valorAdicionalNoturno: 0, valorDsr: 0 });
  });
});

describe("o Ponto dividido nas faixas", () => {
  test("dezembro/2027: soma extra e noturno dos dias até 15/12 e a partir de 16/12 (divisor 210 → 200)", () => {
    const dias = [
      { data: "2027-12-10", extraMin: 60, noturnoMin: 30 },
      { data: "2027-12-15", extraMin: 30, noturnoMin: 0 },
      { data: "2027-12-16", extraMin: 120, noturnoMin: 45 },
      { data: "2027-12-31", extraMin: -5, noturnoMin: 0 }, // negativo não conta
    ];
    expect(pesosPorFaixa(2027, 12, dias)).toEqual([{ extraMin: 90, noturnoMin: 30 }, { extraMin: 120, noturnoMin: 45 }]);
  });
  test("mês sem virada: uma faixa com tudo", () => {
    expect(pesosPorFaixa(2027, 1, [{ data: "2027-01-05", extraMin: 60, noturnoMin: 10 }])).toEqual([{ extraMin: 60, noturnoMin: 10 }]);
  });
});

describe("texto da regra que a tela e o PDF mostram", () => {
  test("mês de antes: divisor 220 e DSR pelos domingos e feriados", () => {
    expect(textosDoMes(2026, 11)).toEqual({
      horaExtra: "Hora extra = salário ÷ 220 × 1,5; adicional noturno = 20% sobre a hora noturna de 52,5 min.",
      dsr: "DSR = (hora extra + noturno) × domingos e feriados ÷ dias úteis do mês.",
    });
  });
  test("dezembro/2026: divisor 210 e DSR de 1/6 (5×2 no Pateo desde 01/12)", () => {
    expect(textosDoMes(2026, 12)).toEqual({
      horaExtra: "Hora extra = salário ÷ 210 × 1,5; adicional noturno = 20% sobre a hora noturna de 52,5 min.",
      dsr: "DSR = 1/6 da hora extra + noturno (dois repousos por semana, EC 141/2026).",
    });
  });
  test("dezembro/2027: o divisor muda em 16/12", () => {
    expect(textosDoMes(2027, 12).horaExtra).toContain("÷ 210 até 15/12/2027 e ÷ 200 a partir de 16/12/2027");
  });
  test("janeiro/2027: divisor 210 e DSR de 1/6", () => {
    expect(textosDoMes(2027, 1).horaExtra).toContain("÷ 210 × 1,5");
    expect(textosDoMes(2027, 1).dsr).toBe("DSR = 1/6 da hora extra + noturno (dois repousos por semana, EC 141/2026).");
  });
});
