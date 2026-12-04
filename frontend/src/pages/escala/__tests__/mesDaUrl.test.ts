import { describe, expect, test } from "vitest";

import { buscaComMes, mesInicial } from "../mesInicial";

describe("mês em que a Escala abre", () => {
  const hoje = new Date(2026, 11, 4);

  test("usa o mês pedido no endereço", () => {
    expect(mesInicial("?mes=2027-03", hoje)).toEqual({ year: 2027, month: 3 });
  });

  test.each(["", "?mes=", "?mes=2027-13", "?mes=abc", "?mes=1999-01", "?mes=2027-3"])("%s cai no mês atual", (busca) => {
    expect(mesInicial(busca, hoje)).toEqual({ year: 2026, month: 12 });
  });
});

describe("mês trocado pelas setas", () => {
  test("atualiza o endereço de quem chegou com o mês nele, guardando o resto", () => {
    expect(buscaComMes("?mes=2027-03&aba=x", 2027, 4)).toBe("?mes=2027-04&aba=x");
  });

  test("sem o mês no endereço, não mexe", () => {
    expect(buscaComMes("", 2027, 4)).toBeNull();
  });
});
