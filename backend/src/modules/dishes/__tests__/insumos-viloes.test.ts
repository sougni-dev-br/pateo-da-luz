import { describe, expect, test } from "vitest";
import { montarViloes, type FichaDoSalao } from "../insumos-viloes.js";
import type { LinhaDoRadar } from "../insumos-radar.js";

const radar = (productId: string, over: Partial<LinhaDoRadar> = {}): LinhaDoRadar => ({
  productId, name: productId.toUpperCase(), category: "CARNES E AVES", unit: "KG", precoRecente: 60, precoBase: 50, variacao: 0.2,
  situacao: "SUBIU", gastoRecente: 1000, impacto: 100, comprasBase: 3, comprasRecentes: 2, ultimaCompra: "2026-11-20", ...over,
});

const ficha = (over: Partial<FichaDoSalao> & { dishId: string }): FichaDoSalao => ({
  name: `Prato ${over.dishId}`, precoVenda: 50, custoCompleto: true, porcoesNoMes: 100,
  itens: [{ productId: "carne", name: "CARNE", custoPorPorcao: 12 }, { productId: "arroz", name: "ARROZ", custoPorPorcao: 3 }],
  ...over,
});

const itens = (...pares: Array<[string, number]>) => pares.map(([id, c]) => ({ productId: id, name: id.toUpperCase(), custoPorPorcao: c }));

describe("montarViloes — insumos", () => {
  test("gasto no mês = custo do insumo por porção × porções vendidas, somado nas fichas", () => {
    const r = montarViloes([ficha({ dishId: "a", porcoesNoMes: 100 }), ficha({ dishId: "b", porcoesNoMes: 50 })], []);
    const carne = r.insumos.find((i) => i.productId === "carne")!;
    expect(carne.gastoNoMes).toBeCloseTo(12 * 150);
    expect(carne.fichas).toBe(2);
  });

  test("efeito da alta no mês: quanto a mais as fichas custaram por causa do preço (gasto × (1 − base/recente))", () => {
    const r = montarViloes([ficha({ dishId: "a" })], [radar("carne", { precoRecente: 60, precoBase: 50 })]);
    const carne = r.insumos.find((i) => i.productId === "carne")!;
    // gasto 1200; a preço antigo seria 1200 × 50/60 = 1000 → a alta custou 200
    expect(carne.efeitoNoMes).toBeCloseTo(200);
    expect(carne.situacao).toBe("SUBIU");
  });

  test("insumo sem histórico de preço fica com efeito null (não zero) e conta na cobertura", () => {
    const r = montarViloes([ficha({ dishId: "a" })], [radar("carne")]);
    expect(r.insumos.find((i) => i.productId === "arroz")!.efeitoNoMes).toBeNull();
    expect(r.cobertura.insumosSemHistorico).toBe(1);
  });

  test("queda de preço dá efeito negativo (economia)", () => {
    const r = montarViloes([ficha({ dishId: "a" })], [radar("carne", { precoRecente: 40, precoBase: 50, situacao: "CAIU", variacao: -0.2 })]);
    expect(r.insumos.find((i) => i.productId === "carne")!.efeitoNoMes).toBeCloseTo(1200 - 1200 * (50 / 40));
  });

  test("maior peso: em qual prato o insumo pesa mais no custo", () => {
    const r = montarViloes([
      ficha({ dishId: "a", itens: itens(["carne", 12], ["arroz", 12]) }),
      ficha({ dishId: "b", itens: itens(["carne", 18], ["arroz", 2]) }),
    ], []);
    const peso = r.insumos.find((i) => i.productId === "carne")!.maiorPeso;
    expect(peso.dishId).toBe("b");
    expect(peso.pct).toBeCloseTo(0.9);
  });

  test("classes por posição: vilão = subiu e está entre os de maior gasto; herói = caiu com gasto acima da mediana", () => {
    const fichas = [ficha({ dishId: "a", porcoesNoMes: 10, itens: itens(["caro", 20], ["medio", 10], ["barato", 1], ["queda", 15], ["pouco", 0.5]) })];
    const r = montarViloes(fichas, [
      radar("caro"), // subiu e é o de maior gasto → vilão
      radar("barato"), // subiu mas pesa pouco → neutro
      radar("queda", { situacao: "CAIU", precoRecente: 40, precoBase: 50, variacao: -0.2 }), // caiu e pesa muito → herói
      radar("medio", { situacao: "ESTAVEL", precoRecente: 50, precoBase: 50, variacao: 0 }), // caro e estável
    ]);
    const classe = (id: string) => r.insumos.find((i) => i.productId === id)!.classe;
    expect(classe("caro")).toBe("VILAO");
    expect(classe("barato")).toBe("NEUTRO");
    expect(classe("queda")).toBe("HEROI");
    expect(classe("medio")).toBe("CARO_ESTAVEL");
  });

  test("insumo dentro de ficha de produção (productId null) não entra no ranking, mas conta no custo do prato", () => {
    const r = montarViloes([ficha({ dishId: "a", itens: [{ productId: null, name: "Massa", custoPorPorcao: 5 }, ...itens(["carne", 10])] })], []);
    expect(r.insumos.map((i) => i.productId)).toEqual(["carne"]);
    expect(r.pratos[0]!.custoPorPorcao).toBeCloseTo(15);
  });

  test("ordena pelo efeito da alta no mês (maior primeiro); sem histórico no fim, pelo gasto", () => {
    const r = montarViloes([ficha({ dishId: "a" })], [radar("arroz", { precoRecente: 4, precoBase: 3 })]);
    expect(r.insumos.map((i) => i.productId)).toEqual(["arroz", "carne"]);
  });
});

