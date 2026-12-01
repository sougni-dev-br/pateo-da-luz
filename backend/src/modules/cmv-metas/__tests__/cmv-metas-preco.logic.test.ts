import { describe, expect, test } from "vitest";
import { type LinhaDeCompra, separarPrecoEQuantidade } from "../cmv-metas-preco.logic.js";

const linha = (produtoId: string, trecho: LinhaDeCompra["trecho"], quantidade: number, valor: number, unidade = "KG"): LinhaDeCompra =>
  ({ produtoId, nome: `Produto ${produtoId}`, unidade, trecho, quantidade, valor });

describe("separarPrecoEQuantidade", () => {
  test("separa o preço da quantidade e os dois somam a variação do produto", () => {
    // Antes: 10 kg a R$ 10. Agora: 12 kg a R$ 15.
    const r = separarPrecoEQuantidade([linha("a", "anterior", 10, 100), linha("a", "atual", 12, 180)]);
    expect(r.variacao).toBe(80);
    expect(r.efeitoPreco).toBe(60); // (15 − 10) × 12
    expect(r.efeitoQuantidade).toBe(20); // 10 × (12 − 10)
    expect(r.maisSubiram[0]).toMatchObject({ produtoId: "a", precoAnterior: 10, precoAtual: 15, variacaoPreco: 50, quantidadeAnterior: 10, quantidadeAtual: 12 });
    expect(r.maisCompraram.map((i) => i.produtoId)).toEqual(["a"]);
    expect(r.cobertura).toBe(100);
  });

  test("usa o preço médio do trecho (valor ÷ quantidade), não a média dos preços das notas", () => {
    const r = separarPrecoEQuantidade([
      linha("a", "anterior", 10, 100),
      linha("a", "atual", 1, 20), // nota pequena e cara
      linha("a", "atual", 9, 90),
    ]);
    expect(r.maisSubiram[0].precoAtual).toBe(11);
    expect(r.efeitoPreco).toBe(10);
    expect(r.efeitoQuantidade).toBe(0);
  });

  test("todas as partes somam a variação total das compras", () => {
    const r = separarPrecoEQuantidade([
      linha("a", "anterior", 10, 100), linha("a", "atual", 8, 96), // preço +16, quantidade −20
      linha("novo", "atual", 5, 50),
      linha("saiu", "anterior", 3, 30),
      linha("un", "anterior", 2, 40, "CX"), linha("un", "atual", 20, 60, "KG"), // unidade trocada
      // Mesma nota de antes em CX lançada como 400 kg a R$ 0,32: fora do padrão.
      linha("fp", "anterior", 20, 128), linha("fp", "atual", 20, 128), linha("fp", "atual", 400, 128),
    ]);
    expect(r.novos).toEqual({ valor: 50, itens: 1 });
    expect(r.sairam).toEqual({ valor: 30, itens: 1 });
    expect(r.semSeparacao.itens.map((i) => i.produtoId).sort()).toEqual(["fp", "un"]);
    expect(r.semSeparacao.itens.find((i) => i.produtoId === "fp")!.motivo).toMatch(/fora do padrão/);
    expect(r.semSeparacao.itens.find((i) => i.produtoId === "un")!.motivo).toMatch(/unidade/);
    expect(r.semSeparacao.variacao).toBe(148); // fp +128, un +20
    const somaDasPartes = r.efeitoPreco + r.efeitoQuantidade + r.novos.valor - r.sairam.valor + r.semSeparacao.variacao;
    expect(Math.round(somaDasPartes * 100) / 100).toBe(r.variacao);
    expect(r.variacao).toBe(462 - 298);
  });

  test("com uma nota em cada trecho, uma caixa lançada como quilo (4× o preço) vai para conferir", () => {
    // Queijo a R$ 40/kg antes; agora uma caixa de 4 kg (R$ 160) lançada como 1 kg.
    const r = separarPrecoEQuantidade([linha("q", "anterior", 2, 80), linha("q", "atual", 1, 160)]);
    expect(r.maisSubiram).toEqual([]);
    expect(r.semSeparacao.itens[0]).toMatchObject({ produtoId: "q", motivo: expect.stringMatching(/fora do padrão/) });
  });

  test("aumento real de preço dentro do padrão (até 3×) continua sendo separado", () => {
    const r = separarPrecoEQuantidade([linha("t", "anterior", 10, 80), linha("t", "atual", 10, 200)]);
    expect(r.maisSubiram[0]).toMatchObject({ produtoId: "t", variacaoPreco: 150 });
  });

  test("bonificação, devolução e nota sem unidade têm o motivo certo", () => {
    const r = separarPrecoEQuantidade([
      linha("b", "anterior", 10, 100), linha("b", "atual", 10, 100), linha("b", "atual", 2, 0),
      linha("d", "anterior", 10, 100), linha("d", "atual", -2, -20),
      linha("u", "anterior", 10, 100, "?"), linha("u", "atual", 10, 120, "?"),
    ]);
    const motivo = (id: string) => r.semSeparacao.itens.find((i) => i.produtoId === id)!.motivo;
    expect(motivo("b")).toMatch(/bonificação/);
    expect(motivo("d")).toMatch(/devolução/);
    expect(motivo("u")).toBe("nota sem unidade");
  });

  test("a ponte fecha ao centavo mesmo com preços quebrados", () => {
    const linhas = Array.from({ length: 300 }, (_, i) => [
      linha(`p${i}`, "anterior" as const, 3 + (i % 7), 10.01 * (1 + (i % 5) / 3)),
      linha(`p${i}`, "atual" as const, 4 + (i % 3), 10.03 * (1 + (i % 4) / 3)),
    ]).flat();
    const r = separarPrecoEQuantidade(linhas);
    const soma = r.efeitoPreco + r.efeitoQuantidade + r.novos.valor - r.sairam.valor + r.semSeparacao.variacao;
    expect(Math.round(soma * 100) / 100).toBe(r.variacao);
    expect(Math.round((r.comprasAnterior + r.variacao) * 100) / 100).toBe(r.comprasAtual);
  });

  test("queda de preço vai para os que mais caíram, do maior efeito para o menor", () => {
    const r = separarPrecoEQuantidade([
      linha("a", "anterior", 10, 100), linha("a", "atual", 10, 90),
      linha("b", "anterior", 10, 100), linha("b", "atual", 10, 70),
    ]);
    expect(r.maisSubiram).toEqual([]);
    expect(r.maisCairam.map((i) => [i.produtoId, i.efeitoPreco])).toEqual([["b", -30], ["a", -10]]);
  });

  test("nota sem quantidade não é separada", () => {
    const r = separarPrecoEQuantidade([linha("a", "anterior", 10, 100), linha("a", "atual", 0, 50)]);
    expect(r.efeitoPreco).toBe(0);
    expect(r.semSeparacao.itens[0]).toMatchObject({ produtoId: "a", motivo: "nota sem quantidade" });
  });

  test("sem compras no período, a cobertura fica sem valor", () => {
    const r = separarPrecoEQuantidade([linha("a", "anterior", 10, 100)]);
    expect(r.cobertura).toBeNull();
    expect(r.sairam).toEqual({ valor: 100, itens: 1 });
    expect(r.variacao).toBe(-100);
  });

  test("a cobertura é a parte das compras atuais em produtos comparados", () => {
    const r = separarPrecoEQuantidade([linha("a", "anterior", 1, 10), linha("a", "atual", 1, 30), linha("n", "atual", 1, 70)]);
    expect(r.cobertura).toBe(30);
  });
});
