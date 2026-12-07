import { describe, expect, test } from "vitest";

import { consumoParaEnvio, oQueFaltaNoConsumo, quantidadeDigitada, rascunhoDoConsumo, totaisDoRascunho } from "../consumo";
import { consumo } from "./fixtures";

const lancado = consumo({
  items: [{ dishId: "d1", description: "Prato de teste", quantity: 1.5, unitPrice: 19.9, subtotal: 29.85 }],
  payments: [{ paymentMethodId: null, methodLabel: "Vale do evento", amount: 10 }], pdvSaleRef: "PDV-9",
});

describe("consumo da mesa", () => {
  test("o consumo gravado vira rascunho e volta igual para o servidor", () => {
    expect(consumoParaEnvio(rascunhoDoConsumo(lancado), "2026-12-04T10:00:00.000Z")).toEqual({
      updatedAt: "2026-12-04T10:00:00.000Z", pdvSaleRef: "PDV-9",
      items: [{ dishId: "d1", description: "Prato de teste", quantity: 1.5, unitPrice: 19.9 }],
      payments: [{ paymentMethodId: null, methodLabel: "Vale do evento", amount: 10 }],
    });
  });

  test("totais em centavos, com o sinal abatido do que falta receber", () => {
    const rascunho = rascunhoDoConsumo(consumo({
      items: [
        { dishId: null, description: "A", quantity: 3, unitPrice: 0.1, subtotal: 0.3 },
        { dishId: null, description: "B", quantity: 1.5, unitPrice: 19.9, subtotal: 29.85 },
      ],
      payments: [{ paymentMethodId: "f1", methodLabel: "PIX", amount: 0.2 }],
    }));
    expect(totaisDoRascunho(rascunho, 20, 4)).toEqual({ total: 30.15, deposit: 20, paidTotal: 0.2, difference: 9.95, perPerson: 7.54 });
  });

  test("sem itens não há média; sinal maior que o consumo fica negativo", () => {
    expect(totaisDoRascunho(rascunhoDoConsumo(consumo()), 50, 4)).toEqual({ total: 0, deposit: 50, paidTotal: 0, difference: -50, perPerson: null });
  });

  test.each([["2,5", "2,5"], ["1.2345,6789", "12345,678"], ["abc3", "3"], [",5", "0,5"], ["1,,2", "1,2"]])("quantidade digitada %s", (bruto, limpo) => {
    expect(quantidadeDigitada(bruto)).toBe(limpo);
  });

  test("diz o que falta antes de salvar", () => {
    const base = rascunhoDoConsumo(lancado);
    const comItem = (parte: object) => oQueFaltaNoConsumo({ ...base, itens: [{ ...base.itens[0], ...parte }] });
    const comPagamento = (parte: object) => oQueFaltaNoConsumo({ ...base, pagamentos: [{ ...base.pagamentos[0], ...parte }] });
    expect(oQueFaltaNoConsumo(base)).toBeNull();
    expect(comItem({ descricao: "  ", dishId: null })).toBe("Item 1: informe a descrição.");
    expect(comItem({ quantidade: "0" })).toBe("Item 1: informe a quantidade.");
    expect(comItem({ preco: "" })).toBe("Item 1: informe o preço (0,00 se for cortesia).");
    expect(comPagamento({ valor: "" })).toBe("Pagamento 1: informe o valor.");
    expect(comPagamento({ formaId: "", rotulo: "" })).toBe("Pagamento 1: escolha a forma.");
  });
});
