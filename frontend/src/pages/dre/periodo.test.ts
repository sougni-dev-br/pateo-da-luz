import { describe, expect, it } from "vitest";
import { andarPeriodo, consultaDoPeriodo, rotuloDoPeriodo, rotulosDeComparacao, variacaoPercentual, type PeriodoDre } from "./periodo";

const base: PeriodoDre = { mode: "quarter", year: 2026, month: 1, quarter: 1, semester: 1, from: "2026-01-01", to: "2026-01-31" };

describe("período do DRE", () => {
  it("monta a consulta de cada modo", () => {
    expect(consultaDoPeriodo({ ...base, mode: "quarter", quarter: 3 })).toEqual({ year: 2026, period: "q3" });
    expect(consultaDoPeriodo({ ...base, mode: "semester", semester: 2 })).toEqual({ year: 2026, period: "s2" });
    expect(consultaDoPeriodo({ ...base, mode: "year" })).toEqual({ year: 2026, period: "y" });
    expect(consultaDoPeriodo({ ...base, mode: "month", month: 8 })).toEqual({ year: 2026, month: 8 });
  });

  it("anda virando o ano", () => {
    expect(andarPeriodo(base, -1)).toMatchObject({ year: 2025, quarter: 4 });
    expect(andarPeriodo({ ...base, mode: "month", month: 12 }, 1)).toMatchObject({ year: 2027, month: 1 });
    expect(andarPeriodo({ ...base, mode: "semester", semester: 2 }, 1)).toMatchObject({ year: 2027, semester: 1 });
  });

  it("no ano não há coluna de período anterior separada", () => {
    expect(rotulosDeComparacao({ ...base, mode: "year" })).toEqual({ anterior: null, anoAnterior: "2025" });
    expect(rotuloDoPeriodo(base)).toBe("1º trimestre / 2026");
  });

  it("não inventa variação sem base", () => {
    expect(variacaoPercentual(120, 100)).toBeCloseTo(20);
    expect(variacaoPercentual(80, -100)).toBeCloseTo(180);
    expect(variacaoPercentual(10, 0)).toBeNull();
    expect(variacaoPercentual(10, null)).toBeNull();
  });
});
