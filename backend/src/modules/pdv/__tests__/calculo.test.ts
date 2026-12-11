import { describe, expect, test } from "vitest";

import { arredondar, comoTexto, dividirIgual, percentualDe, ratear } from "../../../shared/dinheiro.js";
import { dataDaColuna, diaDaColuna, diaDaSemanaEmSaoPaulo, diaEmSaoPaulo, horaEmSaoPaulo, horaNaFaixa } from "../../../shared/fuso-sp.js";
import { calcularTotais, esperadoDoTurno, PagamentoInvalido, ratearPorItens, situacaoDoPagamento, valorBrutoDoItem } from "../calculo.js";
import { cnpjValido, cpfValido, documentoDoConsumidor } from "../documento.js";
import casos from "./pdv-calculos.fixtures.json";

const textos = (lista: Array<{ toFixed: (n: number) => string }>) => lista.map((v) => v.toFixed(2));

describe("totais da conta (casos compartilhados com o frontend)", () => {
  test.each(casos.totais)("$nome", (caso) => {
    const t = calcularTotais({
      valoresBrutos: caso.valoresBrutos,
      taxaServicoPercentual: caso.taxa,
      taxaServicoRemovida: caso.taxaRemovida,
      desconto: caso.desconto as { tipo: "PERCENTUAL" | "VALOR"; valor: string } | null,
      acrescimo: caso.acrescimo,
    });
    expect({ subtotal: comoTexto(t.subtotal), taxaServico: comoTexto(t.taxaServico), desconto: comoTexto(t.desconto), acrescimo: comoTexto(t.acrescimo), total: comoTexto(t.total) })
      .toEqual(caso.esperado);
  });
});

describe("divisão e rateio", () => {
  test.each(casos.dividirIgual)("divide $total em $partes", ({ total, partes, esperado }) => {
    expect(textos(dividirIgual(total, partes))).toEqual(esperado);
  });

  test.each(casos.ratear)("rateia $total por $pesos", ({ total, pesos, esperado }) => {
    const partes = ratear(total, pesos);
    expect(textos(partes)).toEqual(esperado);
    expect(comoTexto(partes.reduce((a, b) => a.plus(b), arredondar(0)))).toBe(comoTexto(total));
  });

  test("divisão recusa número de partes inválido", () => {
    expect(() => dividirIgual("10", 0)).toThrow(RangeError);
    expect(() => dividirIgual("10", 1.5)).toThrow(RangeError);
  });

  test("rateio da conta pelos itens fecha exatamente cada parcela", () => {
    const brutos = ["33.33", "33.33", "33.34", "0.01"];
    const totais = calcularTotais({ valoresBrutos: brutos, taxaServicoPercentual: "10", taxaServicoRemovida: false, desconto: { tipo: "VALOR", valor: "7.77" }, acrescimo: "1.01" });
    const rateio = ratearPorItens(brutos, totais);
    const soma = (campo: "desconto" | "acrescimo" | "taxaServico") => comoTexto(rateio.reduce((a, r) => a.plus(r[campo]), arredondar(0)));
    expect(soma("desconto")).toBe(comoTexto(totais.desconto));
    expect(soma("acrescimo")).toBe(comoTexto(totais.acrescimo));
    expect(soma("taxaServico")).toBe(comoTexto(totais.taxaServico));
  });

  test("item de cortesia não paga serviço: a taxa é dos outros itens", () => {
    const brutos = ["10.00", "20.00"];
    const totais = calcularTotais({ valoresBrutos: brutos, cortesia: "10.00", taxaServicoPercentual: "10", taxaServicoRemovida: false, desconto: null, acrescimo: "0" });
    expect(textos([totais.taxaServico, totais.desconto, totais.total])).toEqual(["2.00", "10.00", "22.00"]);
    const rateio = ratearPorItens(brutos, totais, [true, false]);
    expect(textos(rateio.map((r) => r.taxaServico))).toEqual(["0.00", "2.00"]);
  });
});

