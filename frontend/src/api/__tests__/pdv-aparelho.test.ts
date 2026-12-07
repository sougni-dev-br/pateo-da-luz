import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { aparelhoPdv, EVENTO_APARELHO_INVALIDO, EVENTO_IDENTIFICACAO_NECESSARIA, pdv, tokenDoAparelho, usarAparelho } from "../pdv";

// No aparelho pareado, as chamadas do PDV vão para /pdv-aparelho com o token do aparelho, nunca com a sessão do ERP.
const originalFetch = globalThis.fetch;
let chamadas: Array<{ url: string; init?: RequestInit }> = [];
const TOKEN_FICTICIO = `pdvap_${"a".repeat(64)}`;

function responder(status: number, corpo: unknown) {
  globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
    chamadas.push({ url, init });
    return new Response(JSON.stringify(corpo), { status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
}
const cabecalhos = (i: number) => new Headers(chamadas[i].init?.headers);

beforeEach(() => {
  chamadas = [];
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  usarAparelho(false);
  vi.restoreAllMocks();
});

describe("PDV no aparelho pareado", () => {
  test("parear guarda o token e as chamadas seguintes vão para /pdv-aparelho com Bearer", async () => {
    responder(201, { token: TOKEN_FICTICIO, terminal: { nome: "Salão" } });
    await aparelhoPdv.parear("ABCD-EF23", "PC do salão");
    expect(chamadas[0].url).toMatch(/\/pdv-aparelho\/parear$/);
    expect(tokenDoAparelho()).toBe(TOKEN_FICTICIO);

    usarAparelho(true);
    responder(200, { turno: null, sessao: null });
    await pdv.mapa();
    expect(chamadas[1].url).toMatch(/\/pdv-aparelho\/mapa$/);
    expect(cabecalhos(1).get("Authorization")).toBe(`Bearer ${TOKEN_FICTICIO}`);
    expect(cabecalhos(1).get("X-Pdv-Sessao")).toBeNull();
  });

  test("fora do aparelho, o PDV do ERP continua em /pdv sem o token", async () => {
    localStorage.setItem("pdv_aparelho_token", TOKEN_FICTICIO);
    responder(200, []);
    await pdv.mapa();
    expect(chamadas[0].url).toMatch(/\/pdv\/mapa$/);
    expect(cabecalhos(0).get("Authorization")).not.toBe(`Bearer ${TOKEN_FICTICIO}`);
  });

  test("401 de aparelho revogado e 428 sem identificação avisam a tela", async () => {
    usarAparelho(true);
    const revogado = vi.fn();
    const identificar = vi.fn();
    window.addEventListener(EVENTO_APARELHO_INVALIDO, revogado);
    window.addEventListener(EVENTO_IDENTIFICACAO_NECESSARIA, identificar);
    try {
      responder(401, { code: "APARELHO_INVALIDO", message: "revogado" });
      await expect(pdv.mapa()).rejects.toThrow("revogado");
      expect(revogado).toHaveBeenCalledTimes(1);

      responder(428, { code: "IDENTIFICACAO_NECESSARIA", message: "identifique-se" });
      await expect(pdv.mapa()).rejects.toThrow("identifique-se");
      expect(identificar).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener(EVENTO_APARELHO_INVALIDO, revogado);
      window.removeEventListener(EVENTO_IDENTIFICACAO_NECESSARIA, identificar);
    }
  });
});
