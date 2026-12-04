import { describe, expect, test } from "vitest";
import { primeiroNome, saudacaoDoHorario } from "../saudacao";

const as = (hora: number, minuto = 0) => new Date(2026, 11, 4, hora, minuto);

describe("saudacaoDoHorario", () => {
  test.each([
    [5, 0, "Bom dia"],
    [11, 59, "Bom dia"],
    [12, 0, "Boa tarde"],
    [17, 59, "Boa tarde"],
    [18, 0, "Boa noite"],
    [0, 0, "Boa noite"],
    [4, 59, "Boa noite"]
  ])("às %i:%i diz %s", (hora, minuto, esperado) => {
    expect(saudacaoDoHorario(as(hora, minuto))).toBe(esperado);
  });
});

describe("primeiroNome", () => {
  test("usa só o primeiro nome", () => {
    expect(primeiroNome("Maria Aparecida da Silva")).toBe("Maria");
  });

  test("arruma nome cadastrado todo em maiúsculas ou minúsculas", () => {
    expect(primeiroNome("JOÃO SOUZA")).toBe("João");
    expect(primeiroNome("  ana  ")).toBe("Ana");
  });

  test("preserva grafia mista", () => {
    expect(primeiroNome("McArthur Lima")).toBe("McArthur");
  });

  test("devolve vazio quando não há nome", () => {
    expect(primeiroNome("   ")).toBe("");
  });
});
