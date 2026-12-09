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
    ["combinado fora do período: integral 0 prevalece (a gorjeta do extrato não está no valor)", { type: "SALARIO", amount: 3500, details: { gorjeta: 500, gorjetaIntegral: 0 } }, 0],
    ["lista sem registro: vale a líquida, que é a que está no total a pagar", { type: "SALARIO", amount: 2109.42, details: { gorjeta: 889.42, gorjetaLiquida: 789.42 } }, 789.42],
    ["lista com líquida zero (só vales): nada dentro do item", { type: "SALARIO", amount: 1000, details: { gorjeta: 100, gorjetaLiquida: 0 } }, 0],
    ["rescisão parcelada: a parcela 1 abate a gorjeta toda, teto = total da rescisão", { type: "RESCISAO", amount: 1000, details: { gorjeta: 1800, installmentNumber: 1, installmentTotal: 3, netTotal: 3000 } }, 1800],
    ["rescisão parcelada: demais parcelas não trazem gorjeta", { type: "RESCISAO", amount: 1000, details: { installmentNumber: 2, installmentTotal: 3, netTotal: 3000 } }, 0],
    ["detalhe em formato estranho", { type: "SALARIO", amount: 1000, details: { gorjeta: "1.234,56" } }, 0],
    ["detalhe em lista", { type: "SALARIO", amount: 1000, details: [{ gorjeta: 5 }] }, 0],
    ["adiantamento nunca", { type: "ADIANTAMENTO", amount: 900, details: { gorjeta: 100 } }, 0],
    ["férias nunca (média de gorjeta é outra coisa)", { type: "FERIAS", amount: 900, details: { gorjeta: 100 } }, 0],
    ["13º nunca", { type: "DECIMO_TERCEIRO", amount: 900, details: { gorjeta: 100 } }, 0],
  ])("%s", (_n, item, esperado) => {
    expect(gorjetaNoItemDaFolha(item)).toBe(esperado);
  });
});
