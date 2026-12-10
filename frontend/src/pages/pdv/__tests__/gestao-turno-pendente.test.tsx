// Vendas encerradas e nenhum turno novo: a gestão do aparelho ainda precisa deixar contar e conferir o caixa.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, test, vi } from "vitest";

import { pdv } from "../../../api/pdv";
import { GestaoNoAparelho } from "../GestaoNoAparelho";

vi.mock("../TurnoDoCaixa", () => ({
  TurnoDoCaixa: ({ aoMudar }: { aoMudar?: () => void }) => <><p>conferência do turno</p><button onClick={aoMudar}>conferir caixa</button></>,
}));
vi.mock("../Pdv", () => ({ AberturaDoTurno: () => <p>abrir turno</p> }));
vi.mock("../useEuNoPdv", () => ({ useEuNoPdv: () => ({ pode: () => true, carregando: false }) }));

const turno = { id: "t1", numero: 1, dataOperacional: "2026-01-05" };

async function entrar(estado: object) {
  vi.spyOn(pdv, "eu").mockResolvedValue({} as never);
  vi.spyOn(pdv, "estado").mockResolvedValue({ turno: null, turnosEmConferencia: [], turnosFechados: [], ...estado } as never);
  render(<MemoryRouter><GestaoNoAparelho gestores={[{ id: "g1", nome: "Gerente" }]} aoSair={() => undefined} /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: /Gerente/ }));
  for (let i = 0; i < 6; i += 1) fireEvent.click(await screen.findByRole("button", { name: "1" }));
  fireEvent.click(screen.getByRole("button", { name: "Entrar na gestão" }));
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("gestão sem turno aberto", () => {
  test("com caixa por conferir, mostra a conferência junto da abertura", async () => {
    await entrar({ turnosEmConferencia: [turno] });
    expect(await screen.findByText("conferência do turno")).toBeTruthy();
    expect(screen.getByText("abrir turno")).toBeTruthy();
  });

  test("com turno fechado, a abertura fica limpa e o fechamento anterior está a um toque", async () => {
    await entrar({ turnosFechados: [turno] });
    expect(await screen.findByText("abrir turno")).toBeTruthy();
    expect(screen.queryByText("conferência do turno")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Imprimir fechamento anterior" }));
    expect(screen.getByText("conferência do turno")).toBeTruthy();
  });

  test("conferido o último caixa, o estado é relido e a conferência continua na tela", async () => {
    await entrar({ turnosEmConferencia: [turno] });
    await screen.findByRole("button", { name: "conferir caixa" });
    vi.mocked(pdv.estado).mockResolvedValue({ turno: null, turnosEmConferencia: [], turnosFechados: [turno] } as never);
    const antes = vi.mocked(pdv.estado).mock.calls.length;
    fireEvent.click(await screen.findByRole("button", { name: "conferir caixa" }));
    await vi.waitFor(() => expect(vi.mocked(pdv.estado).mock.calls.length).toBeGreaterThan(antes));
    expect(screen.getByText("conferência do turno")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Imprimir fechamento anterior" })).toBeNull();
  });

  test("sem nada pendente, só a abertura", async () => {
    await entrar({});
    expect(await screen.findByText("abrir turno")).toBeTruthy();
    expect(screen.queryByText("conferência do turno")).toBeNull();
  });
});
