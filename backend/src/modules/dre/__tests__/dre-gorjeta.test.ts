import { describe, expect, test } from "vitest";
import { gorjetaNoItemDaFolha } from "../dre-gorjeta.js";

describe("gorjetaNoItemDaFolha", () => {
  test.each([
    ["extrato", { type: "SALARIO", amount: 3000, details: { gorjeta: 800 } }, 800],
    ["combinado: integral prevalece", { type: "SALARIO", amount: 6000, details: { gorjeta: 500, gorjetaIntegral: 1200 } }, 1200],
    ["texto numérico", { type: "SALARIO", amount: 3000, details: { gorjeta: "800.50" } }, 800.5],
    ["sem chave", { type: "SALARIO", amount: 3000, details: { origem: "X" } }, 0],
    ["details nulo", { type: "SALARIO", amount: 3000, details: null }, 0],
    ["negativa vira zero", { type: "SALARIO", amount: 3000, details: { gorjeta: -5 } }, 0],
    ["limitada ao valor do item", { type: "SALARIO", amount: 300, details: { gorjeta: 999 } }, 300],
    ["rescisão", { type: "RESCISAO", amount: 2000, details: { gorjeta: 186.8 } }, 186.8],
    ["adiantamento nunca", { type: "ADIANTAMENTO", amount: 900, details: { gorjeta: 100 } }, 0],
    ["férias nunca (média de gorjeta é outra coisa)", { type: "FERIAS", amount: 900, details: { gorjeta: 100 } }, 0],
    ["13º nunca", { type: "DECIMO_TERCEIRO", amount: 900, details: { gorjeta: 100 } }, 0],
  ])("%s", (_n, item, esperado) => {
    expect(gorjetaNoItemDaFolha(item)).toBe(esperado);
  });
});
