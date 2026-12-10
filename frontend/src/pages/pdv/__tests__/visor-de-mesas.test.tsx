// Na tela do teclado, as mesas ocupadas ficam à vista de um lado e o digitador do outro.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { pdv, type ComandaNoMapa, type Mapa, type MesaNoMapa } from "../../../api/pdv";
import { MapaDeMesas } from "../MapaDeMesas";
import { mensagemDe } from "../useAcao";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: { mapa: vi.fn(), abrirComanda: vi.fn() },
}));
vi.mock("../useAoVivo", () => ({ useAoVivo: () => undefined }));
vi.mock("../MinhasPreferencias", () => {
  const recarregar = () => Promise.resolve();
  return { usePreferencias: () => ({ prefs: { mostrarMesasLivres: true }, lidas: true, recarregar }), DialogoDePreferencias: () => null };
});

const comanda = (numero: number, pedidoId: string) =>
  ({ id: pedidoId, numero, status: "ABERTA", pessoas: 2, abertaEm: "2026-01-05T12:00:00Z", pedidoId, total: "10.00", itens: 1 }) as ComandaNoMapa;
const mesa = (numero: number, comandas: ComandaNoMapa[] = []) =>
  ({ id: `m${numero}`, numero, nome: null, capacidade: 4, status: comandas.length ? "OCUPADA" : "LIVRE", comandas }) as MesaNoMapa;

async function montar(mapa: Mapa) {
  vi.mocked(pdv.mapa).mockResolvedValue(mapa);
  const aoAbrirConta = vi.fn();
  render(<MapaDeMesas sessaoId="s1" podeVender aoAbrirConta={aoAbrirConta} />);
  await screen.findByRole("form", { name: "Abrir pelo número da mesa" });
  return { aoAbrirConta };
}
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("visor de mesas ocupadas", () => {
  test("mostra só as ocupadas, junto do teclado, e abre a conta ao toque", async () => {
    const { aoAbrirConta } = await montar({ mesas: [mesa(1), mesa(5, [comanda(1, "ped-5")])], avulsas: [] });
    const visor = screen.getByRole("region", { name: "Mesas ocupadas" });
    expect(within(visor).queryByRole("button", { name: /Mesa 1/ })).toBeNull();
    fireEvent.click(within(visor).getByRole("button", { name: /Mesa 5/ }));
    expect(aoAbrirConta).toHaveBeenCalledWith("ped-5");
  });

  test("as vendas de balcão abertas também aparecem", async () => {
    const { aoAbrirConta } = await montar({ mesas: [mesa(1)], avulsas: [comanda(17, "ped-b")] });
    const visor = screen.getByRole("region", { name: "Mesas ocupadas" });
    fireEvent.click(within(visor).getByRole("button", { name: /#17/ }));
    expect(aoAbrirConta).toHaveBeenCalledWith("ped-b");
  });

  test("sem nenhuma conta aberta, fica só o teclado no meio", async () => {
    await montar({ mesas: [mesa(1)], avulsas: [] });
    expect(screen.queryByRole("region", { name: "Mesas ocupadas" })).toBeNull();
  });
});

describe("sem rede", () => {
  test("o erro do navegador sai em português", () => {
    for (const texto of ["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource."]) {
      expect(mensagemDe(new TypeError(texto))).toMatch(/^Sem conexão com o servidor do PDV/);
    }
    expect(mensagemDe(new Error("A mesa já foi fechada."))).toBe("A mesa já foi fechada.");
  });
});
