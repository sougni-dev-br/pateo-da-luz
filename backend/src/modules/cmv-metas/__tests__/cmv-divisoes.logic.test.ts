import { describe, expect, test } from "vitest";
import {
  cotasVazias, dividirFaturamento, divisaoDoCanal, divisaoDoItemDoSalao, indexarRegras, ratearCusto,
  regraDoProduto, transferirParaDelivery, validarCotas, type Cotas,
} from "../cmv-divisoes.logic.js";

const cotas = (c: Partial<Cotas>): Cotas => ({ ...cotasVazias(), ...c });
const produto = (productId: string, extra: Partial<{ subcategoryId: string; categoryId: string; dreCategoryId: string }> = {}) => ({
  productId, subcategoryId: extra.subcategoryId ?? null, categoryId: extra.categoryId ?? null, dreCategoryId: extra.dreCategoryId ?? null,
});

describe("validarCotas", () => {
  test("aceita só percentuais de 0 a 100 que somam 100", () => {
    expect(validarCotas(cotas({ BUFFET: 60, COZINHA: 40 }))).toBeNull();
    expect(validarCotas(cotas({ BUFFET: 33.33, COZINHA: 33.33, PIZZARIA: 33.34 }))).toBeNull();
    expect(validarCotas(cotas({ BUFFET: 60, COZINHA: 30 }))).toContain("somam 90");
    expect(validarCotas(cotas({ BUFFET: -10, COZINHA: 110 }))).toContain("entre 0 e 100");
    expect(validarCotas({ BUFFET: "50", COZINHA: 50 })).toContain("Buffet");
  });
});

describe("regraDoProduto", () => {
  const indice = indexarRegras([
    { nivel: "CATEGORIA_DRE", referenciaId: "dre-bebidas", cotas: cotas({ BAR: 100 }) },
    { nivel: "CATEGORIA", referenciaId: "cat-carnes", cotas: cotas({ BUFFET: 70, COZINHA: 30 }) },
    { nivel: "SUBCATEGORIA", referenciaId: "sub-queijos", cotas: cotas({ PIZZARIA: 80, COZINHA: 20 }) },
    { nivel: "PRODUTO", referenciaId: "picanha", cotas: cotas({ COZINHA: 100 }) },
  ]);

  test("a regra mais específica vence: produto > subcategoria > categoria > categoria do DRE", () => {
    expect(regraDoProduto(produto("picanha", { categoryId: "cat-carnes" }), indice)?.nivel).toBe("PRODUTO");
    expect(regraDoProduto(produto("mussarela", { subcategoryId: "sub-queijos", categoryId: "cat-laticinios", dreCategoryId: "dre-alimentos" }), indice)?.cotas.PIZZARIA).toBe(80);
    expect(regraDoProduto(produto("alcatra", { categoryId: "cat-carnes", dreCategoryId: "dre-alimentos" }), indice)?.nivel).toBe("CATEGORIA");
    expect(regraDoProduto(produto("cerveja", { categoryId: "cat-cervejas", dreCategoryId: "dre-bebidas" }), indice)?.cotas.BAR).toBe(100);
  });

  test("sem nenhuma regra, o produto fica sem divisão (nunca cai num padrão inventado)", () => {
    expect(regraDoProduto(produto("tomate", { categoryId: "cat-flv", dreCategoryId: "dre-alimentos" }), indice)).toBeNull();
  });
});

describe("ratearCusto", () => {
  test("reparte pelas cotas e separa o que não tem regra", () => {
    const indice = indexarRegras([{ nivel: "CATEGORIA", referenciaId: "carnes", cotas: cotas({ BUFFET: 70, COZINHA: 30 }) }]);
    const r = ratearCusto([
      { ...produto("alcatra", { categoryId: "carnes" }), valor: 1000 },
      { ...produto("tomate", { categoryId: "flv" }), valor: 200 },
    ], indice);
    expect(r.porDivisao).toEqual({ COZINHA: 300, BUFFET: 700, PIZZARIA: 0, BAR: 0, DELIVERY: 0 });
    expect(r.semDivisao).toBe(200);
    expect(r.produtosSemDivisao).toEqual(["tomate"]);
  });
});

