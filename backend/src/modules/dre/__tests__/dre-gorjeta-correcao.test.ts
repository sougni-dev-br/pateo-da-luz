import { describe, expect, it } from "vitest";
import { detalhesCorrigidos, gorjetaDaObservacao, planejarCorrecoesGorjeta, type ItemParaCorrigir } from "../dre-gorjeta-correcao.js";
import { gorjetaNoItemDaFolha } from "../dre-gorjeta.js";

const item = (parcial: Partial<ItemParaCorrigir>): ItemParaCorrigir => ({
  id: "i1", type: "RESCISAO", amount: 1000, details: { grossAmount: 1000 }, notes: null, reciboGorjeta: null, ...parcial,
});

describe("gorjetaDaObservacao", () => {
  it("lê o valor em reais da observação", () => {
    expect(gorjetaDaObservacao("R$ 991,74 + correção e pagamento de gorjeta R$ 599,26 (planilha)")).toBe(599.26);
    expect(gorjetaDaObservacao("pagamento de gorjeta R$ 1.599,26")).toBe(1599.26);
  });
  it("não adivinha sem valor, sem centavos ou com dois valores", () => {
    expect(gorjetaDaObservacao(null)).toBeNull();
    expect(gorjetaDaObservacao("pagou a gorjeta junto")).toBeNull();
    expect(gorjetaDaObservacao("gorjeta R$ 5")).toBeNull();
    expect(gorjetaDaObservacao("gorjeta R$ 10,00 e gorjeta R$ 20,00")).toBeNull();
  });
});

describe("planejarCorrecoesGorjeta", () => {
  it("rescisão: grava no detalhe a gorjeta do TRCT, e o DRE passa a abatê-la", () => {
    const i = item({ id: "r1", amount: 3095.08, details: { grossAmount: 3095.08 }, reciboGorjeta: 491.12 });
    const { correcoes } = planejarCorrecoesGorjeta([i]);
    expect(correcoes).toEqual([{ id: "r1", chave: "gorjeta", valor: 491.12, origem: "RECIBO_TRCT" }]);
    const depois = detalhesCorrigidos(i.details, correcoes[0]);
    expect(depois).toEqual({ grossAmount: 3095.08, gorjeta: 491.12 });
    expect(gorjetaNoItemDaFolha({ type: "RESCISAO", amount: i.amount, details: i.details })).toBe(0);
    expect(gorjetaNoItemDaFolha({ type: "RESCISAO", amount: i.amount, details: depois })).toBe(491.12);
  });

  it("rescisão com `gorjeta: null` no detalhe também é corrigida (a chave existe, mas vazia)", () => {
    const { correcoes } = planejarCorrecoesGorjeta([item({ details: { gorjeta: null, grossAmount: 1 }, reciboGorjeta: 489.3 })]);
    expect(correcoes).toHaveLength(1);
    expect(correcoes[0].valor).toBe(489.3);
  });

  it("salário da lista: usa o valor da observação como gorjeta líquida", () => {
    const i = item({
      id: "s1", type: "SALARIO", amount: 1591,
      details: { origem: "LISTA_PAGAMENTO", semRegistro: true, totalAPagar: 1591 },
      notes: "Lançado da planilha: R$ 991,74 + correção e pagamento de gorjeta R$ 599,26 (planilha)",
    });
    const { correcoes } = planejarCorrecoesGorjeta([i]);
    expect(correcoes).toEqual([{ id: "s1", chave: "gorjetaLiquida", valor: 599.26, origem: "OBSERVACAO_DO_LANCAMENTO" }]);
    expect(gorjetaNoItemDaFolha({ type: "SALARIO", amount: 1591, details: detalhesCorrigidos(i.details, correcoes[0]) })).toBe(599.26);
  });

  it("não supõe nada sem prova: salário sem observação e rescisão sem recibo ficam como estão", () => {
    const { correcoes, ignorados } = planejarCorrecoesGorjeta([
      item({ id: "s2", type: "SALARIO", amount: 996.67, details: { semRegistro: true }, notes: "Lançado da planilha" }),
      item({ id: "r2", reciboGorjeta: null }),
      item({ id: "r3", reciboGorjeta: 0 }),
    ]);
    expect(correcoes).toEqual([]);
    expect(ignorados.map((x) => x.id)).toEqual(["s2", "r2", "r3"]);
  });

  it("não mexe no que já tem gorjeta no detalhe (rodar de novo não repete)", () => {
    const { correcoes, ignorados } = planejarCorrecoesGorjeta([
      item({ id: "a", details: { gorjeta: 186.8 }, reciboGorjeta: 186.8 }),
      item({ id: "b", type: "SALARIO", details: { gorjetaLiquida: 599.26 }, notes: "gorjeta R$ 599,26" }),
    ]);
    expect(correcoes).toEqual([]);
    expect(ignorados.map((x) => x.motivo)).toEqual(["já traz a gorjeta no detalhe", "já traz a gorjeta no detalhe"]);
  });

  it("combinado (`gorjetaIntegral`, mesmo 0) nunca é alterado", () => {
    const { correcoes, ignorados } = planejarCorrecoesGorjeta([
      item({ id: "c", type: "SALARIO", details: { gorjetaIntegral: 0 }, notes: "gorjeta R$ 100,00" }),
    ]);
    expect(correcoes).toEqual([]);
    expect(ignorados[0].id).toBe("c");
  });

  it("recusa gorjeta maior que o valor do item e tipos que não levam gorjeta", () => {
    const { correcoes, ignorados } = planejarCorrecoesGorjeta([
      item({ id: "m", amount: 300, reciboGorjeta: 500 }),
      item({ id: "v", type: "VALE_TRANSPORTE", reciboGorjeta: 50 }),
    ]);
    expect(correcoes).toEqual([]);
    expect(ignorados.map((x) => x.id)).toEqual(["m", "v"]);
  });

  it("detalhesCorrigidos não muda o objeto original", () => {
    const original = { grossAmount: 10 };
    detalhesCorrigidos(original, { id: "x", chave: "gorjeta", valor: 5, origem: "RECIBO_TRCT" });
    expect(original).toEqual({ grossAmount: 10 });
  });
});
