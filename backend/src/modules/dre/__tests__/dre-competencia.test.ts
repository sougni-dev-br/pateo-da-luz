import { describe, expect, it } from "vitest";
import {
  competenciaDoPeriodo, datasDaCompetencia, deslocarCompetencia, ehPeriodoFiltro, mesesDaCompetencia, totalDeMeses,
} from "../dre-competencia.js";

describe("competência por período", () => {
  it("trimestre, semestre e ano cobrem os meses certos", () => {
    expect(mesesDaCompetencia(competenciaDoPeriodo(2026, "q3")).map((m) => m.month)).toEqual([7, 8, 9]);
    expect(totalDeMeses(competenciaDoPeriodo(2026, "s2"))).toBe(6);
    expect(totalDeMeses(competenciaDoPeriodo(2026, "y"))).toBe(12);
    expect(totalDeMeses({ year: 2026, month: 8 })).toBe(1);
  });

  it("o trimestre anterior atravessa a virada do ano", () => {
    expect(deslocarCompetencia(competenciaDoPeriodo(2026, "q1"), -3)).toEqual({ year: 2025, month: 10, fim: { year: 2025, month: 12 } });
    expect(deslocarCompetencia({ year: 2026, month: 1 }, -1)).toEqual({ year: 2025, month: 12 });
  });

  it("datas vão do dia 1 ao último dia do último mês", () => {
    const { from, to } = datasDaCompetencia(competenciaDoPeriodo(2028, "q1"));
    expect([from.getMonth(), from.getDate()]).toEqual([0, 1]);
    expect([to.getMonth(), to.getDate()]).toEqual([2, 31]);
    expect(datasDaCompetencia({ year: 2028, month: 2 }).to.getDate()).toBe(29);
  });

  it("recusa período desconhecido", () => {
    expect(ehPeriodoFiltro("q5")).toBe(false);
    expect(ehPeriodoFiltro("toString")).toBe(false);
    expect(ehPeriodoFiltro("y")).toBe(true);
  });
});
