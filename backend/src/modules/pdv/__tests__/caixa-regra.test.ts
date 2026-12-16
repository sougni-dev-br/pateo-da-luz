import { describe, expect, test } from "vitest";

import { confereOProprio, recusaDaConferencia, sangriaPedeSenha } from "../caixa.regra.js";

const caixa = { modo: "FIXO" as const, responsavelId: "abriu", entreguePorId: "abriu" };

describe("quem confere o caixa", () => {
  test.each(["SEPARADO", "ABRIU_FECHA"] as const)("%s: quem entregou não confere", (regra) => {
    expect(recusaDaConferencia(regra, caixa, "abriu")).toMatch(/Quem entregou/);
    expect(confereOProprio(regra, caixa, "abriu")).toBe(false);
  });

  test("ABRIU_FECHA_E_CONFERE: quem abriu confere o próprio caixa", () => {
    expect(recusaDaConferencia("ABRIU_FECHA_E_CONFERE", caixa, "abriu")).toBeNull();
    expect(confereOProprio("ABRIU_FECHA_E_CONFERE", caixa, "abriu")).toBe(true);
  });

  test("ABRIU_FECHA_E_CONFERE: quem só entregou, sem ter aberto, continua sem conferir", () => {
    const entregueporOutro = { ...caixa, entreguePorId: "outro" };
    expect(recusaDaConferencia("ABRIU_FECHA_E_CONFERE", entregueporOutro, "outro")).toMatch(/Quem entregou/);
  });

  test("por pessoa: o responsável não confere o próprio, salvo quando a loja deixa", () => {
    const meu = { modo: "POR_PESSOA" as const, responsavelId: "ana", entreguePorId: "bia" };
    expect(recusaDaConferencia("ABRIU_FECHA", meu, "ana")).toMatch(/próprio caixa/);
    expect(recusaDaConferencia("ABRIU_FECHA_E_CONFERE", meu, "ana")).toBeNull();
  });

  test("outra pessoa confere em qualquer regra", () => {
    expect(recusaDaConferencia("SEPARADO", caixa, "outra")).toBeNull();
  });
});

describe("senha na sangria", () => {
  const regra = (senhaNaSangria: "NUNCA" | "ACIMA_DO_VALOR" | "SEMPRE") => ({ senhaNaSangria, sangriaSemSenhaAte: "100.00" });

  test("nunca e sempre ignoram o valor", () => {
    expect(sangriaPedeSenha(regra("NUNCA"), "9999.00")).toBe(false);
    expect(sangriaPedeSenha(regra("SEMPRE"), "0.01")).toBe(true);
  });

  test("acima do valor: até o limite passa, um centavo a mais pede", () => {
    expect(sangriaPedeSenha(regra("ACIMA_DO_VALOR"), "100.00")).toBe(false);
    expect(sangriaPedeSenha(regra("ACIMA_DO_VALOR"), "100.01")).toBe(true);
  });
});
