import { describe, expect, test } from "vitest";
import {
  montarRadar, simularTroca, termosDeTroca,
  type CompraDeInsumo, type FichaParaTroca, type ProdutoDaTroca,
  aplicarVolume, porcoesPorPrato, resumoDoVolume,
} from "../insumos-radar.js";

const HOJE = "2026-11-25";
const compra = (over: Partial<CompraDeInsumo>): CompraDeInsumo => ({
  productId: "p1", name: "ALCATRA", category: "CARNES E AVES", date: "2026-11-20", unit: "KG", quantity: 10, unitPrice: 50, ...over,
});

describe("montarRadar", () => {
  test("marca SUBIU quando o preço recente passa 8% da base", () => {
    const linhas = montarRadar([
      compra({ date: "2026-09-10", unitPrice: 50 }),
      compra({ date: "2026-10-05", unitPrice: 50 }),
      compra({ date: "2026-11-20", unitPrice: 60, quantity: 20 }),
    ], HOJE);
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toMatchObject({ situacao: "SUBIU", precoBase: 50, precoRecente: 60, comprasBase: 2 });
    expect(linhas[0]!.variacao).toBeCloseTo(0.2);
    // (60 − 50) × 20 kg comprados no mês.
    expect(linhas[0]!.impacto).toBeCloseTo(200);
  });

  test("marca CAIU quando o preço recente cai 8% ou mais", () => {
    const linhas = montarRadar([
      compra({ date: "2026-09-10", unitPrice: 50 }),
      compra({ date: "2026-10-05", unitPrice: 50 }),
      compra({ date: "2026-11-20", unitPrice: 40 }),
    ], HOJE);
    expect(linhas[0]).toMatchObject({ situacao: "CAIU" });
    expect(linhas[0]!.impacto).toBeLessThan(0);
  });

  test("a faixa segue a % inteira mostrada: 7,9% aparece como 8% e é SUBIU", () => {
    const linhas = montarRadar([
      compra({ date: "2026-09-10", unitPrice: 100 }), compra({ date: "2026-10-05", unitPrice: 100 }), compra({ date: "2026-11-20", unitPrice: 107.9 }),
    ], HOJE);
    expect(linhas[0]!.situacao).toBe("SUBIU");
  });

  test("variação pequena é ESTAVEL", () => {
    const linhas = montarRadar([
      compra({ date: "2026-09-10" }), compra({ date: "2026-10-05" }), compra({ date: "2026-11-20", unitPrice: 51 }),
    ], HOJE);
    expect(linhas[0]!.situacao).toBe("ESTAVEL");
  });

  test("a média é ponderada pela quantidade, não pelo número de compras", () => {
    const linhas = montarRadar([
      compra({ date: "2026-09-10", unitPrice: 100, quantity: 1 }),
      compra({ date: "2026-10-05", unitPrice: 50, quantity: 99 }),
      compra({ date: "2026-11-20", unitPrice: 50 }),
    ], HOJE);
    expect(linhas[0]!.precoBase).toBeCloseTo(50.5);
  });

  test("sem compra recente, ou com base de uma compra só, o insumo não entra", () => {
    expect(montarRadar([compra({ date: "2026-09-10" }), compra({ date: "2026-10-05" })], HOJE)).toEqual([]);
    expect(montarRadar([compra({ date: "2026-10-05" }), compra({ date: "2026-11-20" })], HOJE)).toEqual([]);
  });

  test("ignora categoria que não é comida e compra fora da janela", () => {
    const aluguel = [
      compra({ category: "ALUGUEL E TARIFAS", date: "2026-09-10" }),
      compra({ category: "ALUGUEL E TARIFAS", date: "2026-10-05" }),
      compra({ category: "ALUGUEL E TARIFAS", date: "2026-11-20" }),
    ];
    expect(montarRadar(aluguel, HOJE)).toEqual([]);
    // 2026-06-01 está a mais de 120 dias: sobra uma só compra na base.
    expect(montarRadar([compra({ date: "2026-06-01" }), compra({ date: "2026-10-05" }), compra({ date: "2026-11-20" })], HOJE)).toEqual([]);
  });

  test("não mistura unidades: usa a que mais gastou", () => {
    const linhas = montarRadar([
      compra({ date: "2026-09-10", unit: "KG", unitPrice: 50 }),
      compra({ date: "2026-10-05", unit: "KG", unitPrice: 50 }),
      compra({ date: "2026-10-10", unit: "CX", unitPrice: 5, quantity: 1 }),
      compra({ date: "2026-11-20", unit: "KG", unitPrice: 50 }),
    ], HOJE);
    expect(linhas[0]).toMatchObject({ unit: "KG", precoBase: 50 });
  });

  test("ordena pelo maior impacto em reais, para cima ou para baixo", () => {
    const base = (id: string, preco: number, recente: number, qtd: number) => [
      compra({ productId: id, name: id, date: "2026-09-10", unitPrice: preco }),
      compra({ productId: id, name: id, date: "2026-10-05", unitPrice: preco }),
      compra({ productId: id, name: id, date: "2026-11-20", unitPrice: recente, quantity: qtd }),
    ];
    const linhas = montarRadar([...base("pequeno", 10, 12, 5), ...base("grande", 50, 40, 100)], HOJE);
    expect(linhas.map((l) => l.productId)).toEqual(["grande", "pequeno"]);
  });
});

