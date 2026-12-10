import { describe, expect, test } from "vitest";
import { diferencaDaGorjeta } from "../decimo-terceiro-gorjeta-combinado.js";
import { calculoDoTexto, lerTextoExtrato, parcelaDoExtrato } from "../rh-extract.service.js";
import { vencimentoParcela2 } from "../decimo-terceiro-sr.js";

// 2ª parcela do 13º ("Cálculo: 13o Integral"). Dados FICTÍCIOS (repo público).
const texto = [
  "Página: 1/1", "Emissão: 09/12/2026", "EXTRATO MENSAL", "12/2026", "Cálculo: 13o Integral", "00.000.000/0001-00", "EMPRESA EXEMPLO COMERCIO LTDA",
  "20 ANA CLARA EXEMPLO\tEmpr.: 01/03/2020\tAdm:\t000.000.001-91\tTrabalhando CPF:\tSituação:",
  "12 13 SALARIO INTEGRAL 50 1.000,00 D\tP\t2.000,00\t12,00 ADIANTAMENTO 13 SALARIO 1.000,00",
  "801 MEDIA VALOR 13o 8918 200,00 D\tP\t500,00\t12,00 ADIANTAMENTO 13º MEDIA VALOR 200,00",
  "ND: 0 Proventos: 2.500,00 Líquido:\tDescontos: 1.200,00 Informativa: 1 Informativa Dedutora: 0 1.300,00",
  "NF: 0 Base INSS: 0,00",
].join("\n");

describe("extrato do 13º integral (2ª parcela)", () => {
  test("é reconhecido como 2ª parcela e traz o líquido de cada pessoa", () => {
    const r = lerTextoExtrato(texto);
    expect(r.calculo).toBe("DECIMO_TERCEIRO_2");
    expect(parcelaDoExtrato(r.calculo)).toBe(2);
    expect(r.competenceMonth).toBe(12);
    expect(r.funcionarios.map((f) => [f.cpfNorm, f.liquido, f.adiantamento])).toEqual([["00000000191", 1300, null]]);
  });

  test("outro cálculo de 13º continua recusado", () => {
    expect(() => calculoDoTexto("Cálculo: 13o Complementar")).toThrow(/ainda não é lido/);
  });
});

describe("vencimento da 2ª parcela", () => {
  test("20/12 no domingo ou no sábado antecipa para a sexta; em dia útil fica no dia 20", () => {
    expect(vencimentoParcela2(2026)).toBe("2026-12-18"); // domingo
    expect(vencimentoParcela2(2025)).toBe("2025-12-19"); // sábado
    expect(vencimentoParcela2(2027)).toBe("2027-12-20"); // segunda
  });
});

describe("gorjeta com a média declarada da 2ª parcela", () => {
  const apurados = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  const integral = new Map([...apurados].map((m) => [m, 1200] as const));
  const base = { ano: 2026, inicio: new Date("2025-03-01T00:00:00Z"), integralPorMes: integral, declaradaMensal: 1000, mesesApurados: apurados };

  test("a 1ª usa a média do extrato da 1ª; o total usa a do extrato integral", () => {
    const r = diferencaDaGorjeta({ ...base, declaradaFinal: 1100 })!;
    expect(r.parcela1).toBe(100); // (1.200 − 1.000) ÷ 2
    expect(r.total).toBe(100); // (1.200 − 1.100) × 12 ÷ 12
  });

  test("sem o extrato integral, o total usa a mesma média da 1ª", () => {
    expect(diferencaDaGorjeta(base)!.total).toBe(200);
  });
});