describe("divisaoDoItemDoSalao", () => {
  test("toda bebida vai para o Bar, mesmo vendida no grupo do buffet", () => {
    expect(divisaoDoItemDoSalao("BUFFETS ESPECIAL", "BEBIDAS NÃO ALCOOLICAS")).toBe("BAR");
    expect(divisaoDoItemDoSalao("CERVEJAS", "BEBIDAS ALCOOLICAS")).toBe("BAR");
    expect(divisaoDoItemDoSalao("TAÇA DE VINHO", "VINHOS")).toBe("BAR");
  });

  test("buffet e pacote de evento vão para o Buffet", () => {
    expect(divisaoDoItemDoSalao("BUFFETS ESPECIAL", "BUFFET")).toBe("BUFFET");
    expect(divisaoDoItemDoSalao("EXECUTIVO + BUFFET", "PRATOS")).toBe("BUFFET");
    expect(divisaoDoItemDoSalao("PACOTES", "PACOTES / EVENTOS")).toBe("BUFFET");
  });

  test("pizza e calzone vão para a Pizzaria, mesmo cadastrados como alimento", () => {
    expect(divisaoDoItemDoSalao("PIZZAS TRADICIONAIS", "PIZZAS")).toBe("PIZZARIA");
    expect(divisaoDoItemDoSalao("PIZZAS TRADICIONAIS", "ALIMENTOS")).toBe("PIZZARIA");
    expect(divisaoDoItemDoSalao("CALZONE PISADO PRINCIPAL", "ALIMENTOS")).toBe("PIZZARIA");
  });

  test("o resto da comida é à la carte", () => {
    expect(divisaoDoItemDoSalao("CARNES E AVES", "ALIMENTOS")).toBe("COZINHA");
    expect(divisaoDoItemDoSalao("SOBREMESAS", "SOBREMESA")).toBe("COZINHA");
    expect(divisaoDoItemDoSalao(null, null)).toBe("COZINHA");
  });
});

describe("dividirFaturamento", () => {
  test("delivery pelo canal, evento no Buffet e o salão na proporção dos itens vendidos", () => {
    const r = dividirFaturamento(
      [{ canal: "Salão", total: 9000 }, { canal: "Delivery", total: 2000 }, { canal: "Eventos / Empreitada", total: 500 }],
      [{ divisao: "BUFFET", total: 6000 }, { divisao: "BAR", total: 2000 }, { divisao: "COZINHA", total: 2000 }],
    );
    // Itens somam 10 mil; o líquido do salão (9 mil) é repartido 60/20/20.
    expect(r.porDivisao).toEqual({ COZINHA: 1800, BUFFET: 5400 + 500, PIZZARIA: 0, BAR: 1800, DELIVERY: 2000 });
    expect(r.naoDividido).toBe(0);
  });

  test("salão sem itens do PDV no período e canal desconhecido ficam sem divisão", () => {
    const r = dividirFaturamento([{ canal: "Salão", total: 9000 }, { canal: "Outros", total: 100 }], []);
    expect(r.naoDividido).toBe(9100);
    expect(divisaoDoCanal("Outros")).toBeNull();
  });
});

describe("transferirParaDelivery", () => {
  test("o delivery leva a fatia dele no faturamento de comida do custo da cozinha e da pizzaria", () => {
    const custo = { COZINHA: 3000, BUFFET: 5000, PIZZARIA: 1000, BAR: 800, DELIVERY: 100 };
    const fat = { COZINHA: 6000, BUFFET: 20000, PIZZARIA: 2000, BAR: 4000, DELIVERY: 2000 };
    // Comida = 6000 + 2000 + 2000 = 10000; fatia do delivery = 20%.
    const r = transferirParaDelivery(custo, fat);
    expect(r.fatiaDelivery).toBe(0.2);
    expect(r.custo).toEqual({ COZINHA: 2400, BUFFET: 5000, PIZZARIA: 800, BAR: 800, DELIVERY: 100 + 600 + 200 });
    // O total não muda: só troca de lugar.
    const soma = (c: Record<string, number>) => Object.values(c).reduce((a, b) => a + b, 0);
    expect(soma(r.custo)).toBe(soma(custo));
  });

  test("sem faturamento de delivery nada muda", () => {
    const custo = { COZINHA: 3000, BUFFET: 0, PIZZARIA: 1000, BAR: 0, DELIVERY: 0 };
    expect(transferirParaDelivery(custo, { COZINHA: 100, BUFFET: 0, PIZZARIA: 0, BAR: 0, DELIVERY: 0 }).custo).toEqual(custo);
  });
});