const produto = (id: string, custo: number | null, unit = "KG", conversions: ProdutoDaTroca["conversions"] = []): ProdutoDaTroca => ({
  id, name: id, unit, averageCost: custo, conversions,
});
const ficha = (items: FichaParaTroca["items"], yieldQty = 1): FichaParaTroca => ({ id: "d1", name: "Prato", yieldQty, menu: "CARDAPIO", items });

describe("simularTroca", () => {
  const gramaParaKg = [{ fromUnit: "G", toUnit: "KG", factor: 0.001 }];
  const alcatra = produto("alcatra", 56, "KG", gramaParaKg);
  const acem = produto("acem", 30, "KG", gramaParaKg);
  const arroz = produto("arroz", 10, "KG", gramaParaKg);

  test("recalcula o custo por porção trocando o ingrediente", () => {
    const f = ficha([
      { productId: "alcatra", quantity: 200, unit: "G", wasteFactor: 0, product: alcatra },
      { productId: "arroz", quantity: 100, unit: "G", wasteFactor: 0, product: arroz },
    ]);
    const r = simularTroca([f], "alcatra", acem, 1);
    // antes: 0,2 kg × 56 + 0,1 × 10 = 12,20; depois: 0,2 × 30 + 1,00 = 7,00.
    expect(r.fichas[0]!.custoAntes).toBeCloseTo(12.2);
    expect(r.fichas[0]!.custoDepois).toBeCloseTo(7);
    expect(r.fichas[0]!.diferenca).toBeCloseTo(-5.2);
  });

  test("o fator aumenta a quantidade do substituto (rende menos)", () => {
    const f = ficha([{ productId: "alcatra", quantity: 200, unit: "G", wasteFactor: 0, product: alcatra }]);
    expect(simularTroca([f], "alcatra", acem, 1.5).fichas[0]!.custoDepois).toBeCloseTo(9);
  });

  test("divide pelo rendimento da ficha", () => {
    const f = ficha([{ productId: "alcatra", quantity: 2000, unit: "G", wasteFactor: 0, product: alcatra }], 10);
    expect(simularTroca([f], "alcatra", acem, 1).fichas[0]!.custoAntes).toBeCloseTo(11.2);
  });

  test("substituto sem custo deixa a ficha de fora, não mostra economia falsa", () => {
    const f = ficha([{ productId: "alcatra", quantity: 200, unit: "G", wasteFactor: 0, product: alcatra }]);
    const r = simularTroca([f], "alcatra", produto("novo", null), 1);
    expect(r.fichas).toEqual([]);
    expect(r.ignoradas[0]!.motivo).toMatch(/substituto/);
  });

  test("ficha que já tinha ingrediente sem custo fica de fora", () => {
    const f = ficha([
      { productId: "alcatra", quantity: 200, unit: "G", wasteFactor: 0, product: alcatra },
      { productId: "sem", quantity: 1, unit: "KG", wasteFactor: 0, product: produto("sem", null) },
    ]);
    expect(simularTroca([f], "alcatra", acem, 1).ignoradas).toHaveLength(1);
  });

  test("ficha que não usa o insumo não aparece", () => {
    const f = ficha([{ productId: "arroz", quantity: 100, unit: "G", wasteFactor: 0, product: arroz }]);
    expect(simularTroca([f], "alcatra", acem, 1)).toEqual({ fichas: [], ignoradas: [] });
  });
});

