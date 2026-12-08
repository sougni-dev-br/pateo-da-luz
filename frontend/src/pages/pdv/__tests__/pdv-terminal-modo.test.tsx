// A1 (h): o modo aparelho vale só enquanto /pdv-terminal está aberta. Na mesma aba, depois dela, o PDV e o fiscal do
// ERP voltam a chamar /pdv, com o login do ERP.
import { act, render } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { pdv } from "../../../api/pdv";
import { pdvFiscal } from "../../../api/pdvFiscal";
import PdvTerminal from "../PdvTerminal";

const originalFetch = globalThis.fetch;
const TOKEN_FICTICIO = `pdvap_${"b".repeat(64)}`;
let urls: string[] = [];
const ultima = (n = 1) => urls[urls.length - n];
const doErp = (url: string) => /\/pdv\//.test(url) && !url.includes("pdv-aparelho");

function responderVazio() {
  globalThis.fetch = vi.fn(async (url: string) => {
    urls.push(String(url));
    return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
}

beforeEach(() => {
  urls = [];
  localStorage.clear();
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  localStorage.clear();
  vi.restoreAllMocks();
});

test("com a tela do terminal aberta, o PDV vai para /pdv-aparelho; depois de fechá-la, o fiscal do ERP vai para /pdv", async () => {
  responderVazio();
  // Sem token: a tela de pareamento, que não chama o servidor sozinha.
  const tela = render(<PdvTerminal />);
  await pdv.mapa().catch(() => undefined);
  expect(ultima()).toMatch(/\/pdv-aparelho\/mapa$/);

  tela.unmount();
  await pdvFiscal.cadastros().catch(() => undefined);
  await pdv.mapa().catch(() => undefined);
  expect(ultima(2)).toMatch(/\/pdv\/fiscal\/cadastros$/);
  expect(ultima()).toMatch(/\/pdv\/mapa$/);
  expect(doErp(ultima(2)) && doErp(ultima())).toBe(true);
});

test("aparelho pareado, em StrictMode: nenhuma chamada das telas filhas vai para o /pdv do ERP", async () => {
  localStorage.setItem("pdv_aparelho_token", TOKEN_FICTICIO);
  // As respostas não chegam: só importa para onde as chamadas foram.
  globalThis.fetch = vi.fn((url: string) => {
    urls.push(String(url));
    return new Promise<Response>(() => undefined);
  }) as typeof fetch;
  const tela = render(<StrictMode><PdvTerminal /></StrictMode>);
  await act(async () => { await Promise.resolve(); });
  expect(urls.length).toBeGreaterThan(0);
  expect(urls.filter(doErp)).toEqual([]);
  tela.unmount();
});
