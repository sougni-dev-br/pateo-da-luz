// A rotina Balcão abre uma venda ao entrar. Sair e entrar de novo não pode ir deixando comandas vazias para trás.
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { pdv, type ComandaNoMapa, type Mapa } from "../../../api/pdv";
import { MapaDeMesas } from "../MapaDeMesas";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: { mapa: vi.fn(), abrirComanda: vi.fn() },
}));
vi.mock("../useAoVivo", () => ({ useAoVivo: () => undefined }));
vi.mock("../MinhasPreferencias", () => {
  const recarregar = () => Promise.resolve();
  return { usePreferencias: () => ({ prefs: { mostrarMesasLivres: true }, lidas: true, recarregar }), DialogoDePreferencias: () => null };
});

const comanda = (itens: number) => ({ id: "c1", numero: 1, status: "ABERTA", pessoas: 1, abertaEm: "2026-01-05T12:00:00Z", pedidoId: "ped-1", total: "0.00", itens }) as ComandaNoMapa;
const mapa = (avulsas: ComandaNoMapa[]): Mapa => ({ mesas: [], avulsas });

function montar(anterior: string | null) {
  const aoAbrirConta = vi.fn();
  const balcao = { current: anterior };
  const aoTomarBalcao = vi.fn();
  render(<MapaDeMesas sessaoId="s1" podeVender aoAbrirConta={aoAbrirConta} abrirBalcao balcao={balcao} aoTomarBalcao={aoTomarBalcao} />);
  return { aoAbrirConta, aoTomarBalcao, balcao };
}

beforeEach(() => {
  vi.mocked(pdv.mapa).mockResolvedValue(mapa([]));
  vi.mocked(pdv.abrirComanda).mockResolvedValue({ id: "ped-novo" } as never);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("rotina Balcão", () => {
  test("abre uma venda de balcão e guarda qual foi", async () => {
    const { aoAbrirConta, aoTomarBalcao, balcao } = montar(null);
    await waitFor(() => expect(aoAbrirConta).toHaveBeenCalledWith("ped-novo"));
    expect(pdv.abrirComanda).toHaveBeenCalledTimes(1);
    expect(aoTomarBalcao).toHaveBeenCalled();
    expect(balcao.current).toBe("ped-novo");
  });

  test("retoma a venda de balcão que este aparelho deixou vazia", async () => {
    vi.mocked(pdv.mapa).mockResolvedValue(mapa([comanda(0)]));
    const { aoAbrirConta } = montar("ped-1");
    await waitFor(() => expect(aoAbrirConta).toHaveBeenCalledWith("ped-1"));
    expect(pdv.abrirComanda).not.toHaveBeenCalled();
  });

  test("com item lançado, ou aberta em outro aparelho, abre outra", async () => {
    vi.mocked(pdv.mapa).mockResolvedValue(mapa([comanda(2)]));
    montar("ped-1");
    await waitFor(() => expect(pdv.abrirComanda).toHaveBeenCalledTimes(1));
    cleanup();
    vi.mocked(pdv.mapa).mockResolvedValue(mapa([comanda(0)]));
    montar(null);
    await waitFor(() => expect(pdv.abrirComanda).toHaveBeenCalledTimes(2));
  });
});