describe("termosDeTroca", () => {
  test("acha trocas pelo nome sem acento e sem repetir", () => {
    expect(termosDeTroca("salmao fresco").map((t) => t.termo)).toContain("tilapia");
    expect(termosDeTroca("file mignon").map((t) => t.termo)).toContain("contra file");
  });
  test("insumo sem regra volta vazio", () => {
    expect(termosDeTroca("agua com gas")).toEqual([]);
  });
});

describe("porcoesPorPrato", () => {
  test("soma as vendas dos produtos vinculados ao mesmo prato", () => {
    const mapa = porcoesPorPrato(
      [{ codigo: "10", quantidade: 40 }, { codigo: "11", quantidade: 15.5 }, { codigo: "99", quantidade: 7 }],
      [{ codigo: "10", pratoId: "p1" }, { codigo: "11", pratoId: "p1" }, { codigo: "12", pratoId: "p2" }],
    );
    expect(mapa.get("p1")).toBeCloseTo(55.5);
    expect(mapa.has("p2")).toBe(false); // vinculado, mas não vendeu
    expect(mapa.size).toBe(1); // o código 99 não tem vínculo: não vira prato nenhum
  });
});

describe("aplicarVolume", () => {
  const ficha = (dishId: string, menu: string, diferenca: number) => ({
    dishId, name: dishId, menu, custoAntes: 10, custoDepois: 10 + diferenca, diferenca, porcoesNoMes: null, efeitoNoMes: null,
  });

  test("multiplica a diferença por porção pelas porções vendidas no mês", () => {
    const [f] = aplicarVolume([ficha("p1", "CARDAPIO", -3)], new Map([["p1", 50]]));
    expect(f!.porcoesNoMes).toBe(50);
    expect(f!.efeitoNoMes).toBeCloseTo(-150);
  });

  test("ficha do delivery não ganha volume, mesmo que o prato também seja vendido no salão", () => {
    const [f] = aplicarVolume([ficha("p1", "DELIVERY", -3)], new Map([["p1", 50]]));
    expect(f!.porcoesNoMes).toBeNull();
    expect(f!.efeitoNoMes).toBeNull();
  });

  test("prato sem venda registrada fica sem efeito no mês (não vira zero)", () => {
    const [f] = aplicarVolume([ficha("p1", "CARDAPIO", -3)], new Map());
    expect(f!.porcoesNoMes).toBeNull();
    expect(f!.efeitoNoMes).toBeNull();
  });

  test("ordena a maior economia do mês primeiro e deixa as sem volume no fim, pela diferença por porção", () => {
    const r = aplicarVolume(
      [ficha("sem", "DELIVERY", -9), ficha("pouco", "CARDAPIO", -5), ficha("muito", "CARDAPIO", -1)],
      new Map([["pouco", 2], ["muito", 100]]),
    );
    expect(r.map((f) => f.dishId)).toEqual(["muito", "pouco", "sem"]);
  });
});

describe("resumoDoVolume", () => {
  test("soma o efeito no mês e conta quantas fichas têm venda registrada", () => {
    const r = resumoDoVolume([
      { dishId: "a", name: "a", menu: "CARDAPIO", custoAntes: 1, custoDepois: 0, diferenca: -1, porcoesNoMes: 10, efeitoNoMes: -10 },
      { dishId: "b", name: "b", menu: "CARDAPIO", custoAntes: 1, custoDepois: 2, diferenca: 1, porcoesNoMes: 4, efeitoNoMes: 4 },
      { dishId: "c", name: "c", menu: "DELIVERY", custoAntes: 1, custoDepois: 0, diferenca: -1, porcoesNoMes: null, efeitoNoMes: null },
    ]);
    expect(r).toEqual({ efeitoNoMes: -6, fichasComVolume: 2, fichasSemVolume: 1 });
  });
});
