import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { pdv } from "../pdv";

// O servidor exige a sessão do terminal (X-Pdv-Sessao) em toda escrita de atendimento.
const originalFetch = globalThis.fetch;
let chamadas: Array<{ url: string; init?: RequestInit }> = [];

function responder(corpo: unknown) {
  globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
    chamadas.push({ url, init });
    return new Response(JSON.stringify(corpo), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
}

const cabecalho = (i: number) => new Headers(chamadas[i].init?.headers).get("X-Pdv-Sessao");

beforeEach(() => {
  chamadas = [];
  sessionStorage.clear();
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe("sessão do terminal nas chamadas do PDV", () => {
  test("abrir sessão guarda o id e as escritas seguintes levam o cabeçalho", async () => {
    responder({ id: "sessao-1" });
    await pdv.abrirSessao("terminal-1");
    expect(cabecalho(0)).toBeNull();

    responder({ id: "pedido-1" });
    await pdv.pedirConta("comanda-1");
    expect(cabecalho(1)).toBe("sessao-1");
    const corpo = JSON.parse(String(chamadas[1].init?.body));
    expect(corpo.clientId).toMatch(/^[0-9a-f-]{36}$/);
  });

  test("o estado devolve a sessão desta aba; sem sessão, o cabeçalho some", async () => {
    responder({ sessao: { id: "sessao-2" } });
    await pdv.estado();
    responder({ sessao: null });
    await pdv.estado();
    expect(cabecalho(1)).toBe("sessao-2");
    responder({});
    await pdv.enviar("pedido-1", ["item-1"]);
    expect(cabecalho(2)).toBeNull();
  });

  test("pré-conta vai por POST, com clientId e pessoas no corpo", async () => {
    responder({});
    await pdv.preConta("pedido-1", 3);
    expect(chamadas[0].init?.method).toBe("POST");
    expect(JSON.parse(String(chamadas[0].init?.body))).toMatchObject({ pessoas: 3 });
  });
});
