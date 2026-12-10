import { describe, expect, test } from "vitest";

import { normalizarTelefone } from "../telefone.js";

// Todos os números abaixo são fictícios (repositório público).
describe("normalizarTelefone", () => {
  test.each([
    ["11 90000-0001", "+5511900000001"],
    ["(11) 90000-0001", "+5511900000001"],
    ["11900000001", "+5511900000001"],
    ["011 90000-0001", "+5511900000001"],
    ["+55 (11) 90000-0001", "+5511900000001"],
    ["5511900000001", "+5511900000001"],
    ["11 3000-0001", "+551130000001"],
    ["551130000001", "+551130000001"],
    // DDD 55 (RS): sem DDI, os 11 dígitos continuam sendo DDD + número.
    ["55 90000-0001", "+5555900000001"],
    ["+351 910 000 001", "+351910000001"],
    ["00 351 910 000 001", "+351910000001"],
    // "(0)" é o zero de discagem nacional: não faz parte do número com código do país.
    ["+351 (0) 910 000 001", "+351910000001"],
    ["+55 (0) 11 90000-0001", "+5511900000001"],
    // Colado de contatos ou do WhatsApp vem com marcas invisíveis de direção.
    ["‪+55 11 90000-0001‬", "+5511900000001"],
  ])("%s vira %s", (entrada, esperado) => {
    expect(normalizarTelefone(entrada)).toEqual({ ok: true, telefone: esperado });
  });

  test.each([
    ["", /informe/i],
    ["   ", /informe/i],
    ["90000-0001", /DDD/],
    ["abc 11 90000-0001", /apenas números/i],
    ["11 9000-0001", /falta o 9/i],
    ["11 80000-0001", /celular/i],
    ["11 10000-001", /inválido/i],
    ["10 90000-0001", /DDD/],
    ["+55 90000-0001", /DDD/],
    ["+1234567", /inválido/i],
    ["+1234567890123456", /inválido/i],
    ["12345678901234", /\+/],
    ["11 90000-0001 / 11 90000-0002", /apenas números/i],
    ["1190000+0001", /apenas números/i],
  ])("recusa %j", (entrada, mensagem) => {
    const r = normalizarTelefone(entrada);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.erro).toMatch(mensagem);
  });
});
