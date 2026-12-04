import { describe, expect, test } from "vitest";
import type { HistoricoMetaCmv } from "../../api/client";
import { escalaDoHistorico } from "./HistoricoGrafico";

const mes = (realizado: number | null, alvo: number | null) => ({ realizadoPercentual: realizado, alvoPercentual: alvo }) as HistoricoMetaCmv;

describe("escalaDoHistorico", () => {
  test("CMV de 40 a 50%: passo de 20, topo em 60", () => {
    expect(escalaDoHistorico([mes(48, 45), mes(41, 40)])).toEqual({ topo: 60, marcas: [0, 20, 40, 60] });
  });

  test("mês com faturamento quase zero não enche o eixo de marcas", () => {
    const { marcas } = escalaDoHistorico([mes(612, 45), mes(40, 40)]);
    expect(marcas.length).toBeLessThanOrEqual(6);
    expect(marcas[marcas.length - 1]).toBeGreaterThanOrEqual(612);
  });
});
