import { describe, expect, test } from "vitest";
import type { ProdutoDivisaoCmv } from "../../api/client";
import { agruparSemDivisao, alcanceDaRegra, cotasZeradas, descreverCotas, nomeLegivel, somaDasCotas } from "./divisoes";

const produto = (productId: string, compras: number, o: Partial<ProdutoDivisaoCmv> = {}): ProdutoDivisaoCmv => ({
  productId, nome: productId, compras, emPedido: 0,
  categoriaDre: { id: "alimentos", nome: "Custo de Alimentos" },
  categoria: { id: "carnes", nome: "CARNES E AVES" },
  subcategoria: { id: "bovinas", nome: "BOVINAS" },
  regra: null,
  ...o,
});

describe("divisões — utilitários da tela", () => {
  test("descreve só as divisões com parte e soma as cotas", () => {
    const c = { ...cotasZeradas(), BUFFET: 70, COZINHA: 30 };
    expect(descreverCotas(c)).toBe("Cozinha à la carte 30% · Buffet 70%");
    expect(somaDasCotas(c)).toBe(100);
    expect(somaDasCotas({ ...cotasZeradas(), BAR: 33.33, BUFFET: 33.33, COZINHA: 33.33 })).toBe(99.99);
    // Como o servidor: cada parte vira 2 casas antes de somar (33,333 × 3 grava 33,33 × 3 = 99,99, que ele recusa).
    expect(somaDasCotas({ ...cotasZeradas(), BAR: 33.333, BUFFET: 33.333, COZINHA: 33.334 })).toBe(99.99);
  });

  test("agrupa os sem divisão por categoria e subcategoria, maior compra primeiro, e ignora os que já têm regra", () => {
    const grupos = agruparSemDivisao([
      produto("alcatra", 500),
      produto("picanha", 800),
      produto("ovo", 0, { emPedido: 3000, categoria: { id: "ovos", nome: "OVOS" }, subcategoria: null }),
      produto("tomate", 2000, { categoria: { id: "flv", nome: "FLV" }, subcategoria: { id: "tomates", nome: "TOMATES" } }),
      produto("cerveja", 9000, { regra: { nivel: "CATEGORIA_DRE", cotas: { ...cotasZeradas(), BAR: 100 } } }),
    ]);
    // O que só está em pedido entra no grupo e conta na ordem.
    expect(grupos.map((g) => [g.categoria?.nome, g.compras, g.emPedido, g.produtos.length])).toEqual([["OVOS", 0, 3000, 1], ["FLV", 2000, 0, 1], ["CARNES E AVES", 1300, 0, 2]]);
  });

  test("o alcance de uma regra conta os produtos dela que hoje caem num nível igual ou mais geral", () => {
    const produtos = [
      produto("alcatra", 1),
      produto("picanha", 1, { regra: { nivel: "PRODUTO", cotas: { ...cotasZeradas(), COZINHA: 100 } } }),
      produto("frango", 1, { subcategoria: { id: "aves", nome: "AVES" }, regra: { nivel: "CATEGORIA_DRE", cotas: { ...cotasZeradas(), BUFFET: 100 } } }),
    ];
    // A regra da categoria CARNES alcança alcatra e frango, não a picanha (que tem regra própria).
    expect(alcanceDaRegra(produtos, "CATEGORIA", "carnes")).toBe(2);
    expect(alcanceDaRegra(produtos, "SUBCATEGORIA", "bovinas")).toBe(1);
    expect(alcanceDaRegra(produtos, "PRODUTO", "picanha")).toBe(1);
  });
});

describe("nomeLegivel", () => {
  test("caixa alta vira caixa normal; nome já em caixa normal fica igual", () => {
    expect(nomeLegivel("FARINHAS E AMIDOS")).toBe("Farinhas e amidos");
    expect(nomeLegivel("CAFES, CHAS E ACHOCOLATADOS")).toBe("Cafes, chas e achocolatados");
    expect(nomeLegivel("Custo de Alimentos")).toBe("Custo de Alimentos");
    expect(nomeLegivel("123")).toBe("123");
    // Siglas seguem em maiúscula.
    expect(nomeLegivel("CUSTO CMV DO PDV")).toBe("Custo CMV do PDV");
  });
});
