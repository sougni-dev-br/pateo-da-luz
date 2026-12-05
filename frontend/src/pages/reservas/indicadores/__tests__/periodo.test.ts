import { describe, expect, test } from "vitest";

import { atalhosDePeriodo, lerPeriodo, nomeDoMes, problemaDoPeriodo } from "../periodo";

describe("período dos indicadores", () => {
  test("sem datas no endereço, vale o mês corrente inteiro", () => {
    expect(lerPeriodo(new URLSearchParams(), "2026-02-10")).toEqual({ de: "2026-02-01", ate: "2026-02-28" });
  });

  test("datas válidas do endereço são respeitadas; inválidas caem no mês corrente", () => {
    expect(lerPeriodo(new URLSearchParams("de=2026-01-05&ate=2026-03-20"), "2026-12-05")).toEqual({ de: "2026-01-05", ate: "2026-03-20" });
    expect(lerPeriodo(new URLSearchParams("de=ontem&ate=9999-12-31"), "2026-12-05")).toEqual({ de: "2026-12-01", ate: "2026-12-31" });
  });

  test("atalhos", () => {
    expect(atalhosDePeriodo("2026-01-15")).toEqual([
      { rotulo: "Mês atual", de: "2026-01-01", ate: "2026-01-31" },
      { rotulo: "Mês anterior", de: "2025-12-01", ate: "2025-12-31" },
      { rotulo: "Este ano", de: "2026-01-01", ate: "2026-12-31" },
      { rotulo: "Últimos 12 meses", de: "2025-02-01", ate: "2026-01-31" },
    ]);
  });

  test("recusa o que o servidor recusaria", () => {
    expect(problemaDoPeriodo({ de: "2026-02-01", ate: "2026-01-31" })).toBe("O início do período vem antes do fim.");
    expect(problemaDoPeriodo({ de: "2024-01-01", ate: "2026-01-01" })).toBe("O período máximo é de dois anos.");
    expect(problemaDoPeriodo({ de: "2024-01-01", ate: "2025-12-31" })).toBeNull();
  });

  test("nome do mês", () => {
    expect(nomeDoMes("2026-03")).toBe("Março de 2026");
  });
});
