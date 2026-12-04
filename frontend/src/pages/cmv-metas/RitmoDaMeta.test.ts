import { describe, expect, test } from "vitest";
import { compacto, escalaDoRitmo, nomeCurto } from "./RitmoDaMeta";

describe("escalaDoRitmo", () => {
  test("R$ 120 mil: topo em 150 mil, de 50 em 50 (antes ia a 200 mil)", () => {
    expect(escalaDoRitmo(120_000)).toEqual({ topo: 150_000, passo: 50_000 });
  });

  test("nunca passa de 4 intervalos e sempre cobre o maior valor", () => {
    for (const v of [1, 9, 37, 999, 12_345, 101_296, 250_001, 3_400_000]) {
      const { topo, passo } = escalaDoRitmo(v);
      expect(topo).toBeGreaterThanOrEqual(v);
      expect(topo / passo).toBeLessThanOrEqual(4);
    }
  });
});

describe("rótulos do eixo", () => {
  test("cada marca tem um rótulo diferente, mesmo com valores pequenos", () => {
    for (const v of [1, 9, 120_000, 1_100_000]) {
      const { topo, passo } = escalaDoRitmo(v);
      const rotulos = Array.from({ length: Math.round(topo / passo) + 1 }, (_, i) => compacto(i * passo));
      expect(new Set(rotulos).size).toBe(rotulos.length);
    }
    expect(compacto(2_500)).toBe("R$ 2,5 mil");
    expect(compacto(150_000)).toBe("R$ 150 mil");
  });
});

describe("nomeCurto", () => {
  test("mês e ano curtos, com inicial maiúscula", () => {
    expect(nomeCurto("2026-11")).toBe("Nov/26");
    expect(nomeCurto("2027-03")).toBe("Mar/27");
  });
});
