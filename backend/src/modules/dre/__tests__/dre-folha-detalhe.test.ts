import { describe, expect, it } from "vitest";
import { descontarGorjetaDaFolha } from "../dre-gorjeta.js";
import { montarDetalheFolha, type ItemFolhaDetalhe } from "../dre-folha-detalhe.js";

const base = { periodLabel: "Mensal", status: "PAID", dueDate: null, paymentDate: null };
const item = (o: Partial<ItemFolhaDetalhe> & Pick<ItemFolhaDetalhe, "id" | "nome" | "type" | "amount">): ItemFolhaDetalhe =>
  ({ ...base, details: null, ...o });

describe("montarDetalheFolha", () => {
  it("abate a gorjeta de salário e rescisão e mantém adiantamento e VT intactos", () => {
    const linhas = montarDetalheFolha([
      item({ id: "1", nome: "Ana Fictícia", type: "SALARIO", amount: 3000, details: { gorjeta: 800 } }),
      item({ id: "2", nome: "Bruno Fictício", type: "ADIANTAMENTO", amount: 1000, details: { gorjeta: 500 } }),
      item({ id: "3", nome: "Carla Fictícia", type: "VALE_TRANSPORTE", amount: 200 }),
    ]);
    expect(linhas.map((l) => [l.nome, l.gorjetaAbatida, l.valorNoDre])).toEqual([
      ["Ana Fictícia", 800, 2200],
      ["Bruno Fictício", 0, 1000],
      ["Carla Fictícia", 0, 200],
    ]);
  });

  it("a soma do detalhe é igual à linha do DRE calculada por descontarGorjetaDaFolha", () => {
    const itens = [
      item({ id: "1", nome: "Ana Fictícia", type: "SALARIO", amount: 3000.55, details: { gorjetaIntegral: 1200.1 } }),
      item({ id: "2", nome: "Bruno Fictício", type: "RESCISAO", amount: 4100, details: { gorjeta: 300.33 } }),
      item({ id: "3", nome: "Carla Fictícia", type: "SALARIO", amount: 2500, details: { gorjetaLiquida: 9999 } }),
      item({ id: "4", nome: "Dora Fictícia", type: "FERIAS", amount: 1800, details: { gorjeta: 100 } }),
    ];
    const totalBruto = itens.reduce((s, i) => s + i.amount, 0);
    const { linhas } = descontarGorjetaDaFolha(
      [{ dreCategory: "cat", total: String(totalBruto) }],
      itens.map((i) => ({ dreCategoryId: "cat", type: i.type, amount: i.amount, details: i.details })),
    );
    const somaDetalhe = montarDetalheFolha(itens).reduce((s, l) => s + l.valorNoDre, 0);
    expect(Math.round(somaDetalhe * 100) / 100).toBe(Number(linhas[0].total));
  });

  it("ordena por nome", () => {
    const linhas = montarDetalheFolha([
      item({ id: "1", nome: "Zélia Fictícia", type: "SALARIO", amount: 1 }),
      item({ id: "2", nome: "Ágata Fictícia", type: "SALARIO", amount: 1 }),
    ]);
    expect(linhas.map((l) => l.nome)).toEqual(["Ágata Fictícia", "Zélia Fictícia"]);
  });
});
