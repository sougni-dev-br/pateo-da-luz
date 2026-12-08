import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { pdvFiscal } from "../pdvFiscal";
import { aparelhoPdv, EVENTO_APARELHO_INVALIDO, EVENTO_GESTOR_NEGADO, EVENTO_IDENTIFICACAO_NECESSARIA, pdv, tokenDoAparelho, usarAparelho, usarGestor } from "../pdv";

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
  usarGestor(null);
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

describe("A1 (f) gestão no aparelho", () => {
  test("com o gestor, as chamadas do PDV vão para /pdv-aparelho/gestao com nome e senha; a grade não", async () => {
    localStorage.setItem("pdv_aparelho_token", TOKEN_FICTICIO);
    usarAparelho(true);
    usarGestor({ id: "pessoa-gestora", senha: "482915" });
    responder(200, []);
    await pdv.pessoasDoPdv();
    expect(chamadas[0].url).toMatch(/\/pdv-aparelho\/gestao\/cadastros\/pessoas$/);
    expect(cabecalhos(0).get("X-Pdv-Gestor")).toBe("pessoa-gestora");
    expect(cabecalhos(0).get("X-Pdv-Gestor-Senha")).toBe("482915");
    expect(cabecalhos(0).get("Authorization")).toBe(`Bearer ${TOKEN_FICTICIO}`);

    await aparelhoPdv.eu();
    expect(chamadas[1].url).toMatch(/\/pdv-aparelho\/eu$/);
    expect(cabecalhos(1).get("X-Pdv-Gestor-Senha")).toBeNull();

    usarGestor(null);
    await pdv.mapa();
    expect(chamadas[2].url).toMatch(/\/pdv-aparelho\/mapa$/);
    expect(cabecalhos(2).get("X-Pdv-Gestor")).toBeNull();
  });

  test("senha do gestor recusada avisa a tela para sair da gestão; o 428 da gestão não pede identificação", async () => {
    usarAparelho(true);
    usarGestor({ id: "pessoa-gestora", senha: "000000" });
    const negado = vi.fn();
    const identificar = vi.fn();
    window.addEventListener(EVENTO_GESTOR_NEGADO, negado);
    window.addEventListener(EVENTO_IDENTIFICACAO_NECESSARIA, identificar);
    try {
      responder(403, { code: "GESTOR_NEGADO", message: "Senha do PDV inválida." });
      await expect(pdv.cadastros()).rejects.toThrow("Senha do PDV inválida.");
      expect(negado).toHaveBeenCalledTimes(1);
      responder(428, { message: "x" });
      await expect(pdv.cadastros()).rejects.toThrow();
      expect(identificar).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener(EVENTO_GESTOR_NEGADO, negado);
      window.removeEventListener(EVENTO_IDENTIFICACAO_NECESSARIA, identificar);
    }
  });

  test("código de cadastro de senha: pelo aparelho, sem gestor; o gerar vai para a rota da pessoa", async () => {
    usarAparelho(true);
    usarGestor({ id: "pessoa-gestora", senha: "482915" });
    responder(200, { ok: true, nome: "Pessoa fictícia" });
    await aparelhoPdv.usarCodigoSenha("pessoa-1", "ABCD-EF23", "583920");
    expect(chamadas[0].url).toMatch(/\/pdv-aparelho\/codigo-senha$/);
    expect(cabecalhos(0).get("X-Pdv-Gestor")).toBeNull();
    expect(JSON.parse(String(chamadas[0].init?.body))).toEqual({ pessoaId: "pessoa-1", codigo: "ABCD-EF23", senha: "583920" });
    await pdv.gerarCodigoSenha("pessoa-1");
    expect(chamadas[1].url).toMatch(/\/pdv-aparelho\/gestao\/cadastros\/pessoas\/pessoa-1\/codigo-senha$/);
  });
});

describe("A1 (h) fiscal na gestão do aparelho", () => {
  test("com o gestor, o fiscal vai para /pdv-aparelho/gestao/fiscal com nome e senha; no ERP, continua em /pdv/fiscal", async () => {
    localStorage.setItem("pdv_aparelho_token", TOKEN_FICTICIO);
    usarAparelho(true);
    usarGestor({ id: "pessoa-gestora", senha: "482915" });
    responder(200, { emitirNfce: false });
    await pdvFiscal.ligarEmissao(false);
    expect(chamadas[0].url).toMatch(/\/pdv-aparelho\/gestao\/fiscal\/emissao$/);
    expect(chamadas[0].init?.method).toBe("PUT");
    expect(cabecalhos(0).get("X-Pdv-Gestor")).toBe("pessoa-gestora");
    expect(cabecalhos(0).get("Authorization")).toBe(`Bearer ${TOKEN_FICTICIO}`);

    usarGestor(null);
    usarAparelho(false);
    await pdvFiscal.cadastros();
    expect(chamadas[1].url).toMatch(/\/pdv\/fiscal\/cadastros$/);
    expect(chamadas[1].url).not.toMatch(/pdv-aparelho/);
    expect(cabecalhos(1).get("X-Pdv-Gestor")).toBeNull();
  });
});