describe("troco", () => {
  test.each(casos.troco)("$nome", (caso) => {
    if (caso.erro) {
      expect(() => situacaoDoPagamento(caso.total, caso.pagamentos)).toThrow(PagamentoInvalido);
      return;
    }
    const s = situacaoDoPagamento(caso.total, caso.pagamentos);
    expect({ restante: comoTexto(s.restante), troco: comoTexto(s.troco) }).toEqual(caso.esperado);
  });
});

describe("item e turno", () => {
  test("valor do item soma modificadores e arredonda uma vez", () => {
    expect(comoTexto(valorBrutoDoItem("3", "12.333", ["0.50"]))).toBe("38.50");
    expect(comoTexto(valorBrutoDoItem("0.455", "59.90"))).toBe("27.25");
  });

  test("percentual arredonda meio para cima", () => {
    expect(comoTexto(percentualDe("0.25", "10"))).toBe("0.03");
    expect(comoTexto(percentualDe("0.24", "10"))).toBe("0.02");
  });

  test("esperado do turno: dinheiro = fundo + vendas − troco + suprimento − sangria", () => {
    const esperado = esperadoDoTurno({
      fundoTroco: "200.00", vendasPorForma: { DINHEIRO: "150.00", CREDITO: "300.10" }, trocoTotal: "12.50", suprimentos: "50.00", sangrias: "100.00",
    });
    expect(comoTexto(esperado.DINHEIRO)).toBe("287.50");
    expect(comoTexto(esperado.CREDITO)).toBe("300.10");
  });

  test("turno sem venda em dinheiro ainda espera o fundo", () => {
    expect(comoTexto(esperadoDoTurno({ fundoTroco: "150", vendasPorForma: {}, trocoTotal: 0, suprimentos: 0, sangrias: 0 }).DINHEIRO)).toBe("150.00");
  });
});

describe("CPF e CNPJ do consumidor", () => {
  // Números de teste gerados pelo algoritmo, sem relação com pessoas ou empresas reais.
  test("valida o dígito verificador", () => {
    expect(cpfValido("529.982.247-25")).toBe(true);
    expect(cpfValido("529.982.247-24")).toBe(false);
    expect(cpfValido("111.111.111-11")).toBe(false);
    expect(cnpjValido("11.222.333/0001-81")).toBe(true);
    expect(cnpjValido("11.222.333/0001-80")).toBe(false);
  });

  test("normaliza para só dígitos e identifica o tipo", () => {
    expect(documentoDoConsumidor("529.982.247-25")).toEqual({ documento: "52998224725", tipo: "CPF" });
    expect(documentoDoConsumidor("11.222.333/0001-81")).toEqual({ documento: "11222333000181", tipo: "CNPJ" });
    expect(documentoDoConsumidor("123")).toBeNull();
  });
});

describe("fuso de São Paulo", () => {
  test("01:30 UTC ainda é o dia anterior em São Paulo", () => {
    const agora = new Date("2026-12-08T01:30:00Z");
    expect(diaEmSaoPaulo(agora)).toBe("2026-12-07");
    expect(horaEmSaoPaulo(agora)).toBe("22:30");
    expect(diaDaSemanaEmSaoPaulo(agora)).toBe(1); // segunda-feira
  });

  test("coluna de data guarda meia-noite UTC", () => {
    expect(dataDaColuna("2026-12-07").toISOString()).toBe("2026-12-07T00:00:00.000Z");
    expect(diaDaColuna(dataDaColuna("2026-12-07"))).toBe("2026-12-07");
  });

  test("faixa de horário que vira a noite e faixa do dia todo", () => {
    expect(horaNaFaixa("23:00", "22:00", "02:00")).toBe(true);
    expect(horaNaFaixa("01:59", "22:00", "02:00")).toBe(true);
    expect(horaNaFaixa("02:00", "22:00", "02:00")).toBe(false);
    expect(horaNaFaixa("12:00", "11:00", "15:00")).toBe(true);
    expect(horaNaFaixa("15:00", "11:00", "15:00")).toBe(false);
    expect(horaNaFaixa("04:00", "00:00", "00:00")).toBe(true);
  });
});
