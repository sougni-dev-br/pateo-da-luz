import { randomBytes } from "node:crypto";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { ChaveMestraAusente, chaveMestraConfigurada, cifrar, decifrar } from "../cifra.js";

const LUGAR = { tabela: "FiscalEmitente", id: "unico", campo: "cscHomologacao" };

describe("cifra dos segredos fiscais", () => {
  const antes = process.env.FISCAL_CHAVE_MESTRA;
  beforeEach(() => { process.env.FISCAL_CHAVE_MESTRA = randomBytes(32).toString("base64"); });
  afterEach(() => {
    if (antes === undefined) delete process.env.FISCAL_CHAVE_MESTRA;
    else process.env.FISCAL_CHAVE_MESTRA = antes;
  });

  test("ida e volta, com IV novo a cada cifra", () => {
    const a = cifrar("segredo-ficticio", LUGAR);
    const b = cifrar("segredo-ficticio", LUGAR);
    expect(a).not.toBe(b);
    expect(a).toMatch(/^v1\.[0-9a-f]{8}\.[^.]+\.[^.]+\.[^.]+$/);
    expect(decifrar(a, LUGAR).toString()).toBe("segredo-ficticio");
    expect(decifrar(cifrar(Buffer.from([0, 1, 2, 255]), LUGAR), LUGAR)).toEqual(Buffer.from([0, 1, 2, 255]));
  });

  test("outro lugar (AAD), envelope adulterado ou chave trocada não decifram", () => {
    const envelope = cifrar("segredo-ficticio", LUGAR);
    expect(() => decifrar(envelope, { ...LUGAR, id: "outro" })).toThrow();
    const partes = envelope.split(".");
    const dados = Buffer.from(partes[4], "base64");
    dados[0] ^= 1;
    expect(() => decifrar([...partes.slice(0, 4), dados.toString("base64")].join("."), LUGAR)).toThrow();
    expect(() => decifrar("v2.x.y.z.w", LUGAR)).toThrow(/formato/);
    process.env.FISCAL_CHAVE_MESTRA = randomBytes(32).toString("base64");
    expect(() => decifrar(envelope, LUGAR)).toThrow(ChaveMestraAusente);
  });

  test("chave ausente ou de tamanho errado é recusada com o motivo", () => {
    delete process.env.FISCAL_CHAVE_MESTRA;
    expect(chaveMestraConfigurada()).toBe(false);
    expect(() => cifrar("x", LUGAR)).toThrow(/não está configurada/);
    process.env.FISCAL_CHAVE_MESTRA = randomBytes(16).toString("base64");
    expect(chaveMestraConfigurada()).toBe(false);
    expect(() => cifrar("x", LUGAR)).toThrow(/32 bytes/);
  });
});
