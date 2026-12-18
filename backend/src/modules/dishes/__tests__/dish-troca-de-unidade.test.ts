import { describe, expect, test, vi } from "vitest";
import { converterUsoDaFicha, planejarTrocaDeUnidade, reescreverUsosDaFicha, unidadeDeRendimento, type TrocaDeUnidade } from "../dish-troca-de-unidade.js";

const trocaUnParaKg: TrocaDeUnidade = { unidadeAntiga: "UN", unidadeNova: "KG", fator: 9.1 / 12 };

describe("planejarTrocaDeUnidade", () => {
  test("UN → KG usa a razão dos rendimentos como fator", () => {
    expect(planejarTrocaDeUnidade({ unidadeAntiga: "UN", quantidadeAntiga: 12, unidadeNova: "kg", quantidadeNova: 9.1 })).toMatchObject({ unidadeNova: "KG", fator: 9.1 / 12 });
  });
  test("KG → G confere com a física (5 KG = 5000 G) e recusa quando não bate", () => {
    expect(planejarTrocaDeUnidade({ unidadeAntiga: "KG", quantidadeAntiga: 5, unidadeNova: "G", quantidadeNova: 5000 })).toMatchObject({ fator: 1000 });
    expect(planejarTrocaDeUnidade({ unidadeAntiga: "KG", quantidadeAntiga: 5, unidadeNova: "G", quantidadeNova: 5 })).toHaveProperty("erro");
  });
  test("rendimento zero ou ausente é recusado", () => {
    expect(planejarTrocaDeUnidade({ unidadeAntiga: "UN", quantidadeAntiga: 12, unidadeNova: "KG", quantidadeNova: 0 })).toHaveProperty("erro");
    expect(planejarTrocaDeUnidade({ unidadeAntiga: "UN", quantidadeAntiga: Number.NaN, unidadeNova: "KG", quantidadeNova: 9 })).toHaveProperty("erro");
  });
});

describe("converterUsoDaFicha", () => {
  test("uso na unidade antiga é convertido; custo preservado (1 UN de 12 = 9,1/12 KG)", () => {
    expect(converterUsoDaFicha({ quantity: 1, unit: "UN" }, trocaUnParaKg)).toEqual({ quantity: 9.1 / 12, unit: "KG" });
  });
  test("uso que já está na unidade nova, ou em g/kg (física), não muda", () => {
    expect(converterUsoDaFicha({ quantity: 2, unit: "KG" }, trocaUnParaKg)).toBeNull();
    expect(converterUsoDaFicha({ quantity: 200, unit: "G" }, trocaUnParaKg)).toBeNull();
  });
  test("ficha que rendia em KG e passa a G: uso em KG vira G, uso em G fica", () => {
    const kgParaG: TrocaDeUnidade = { unidadeAntiga: "KG", unidadeNova: "G", fator: 1000 };
    expect(converterUsoDaFicha({ quantity: 0.5, unit: "KG" }, kgParaG)).toBeNull();
    expect(converterUsoDaFicha({ quantity: 200, unit: "G" }, kgParaG)).toBeNull();
  });
  test("ficha que rendia em G e passa a UN: uso em KG passa pela unidade antiga", () => {
    const gParaUn: TrocaDeUnidade = { unidadeAntiga: "G", unidadeNova: "UN", fator: 1 / 160 };
    expect(converterUsoDaFicha({ quantity: 0.32, unit: "KG" }, gParaUn)?.quantity).toBeCloseTo(2, 6);
    expect(converterUsoDaFicha({ quantity: 160, unit: "G" }, gParaUn)).toEqual({ quantity: 1, unit: "UN" });
  });
});

describe("reescreverUsosDaFicha", () => {
  const cliente = (usos: Array<{ id: string; quantity: number; unit: string }>) => ({
    dishItem: { findMany: vi.fn().mockResolvedValue(usos), update: vi.fn() }
  });

  test("grava com 4 casas e só os itens que mudam", async () => {
    const c = cliente([{ id: "a", quantity: 1, unit: "UN" }, { id: "b", quantity: 100, unit: "G" }]);
    const r = await reescreverUsosDaFicha(c as never, "massa", trocaUnParaKg);
    expect(r).toEqual({ problema: null, mudados: 1 });
    expect(c.dishItem.update).toHaveBeenCalledWith({ where: { id: "a" }, data: { quantity: 0.7583, unit: "KG" } });
  });

  test("quantidade que some no arredondamento recusa em vez de gravar zero", async () => {
    const c = cliente([{ id: "a", quantity: 0.00001, unit: "UN" }]);
    const r = await reescreverUsosDaFicha(c as never, "massa", trocaUnParaKg);
    expect(r.problema).toMatch(/pequena demais/);
    expect(c.dishItem.update).not.toHaveBeenCalled();
  });
});

describe("unidadeDeRendimento", () => {
  test("uma grafia só para porção; demais unidades normalizadas; vazio fica vazio", () => {
    expect(["porcao", "PORÇAO", "Porc", "porção"].map(unidadeDeRendimento)).toEqual(["PORÇÃO", "PORÇÃO", "PORÇÃO", "PORÇÃO"]);
    expect(unidadeDeRendimento("quilo")).toBe("KG");
    expect(unidadeDeRendimento("")).toBe("");
  });
});
