// Chamada da lousa sem login, para a TV. Não usa o `request` do sistema: um 401 ali recarrega a
// página e mexe na sessão de quem estiver logado no mesmo navegador.
import { API_BASE_URL, type CalendarBoard } from "../../../api/client";
import { recarregarSeOSiteResponder } from "./recarregarComSite";
import type { BuscarLousa } from "./useLousa";

export const codigoDoEndereco = (hash: string) => /^#([A-Za-z0-9_-]{43})$/.exec(hash)?.[1] ?? null;

export const buscarComCodigo = (codigo: string): BuscarLousa => async (visao, sinal) => {
  const resposta = await fetch(`${API_BASE_URL}/public/calendario/lousa?visao=${visao}`, {
    headers: { "x-lousa-codigo": codigo }, signal: sinal, cache: "no-store", credentials: "omit",
  });
  if (!resposta.ok) throw Object.assign(new Error(`A lousa respondeu ${resposta.status}.`), { status: resposta.status });
  return await resposta.json() as CalendarBoard;
};

const UM_DIA_MS = 24 * 60 * 60_000;

/** A TV fica ligada semanas: uma vez por dia, depois de uma resposta boa, recarrega para pegar a versão nova. */
export function recarregandoUmaVezPorDia(buscar: BuscarLousa, recarregar: () => unknown = () => recarregarSeOSiteResponder()): BuscarLousa {
  const aberta = Date.now();
  return async (visao, sinal) => {
    const dados = await buscar(visao, sinal);
    if (Date.now() - aberta >= UM_DIA_MS) void recarregar();
    return dados;
  };
}
