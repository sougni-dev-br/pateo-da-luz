import { describe, expect, test } from "vitest";

import fixtures from "../../../../backend/src/modules/pdv/__tests__/pdv-calculos.fixtures.json";
import { calcularTotais, centavos, dividirIgual, emTexto, ratear, reais, situacaoDoPagamento, type Desconto } from "../dinheiro";

// Os mesmos casos que o backend roda com Decimal (backend/src/modules/pdv/__tests__/pdv-calculos.fixtures.json).
type Casos = {
  totais: Array<{ nome: string; valoresBrutos: string[]; taxa: string; taxaRemovida: boolean; desconto: Desconto; acrescimo: string; esperado: Record<string, string> }>;
  dividirIgual: Array<{ total: string; partes: number; esperado: string[] }>;
  ratear: Array<{ total: string; pesos: string[]; esperado: string[] }>;
  troco: Array<{ nome: string; total: string; pagamentos: Array<{ forma: string; valor: string }>; esperado?: { restante: string; troco: string }; erro?: boolean }>;
};
const casos = fixtures as unknown as Casos;

describe("centavos", () => {
  test.each([
    ["12.50", 1250], ["12,5", 1250], [12.5, 1250], ["0.005", 1], ["0.004", 0], ["100", 10000], ["", Number.NaN], ["abc", Number.NaN], ["1.000", 100000], ["1.250,50", 125050], ["R$ 12,50", 1250], ["0.005", 1], ["12.500", 1250000],
  ])("%s → %s", (entrada, esperado) => {
    expect(centavos(entrada)).toBe(esperado);
  });

  test("volta para texto e formata em reais", () => {
    expect(emTexto(1250)).toBe("12.50");
    expect(emTexto(-5)).toBe("-0.05");
    expect(reais(123456).replace(/\s/g, " ")).toBe("R$ 1.234,56");
    expect(reais("abc")).toBe("—");
  });
});

describe("mesmos resultados do backend", () => {
  test.each(casos.totais)("totais: $nome", (caso) => {
    const t = calcularTotais({ valoresBrutos: caso.valoresBrutos, taxa: caso.taxa, taxaRemovida: caso.taxaRemovida, desconto: caso.desconto, acrescimo: caso.acrescimo });
    expect({ subtotal: emTexto(t.subtotal), taxaServico: emTexto(t.taxaServico), desconto: emTexto(t.desconto), acrescimo: emTexto(t.acrescimo), total: emTexto(t.total) })
      .toEqual(caso.esperado);
  });

  test.each(casos.dividirIgual)("divide $total em $partes", ({ total, partes, esperado }) => {
    expect(dividirIgual(centavos(total), partes).map(emTexto)).toEqual(esperado);
  });

  test.each(casos.ratear)("rateia $total por $pesos", ({ total, pesos, esperado }) => {
    expect(ratear(centavos(total), pesos.map(centavos)).map(emTexto)).toEqual(esperado);
  });

  test.each(casos.troco)("troco: $nome", (caso) => {
    const s = situacaoDoPagamento(centavos(caso.total), caso.pagamentos);
    if (caso.erro) expect(s.erro).not.toBeNull();
    else expect({ restante: emTexto(s.restante), troco: emTexto(s.troco) }).toEqual(caso.esperado);
  });
});
