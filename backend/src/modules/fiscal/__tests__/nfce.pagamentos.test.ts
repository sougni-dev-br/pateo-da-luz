import { describe, expect, test } from "vitest";
import { somar } from "../../../shared/dinheiro.js";
import { cortarTaxaDosPagamentos, montarPagamentos, PagamentosNaoFecham } from "../nfce/pagamentos.js";
import type { PagamentoFiscal } from "../nfce/tipos.js";

const fecha = (r: ReturnType<typeof montarPagamentos>, vNF: string) =>
  expect(somar(...r.detalhes.map((d) => d.vPag)).minus(r.troco).toFixed(2)).toBe(vNF);

describe("pagamentos da nota", () => {
  test("taxa fora da nota paga em dinheiro: sai do dinheiro, troco continua", () => {
    // Conta 100 + taxa 10 = 110; cliente deu 120 → aplicou 110, troco 10.
    const r = montarPagamentos([{ forma: "DINHEIRO", valor: "110" }], "100", "10", "10");
    expect(r.detalhes).toHaveLength(1);
    expect(r.detalhes[0]).toMatchObject({ tPag: "01" });
    expect(r.detalhes[0].vPag.toFixed(2)).toBe("110.00");
    expect(r.troco.toFixed(2)).toBe("10.00");
    fecha(r, "100.00");
  });

  test("conta no cartão e taxa em dinheiro com troco: o troco fica no dinheiro zerado pelo corte", () => {
    // Conta 100 no crédito; taxa 10 paga com nota de 20 → dinheiro registrado 10, troco 10.
    const r = montarPagamentos([{ forma: "CREDITO", valor: "100" }, { forma: "DINHEIRO", valor: "10" }], "100", "10", "10");
    expect(r.detalhes.map((d) => [d.tPag, d.vPag.toFixed(2)])).toEqual([["03", "100.00"], ["01", "10.00"]]);
    expect(r.troco.toFixed(2)).toBe("10.00");
    fecha(r, "100.00");
  });

  test("taxa fora da nota paga em cartão: sai do cartão", () => {
    const r = montarPagamentos([{ forma: "CREDITO", valor: "110", cnpjCredenciadora: "44.556.677/0001-86", bandeiraCodigo: "02", autorizacao: " 123456 " }], "100", "0", "10");
    expect(r.detalhes[0].vPag.toFixed(2)).toBe("100.00");
    expect(r.detalhes[0].cartao).toEqual({ cnpj: "44556677000186", tBand: "02", cAut: "123456" });
    fecha(r, "100.00");
  });

  test("taxa fora com pagamento misto: primeiro o dinheiro, o resto na proporção", () => {
    // Conta 200 + taxa 20 = 220: dinheiro 5, crédito 143, débito 72.
    const pags: PagamentoFiscal[] = [{ forma: "CREDITO", valor: "143" }, { forma: "DINHEIRO", valor: "5" }, { forma: "DEBITO", valor: "72" }];
    const cortes = cortarTaxaDosPagamentos(pags, "20").map((v) => v.toFixed(2));
    // Dinheiro zera (5); faltam 15 entre 143 e 72 → 9,98 e 5,02.
    expect(cortes).toEqual(["133.02", "0.00", "66.98"]);
    const r = montarPagamentos(pags, "200", "0", "20");
    expect(r.detalhes.map((d) => d.tPag)).toEqual(["03", "04"]);
    fecha(r, "200.00");
  });

  test("sem taxa fora, cada forma vira um detPag com o código do leiaute", () => {
    const pags: PagamentoFiscal[] = [
      { forma: "VALE_REFEICAO", valor: "10" }, { forma: "VALE_ALIMENTACAO", valor: "10" }, { forma: "PIX", valor: "10" },
      { forma: "OUTRO", valor: "10", descricaoOutro: "Cortesia da casa" },
    ];
    const r = montarPagamentos(pags, "40", "0", "0");
    expect(r.detalhes.map((d) => [d.tPag, d.xPag])).toEqual([["11", null], ["10", null], ["20", null], ["99", "Cortesia da casa"]]);
    expect(r.detalhes.every((d) => d.cartao === null)).toBe(true);
  });

  test("nota de valor zero vai com 'sem pagamento'", () => {
    const r = montarPagamentos([], "0", "0", "0");
    expect(r.detalhes).toEqual([expect.objectContaining({ tPag: "90" })]);
  });

  test("recusa o que não fecha", () => {
    expect(() => montarPagamentos([{ forma: "CREDITO", valor: "90" }], "100", "0", "0")).toThrow(PagamentosNaoFecham);
    expect(() => montarPagamentos([{ forma: "CREDITO", valor: "100" }], "100", "5", "0")).toThrow(/nenhum pagamento em dinheiro/);
    expect(() => montarPagamentos([{ forma: "DINHEIRO", valor: "5" }], "0", "0", "10")).toThrow(/passa do total pago/);
    expect(() => montarPagamentos([], "10", "0", "0")).toThrow(/sem pagamento/);
    expect(() => montarPagamentos([{ forma: "DINHEIRO", valor: "-1" }], "0", "0", "0")).toThrow(/negativo/);
  });
});