describe("montarViloes — pratos", () => {
  test("CMV e margem do mês pelo preço da ficha e pelas porções vendidas", () => {
    const p = montarViloes([ficha({ dishId: "a", precoVenda: 50, porcoesNoMes: 100 })], []).pratos[0]!;
    expect(p.cmvPct).toBeCloseTo(30); // 15 / 50
    expect(p.receitaNoMes).toBeCloseTo(5000);
    expect(p.custoNoMes).toBeCloseTo(1500);
    expect(p.margemNoMes).toBeCloseTo(3500);
  });

  test("o CMV médio do salão é o ponderado pelo volume, e 'acima da média' pesa pelo volume vendido", () => {
    const r = montarViloes([
      ficha({ dishId: "bom", precoVenda: 50, porcoesNoMes: 100, itens: itens(["x", 10]) }), // 20%
      ficha({ dishId: "ruim", precoVenda: 50, porcoesNoMes: 100, itens: itens(["y", 30]) }), // 60%
    ], []);
    expect(r.cmvMedioPct).toBeCloseTo(40);
    const ruim = r.pratos.find((p) => p.dishId === "ruim")!;
    const bom = r.pratos.find((p) => p.dishId === "bom")!;
    expect(ruim.acimaDaMediaNoMes).toBeCloseTo((30 - 0.4 * 50) * 100); // 1000
    expect(bom.acimaDaMediaNoMes).toBeCloseTo((10 - 0.4 * 50) * 100); // -1000
    expect(r.pratos[0]!.dishId).toBe("ruim"); // maior desvio primeiro
  });

  test("CMV antes: reconstrói o custo da ficha a preço antigo e aponta o insumo que mais encareceu o prato", () => {
    const p = montarViloes([ficha({ dishId: "a", precoVenda: 50 })], [radar("carne", { precoRecente: 60, precoBase: 50 })]).pratos[0]!;
    // carne 12 → 10 a preço antigo; arroz sem histórico fica 3 → custo antes 13
    expect(p.cmvAntesPct).toBeCloseTo((13 / 50) * 100);
    expect(p.deltaCmvPontos).toBeCloseTo(((15 - 13) / 50) * 100);
    expect(p.efeitoDaAltaNoMes).toBeCloseTo(2 * 100);
    expect(p.principalCausa).toMatchObject({ productId: "carne", name: "CARNE" });
    expect(p.principalCausa!.porPorcao).toBeCloseTo(2);
  });

  test("sem histórico de preço, não há causa nem variação (null, não zero)", () => {
    const p = montarViloes([ficha({ dishId: "a" })], []).pratos[0]!;
    expect(p.principalCausa).toBeNull();
    expect(p.cmvAntesPct).toBeNull();
    expect(p.deltaCmvPontos).toBeNull();
    expect(p.efeitoDaAltaNoMes).toBeNull();
  });

  test("insumo que caiu de preço não vira causa de alta", () => {
    const p = montarViloes([ficha({ dishId: "a" })], [radar("carne", { precoRecente: 40, precoBase: 50, situacao: "CAIU", variacao: -0.2 })]).pratos[0]!;
    expect(p.principalCausa).toBeNull();
    expect(p.deltaCmvPontos).toBeLessThan(0);
  });

  test("cobertura: separa o que ficou de fora e por quê", () => {
    const r = montarViloes([
      ficha({ dishId: "ok" }),
      ficha({ dishId: "semVenda", porcoesNoMes: null }),
      ficha({ dishId: "semPreco", precoVenda: null }),
      ficha({ dishId: "incompleta", custoCompleto: false }),
    ], []);
    expect(r.cobertura).toMatchObject({ fichasDoSalao: 4, analisadas: 1, semVenda: 1, semPreco: 1, custoIncompleto: 1 });
    expect(r.pratos.map((p) => p.dishId)).toEqual(["ok"]);
  });

  test("sem nenhuma ficha analisável não inventa média", () => {
    const r = montarViloes([ficha({ dishId: "a", porcoesNoMes: null })], []);
    expect(r.cmvMedioPct).toBeNull();
    expect(r.pratos).toEqual([]);
    expect(r.insumos).toEqual([]);
  });
});
