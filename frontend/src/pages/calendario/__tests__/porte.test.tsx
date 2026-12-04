import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { CalendarView } from "../../../api/client";
import { SessionContext, type SessionContextValue } from "../../../context/SessionContext";

// Porte do buffet: marca da Escala comparada com a sugestão da previsão. Dados fictícios.
vi.mock("../../../api/client", () => ({ getCalendar: vi.fn() }));

import { getCalendar } from "../../../api/client";
import { Calendario } from "../Calendario";

const visao = (campos: Partial<CalendarView> = {}): CalendarView => ({
  inicio: "2026-11-29", fim: "2027-01-02", hoje: "2026-12-04",
  fontes: [{ camada: "eventos", estado: "ok" }, { camada: "folgas", estado: "ok" }],
  itens: [], alertas: [],
  previsao: [
    { data: "2026-12-10", almoco: 180, tamanho: "GRANDE", poucaBase: false },
    { data: "2026-12-11", almoco: 120, tamanho: "MEDIO", poucaBase: true },
  ],
  porte: [{ data: "2026-12-10", tamanho: "PEQUENO" }, { data: "2026-12-12", tamanho: "GRANDE" }],
  ...campos,
});

const abrir = (url = "/calendario?mes=2026-12") => render(
  <MemoryRouter initialEntries={[url]}>
    <SessionContext.Provider value={{ user: { id: "u1", role: "ADMIN" } } as unknown as SessionContextValue}>
      <Calendario />
    </SessionContext.Provider>
  </MemoryRouter>,
);
const celula = (rotulo: RegExp) => screen.findByRole("button", { name: rotulo }, { timeout: 8000 });
const gaveta = () => screen.findByRole("dialog", {}, { timeout: 8000 });

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.mocked(getCalendar).mockResolvedValue(visao());
});
afterEach(() => localStorage.clear());

describe("porte do buffet", () => {
  test("a célula mostra o porte marcado na Escala, também no rótulo", async () => {
    abrir();
    const dia = await celula(/^12 de dezembro.*buffet grande/);
    expect(within(dia).getByText("Buffet grande")).toBeInTheDocument();
    expect(within(await celula(/^11 de dezembro/)).queryByText(/^Buffet/)).not.toBeInTheDocument();
  });

  test("esconder camadas não esconde o porte", async () => {
    abrir();
    await celula(/^12 de dezembro/);
    fireEvent.click(screen.getByRole("button", { name: /Folgas e férias/ }));
    expect(within(await celula(/^12 de dezembro/)).getByText("Buffet grande")).toBeInTheDocument();
  });

  test("o dia mostra a marca, a sugestão e avisa quando divergem", async () => {
    abrir("/calendario?mes=2026-12&data=2026-12-10");
    const d = within(await gaveta());
    expect(d.getByText(/Buffet pequeno · marcado na Escala/)).toBeInTheDocument();
    expect(d.getByText(/Previsão de almoço: 180 · sugere buffet grande/)).toBeInTheDocument();
    expect(d.getByText("A Escala marca buffet pequeno, mas a previsão sugere grande.")).toBeInTheDocument();
    expect(d.getByRole("link", { name: /Abrir a Escala/ })).toHaveAttribute("href", "/rh/escala?mes=2026-12");
    expect(d.queryByText(/Nada marcado/)).not.toBeInTheDocument();
  });

  test("com previsão e sem marca, diz que falta marcar", async () => {
    abrir("/calendario?mes=2026-12&data=2026-12-11");
    const d = within(await gaveta());
    expect(d.getByText("A Escala ainda não tem o porte deste dia.")).toBeInTheDocument();
    expect(d.getByText(/sugere buffet médio \(pouca base\)/)).toBeInTheDocument();
  });

  test("sem acesso à Escala não afirma que falta marcar", async () => {
    vi.mocked(getCalendar).mockResolvedValue(visao({ porte: [], fontes: [{ camada: "eventos", estado: "ok" }, { camada: "folgas", estado: "sem_permissao" }] }));
    abrir("/calendario?mes=2026-12&data=2026-12-11");
    const d = within(await gaveta());
    expect(d.queryByText("A Escala ainda não tem o porte deste dia.")).not.toBeInTheDocument();
    expect(d.getByText(/Sem permissão para ver: Folgas e férias/)).toBeInTheDocument();
  });
});
