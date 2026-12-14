import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, test, vi } from "vitest";

import { pdv, type EstadoPdv } from "../../../api/pdv";
import { Pdv } from "../Pdv";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: { estado: vi.fn(), mapa: vi.fn(), preferencias: vi.fn(), encerrarSessao: vi.fn() },
  ouvirMudancas: () => () => {},
}));
vi.mock("../useEuNoPdv", () => ({
  useEuNoPdv: () => ({ erro: null, carregando: false, recarregar: vi.fn(), pode: () => true }),
}));

afterEach(() => vi.clearAllMocks());

const estado = {
  turno: { id: "t1", numero: 2 }, sessao: { id: "s1", terminal: { nome: "Caixa principal" } }, configuracao: {},
} as unknown as EstadoPdv;

describe("tela de venda", () => {
  test("tela cheia com o digitador; os atalhos ficam no menu, que fecha ao tocar fora e com Esc", async () => {
    vi.mocked(pdv.estado).mockResolvedValue(estado);
    vi.mocked(pdv.mapa).mockResolvedValue({ mesas: [], avulsas: [] } as never);
    vi.mocked(pdv.preferencias).mockResolvedValue({ mostrarMesasLivres: true, permanecerNaMesa: true, exibirPosicaoNaMesa: false });
    render(<MemoryRouter><Pdv /></MemoryRouter>);
    await screen.findByText("Caixa principal");
    expect(document.querySelector(".pdv-venda")).not.toBeNull();
    const menu = screen.getByText("Menu").closest("details")!;
    expect(menu.open).toBe(false);
    fireEvent.click(screen.getByLabelText("Menu do PDV"));
    await waitFor(() => expect(menu.open).toBe(true));
    expect(screen.getByRole("link", { name: /Turno do caixa/ })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(menu.open).toBe(false);
    menu.open = true;
    fireEvent.pointerDown(document.body);
    expect(menu.open).toBe(false);
  });
});
