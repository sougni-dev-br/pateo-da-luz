import { describe, expect, test } from "vitest";
import { atalhosDoPeriodo, contarMeses, nomeDoPeriodo, periodoDaUrl, periodoDoAtalho, problemaDoPeriodo, somarMeses } from "./periodo";

describe("periodo", () => {
  test("atalhos contam a partir do mês atual, que entra no período", () => {
    expect(periodoDoAtalho("3m", "2026-02")).toEqual({ de: "2025-12", ate: "2026-02" });
    expect(periodoDoAtalho("12m", "2026-11")).toEqual({ de: "2025-12", ate: "2026-11" });
    expect(periodoDoAtalho("ano", "2026-11")).toEqual({ de: "2026-01", ate: "2026-11" });
    expect(periodoDoAtalho("ano-passado", "2026-11")).toEqual({ de: "2025-01", ate: "2025-12" });
  });

  test("reconhece o atalho de um período, e nenhum quando foi escolhido à mão", () => {
    expect(atalhosDoPeriodo({ de: "2026-06", ate: "2026-11" }, "2026-11")).toEqual(["6m"]);
    expect(atalhosDoPeriodo({ de: "2026-05", ate: "2026-10" }, "2026-11")).toEqual([]);
  });

  test("em dezembro, este ano e os últimos 12 meses são o mesmo período: os dois ficam marcados", () => {
    expect(atalhosDoPeriodo({ de: "2026-01", ate: "2026-12" }, "2026-12")).toEqual(["12m", "ano"]);
  });

  test("diz o que há de errado no período", () => {
    expect(problemaDoPeriodo({ de: "2026-09", ate: "2026-07" }, "2026-11")).toMatch(/depois do final/);
    expect(problemaDoPeriodo({ de: "2026-10", ate: "2026-12" }, "2026-11")).toMatch(/mês atual/);
    expect(problemaDoPeriodo({ de: "2024-01", ate: "2026-11" }, "2026-11")).toMatch(/24 meses/);
    expect(problemaDoPeriodo({ de: "2024-12", ate: "2026-11" }, "2026-11")).toBeNull();
  });

  test("lê o período do endereço só quando os dois meses estão bem escritos", () => {
    expect(periodoDaUrl(new URLSearchParams("de=2026-07&ate=2026-09"))).toEqual({ de: "2026-07", ate: "2026-09" });
    expect(periodoDaUrl(new URLSearchParams("de=2026-7&ate=2026-09"))).toBeNull();
    expect(periodoDaUrl(new URLSearchParams("mes=2026-09"))).toBeNull();
  });

  test("conta e soma meses atravessando o ano", () => {
    expect(somarMeses("2026-01", -2)).toBe("2025-11");
    expect(contarMeses({ de: "2025-11", ate: "2026-02" })).toBe(4);
  });

  test("dá nome ao período", () => {
    expect(nomeDoPeriodo({ de: "2026-07", ate: "2026-09" })).toBe("jul/2026 a set/2026 · 3 meses");
    expect(nomeDoPeriodo({ de: "2025-01", ate: "2025-12" })).toBe("Ano de 2025");
    expect(nomeDoPeriodo({ de: "2026-07", ate: "2026-07" })).toBe("julho de 2026");
  });
});
