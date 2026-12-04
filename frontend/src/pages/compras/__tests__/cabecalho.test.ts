import { describe, expect, it } from "vitest";
import { competenciaDoPeriodo, periodoDaCompetencia, resumoDoPeriodo } from "../cabecalho";

const HOJE = new Date(2026, 11, 4);

describe("competenciaDoPeriodo", () => {
  it("reconhece um mês inteiro, inclusive fevereiro", () => {
    expect(competenciaDoPeriodo({ preset: "currentMonth", startDate: "2026-12-01", endDate: "2026-12-31" })).toBe("2026-12");
    expect(competenciaDoPeriodo({ preset: "custom", startDate: "2027-02-01", endDate: "2027-02-28" })).toBe("2027-02");
  });

  it("não é mês quando o período é parcial, o ano ou está incompleto", () => {
    expect(competenciaDoPeriodo({ preset: "custom", startDate: "2026-12-01", endDate: "2026-12-04" })).toBeNull();
    expect(competenciaDoPeriodo({ preset: "currentYear", startDate: "2026-01-01", endDate: "2026-12-31" })).toBeNull();
    expect(competenciaDoPeriodo({ preset: "custom", startDate: "", endDate: "" })).toBeNull();
  });
});

describe("periodoDaCompetencia", () => {
  it("usa os presets de mês atual e anterior para os atalhos seguirem marcados", () => {
    expect(periodoDaCompetencia("2026-12", HOJE)).toEqual({ preset: "currentMonth", startDate: "2026-12-01", endDate: "2026-12-31" });
    expect(periodoDaCompetencia("2026-11", HOJE)).toEqual({ preset: "previousMonth", startDate: "2026-11-01", endDate: "2026-11-30" });
  });

  it("outros meses viram período personalizado com o mês inteiro", () => {
    expect(periodoDaCompetencia("2027-01", HOJE)).toEqual({ preset: "custom", startDate: "2027-01-01", endDate: "2027-01-31" });
  });
});

describe("resumoDoPeriodo", () => {
  it("nomeia ano, atalhos de dias e personalizado", () => {
    expect(resumoDoPeriodo({ preset: "currentYear", startDate: "2026-01-01", endDate: "2026-12-31" })).toEqual({ titulo: "Ano de 2026", apoio: "01/01/2026 a 31/12/2026" });
    expect(resumoDoPeriodo({ preset: "last7", startDate: "2026-11-28", endDate: "2026-12-04" }).titulo).toBe("Últimos 7 dias");
    expect(resumoDoPeriodo({ preset: "custom", startDate: "", endDate: "" })).toEqual({ titulo: "Período personalizado", apoio: "Escolha as duas datas" });
  });
});
