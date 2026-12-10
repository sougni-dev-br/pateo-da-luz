// O que a casa usa (mesa, comanda numerada, balcão) decide o que aparece no menu e na tela de lançamento.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { pdv, type ComandaNoMapa, type EuDoAparelho, type Mapa, type MesaNoMapa, type ModosDeVenda } from "../../../api/pdv";
import { MapaDeMesas } from "../MapaDeMesas";
import { MenuDoAparelho } from "../MenuDoAparelho";
import { ondeEsta } from "../ondeEsta";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: { mapa: vi.fn(), abrirComanda: vi.fn() },
}));
vi.mock("../useAoVivo", () => ({ useAoVivo: () => undefined }));
vi.mock("../MinhasPreferencias", () => {
  const recarregar = () => Promise.resolve();
  return { usePreferencias: () => ({ prefs: { mostrarMesasLivres: true }, lidas: true, recarregar }), DialogoDePreferencias: () => null };
});

const modos = (extra: Partial<ModosDeVenda> = {}): ModosDeVenda =>
  ({ usaMesas: true, usaComandas: false, usaBalcao: true, comandaDe: 1, comandaAte: 300, ...extra });
const comanda = (numero: number, pedidoId: string) =>
  ({ id: pedidoId, numero, status: "ABERTA", pessoas: 1, abertaEm: "2026-01-05T12:00:00Z", pedidoId, total: "10.00", itens: 1 }) as ComandaNoMapa;
const mesa = (numero: number) => ({ id: `m${numero}`, numero, nome: null, capacidade: 4, status: "LIVRE", comandas: [] }) as MesaNoMapa;

async function montar(extra: Partial<Mapa>) {
  vi.mocked(pdv.mapa).mockResolvedValue({ mesas: [mesa(1)], avulsas: [], cartoes: [], modos: modos(), ...extra });
  vi.mocked(pdv.abrirComanda).mockResolvedValue({ id: "novo" } as never);
  const aoAbrirConta = vi.fn();
  render(<MapaDeMesas sessaoId="s1" podeVender aoAbrirConta={aoAbrirConta} />);
  await screen.findByRole("region", { name: "Abrir conta" });
  return { aoAbrirConta };
}
const digitar = (rotulo: string, numero: string) => {
  const campo = screen.getByLabelText(rotulo);
  fireEvent.change(campo, { target: { value: numero } });
  fireEvent.submit(campo.closest("form")!);
};
afterEach(() => { cleanup(); vi.clearAllMocks(); localStorage.clear(); });

describe("só comanda numerada", () => {
  test("digita o número do cartão e abre a comanda", async () => {
    await montar({ modos: modos({ usaMesas: false, usaComandas: true, usaBalcao: false }) });
    expect(screen.queryByRole("button", { name: /Balcão|Ver mesas/ })).toBeNull();
    digitar("Comanda nº", "27");
    expect(pdv.abrirComanda).toHaveBeenCalledWith(expect.objectContaining({ cartao: 27, mesaId: undefined, sessaoId: "s1" }));
  });

  test("a comanda já aberta é retomada, sem abrir outra", async () => {
    const { aoAbrirConta } = await montar({ cartoes: [comanda(27, "ped-27")], modos: modos({ usaComandas: true }) });
    fireEvent.click(screen.getByRole("button", { name: "Comanda" }));
    digitar("Comanda nº", "27");
    expect(aoAbrirConta).toHaveBeenCalledWith("ped-27");
    expect(pdv.abrirComanda).not.toHaveBeenCalled();
  });

  test("fora da numeração da casa, avisa e não abre", async () => {
    await montar({ modos: modos({ usaMesas: false, usaComandas: true, comandaAte: 100 }) });
    digitar("Comanda nº", "150");
    expect(screen.getByText("As comandas vão de 1 a 100.")).toBeTruthy();
    expect(pdv.abrirComanda).not.toHaveBeenCalled();
  });
});

describe("mesa e comanda juntas", () => {
  test("o teclado troca entre as duas e o visor mostra as comandas abertas", async () => {
    const { aoAbrirConta } = await montar({ cartoes: [comanda(8, "ped-8")], modos: modos({ usaComandas: true }) });
    expect(screen.getByLabelText("Mesa nº")).toBeTruthy();
    const visor = screen.getByRole("region", { name: "Contas abertas" });
    fireEvent.click(within(visor).getByRole("button", { name: /#8/ }));
    expect(aoAbrirConta).toHaveBeenCalledWith("ped-8");
  });
});

describe("só balcão", () => {
  test("não há número para digitar, só a venda de balcão", async () => {
    await montar({ modos: modos({ usaMesas: false }) });
    expect(screen.queryByRole("form")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Balcão" }));
    expect(pdv.abrirComanda).toHaveBeenCalled();
  });
});

describe("rotina Balcão numa casa que passou a usar só o balcão", () => {
  const entrar = async (extra: Partial<Mapa>) => {
    vi.mocked(pdv.mapa).mockResolvedValue({ mesas: [mesa(1)], avulsas: [], cartoes: [], modos: modos({ usaMesas: false }), ...extra });
    vi.mocked(pdv.abrirComanda).mockResolvedValue({ id: "novo" } as never);
    render(<MapaDeMesas sessaoId="s1" podeVender aoAbrirConta={() => undefined} abrirBalcao />);
    await screen.findByRole("region", { name: "Abrir conta" });
  };

  test("com conta antiga aberta, mostra a conta em vez de abrir outra venda", async () => {
    await entrar({ cartoes: [comanda(8, "ped-8")] });
    expect(screen.getByRole("button", { name: /#8/ })).toBeTruthy();
    expect(pdv.abrirComanda).not.toHaveBeenCalled();
  });

  test("sem conta antiga, abre a venda direto", async () => {
    await entrar({});
    expect(pdv.abrirComanda).toHaveBeenCalled();
  });
});

describe("menu do aparelho", () => {
  const eu = (m: ModosDeVenda) => ({
    aparelho: { id: "a", nome: "PC" }, terminal: { id: "t", nome: "Salão", modo: "COMPARTILHADO", janelaSegundos: 90 },
    turnoAberto: true, ocupado: null, identificacao: null, pessoas: [], gestores: [], modos: m,
  }) as EuDoAparelho;
  const botoes = (m: ModosDeVenda) => {
    render(<MenuDoAparelho eu={eu(m)} aoEscolher={() => undefined} aoAtualizar={() => undefined} />);
    return within(screen.getByRole("region", { name: "Venda" })).getAllByRole("button").map((b) => b.textContent);
  };

  test("mostra só o que a casa usa", () => {
    expect(botoes(modos())).toEqual(["Mesa", "Balcão"]);
    cleanup();
    expect(botoes(modos({ usaMesas: false, usaComandas: true, usaBalcao: false }))).toEqual(["Comanda"]);
    cleanup();
    expect(botoes(modos({ usaComandas: true }))).toEqual(["Mesa e comanda", "Balcão"]);
  });
});

test("onde a conta está", () => {
  expect(ondeEsta({ mesa: 4, numero: 4 })).toBe("Mesa 4");
  expect(ondeEsta({ mesa: null, cartao: 27, numero: 27 })).toBe("Comanda 27");
  expect(ondeEsta({ mesa: null, cartao: null, numero: 7 })).toBe("Balcão · nº 7");
});
