import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, test, vi } from "vitest";

import type { AgendaDay } from "../../../../api/client";
import { SessionContext, type SessionContextValue } from "../../../../context/SessionContext";

// Link direto no Painel de eventos (vindo do Calendário). Dados fictícios (repositório público).
vi.mock("../../../../api/client", () => ({
  getEventsAgenda: vi.fn(), getEventSeriesList: vi.fn(async () => []), saveOperationDay: vi.fn(),
  matchEventSeries: vi.fn(async () => []), getEventsOnPeriod: vi.fn(async () => []), launchEvents: vi.fn(),
}));
vi.mock("../FichaEvento", () => ({ FichaEvento: ({ seriesId }: { seriesId: string }) => <p>ficha da série {seriesId}</p> }));

import { getEventsAgenda } from "../../../../api/client";
import { PainelEventos } from "../PainelEventos";

const dia = (date: string): AgendaDay => ({ date, eventos: [], previsao: null, realizado: null, escala: null, buffetCobrado: null, modalidadePdv: null, decisao: null });
const Endereco = () => <output data-testid="url">{useLocation().search}</output>;
const abrir = (url: string) => render(
  <MemoryRouter initialEntries={[url]}>
    <SessionContext.Provider value={{ user: { id: "u1", role: "ADMIN" } } as unknown as SessionContextValue}>
      <PainelEventos />
      <Endereco />
    </SessionContext.Provider>
  </MemoryRouter>,
);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getEventsAgenda).mockResolvedValue({ dias: [{ ...dia("2027-03-15"), escala: "MEDIO" }], limites: { smallMaxLunch: 80, largeMinLunch: 150, lunchCapacity: null } });
});

describe("link direto", () => {
  test("?data abre o mês e o dia, uma vez só, e limpa o endereço", async () => {
    abrir("/operacao/eventos?data=2027-03-15");
    const painel = await screen.findByRole("dialog");
    expect(painel).toHaveTextContent("15/03/2027");
    expect(getEventsAgenda).toHaveBeenCalledWith(2027, 3);
    expect(screen.getByTestId("url")).toHaveTextContent("");
    // O Radix só atende o Esc depois de registrar a camada num efeito; com a máquina carregada a
    // primeira tecla chega antes disso e se perde, então é preciso apertar de novo.
    await waitFor(() => {
      fireEvent.keyDown(painel, { key: "Escape" });
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(getEventsAgenda).toHaveBeenCalledTimes(1);
  });

  test("mudar de mês antes da resposta desiste do dia pedido", async () => {
    let responder: () => void = () => {};
    const marco = { dias: [{ ...dia("2027-03-15"), escala: "MEDIO" as const }], limites: { smallMaxLunch: 80, largeMinLunch: 150, lunchCapacity: null } };
    vi.mocked(getEventsAgenda).mockImplementationOnce(() => new Promise((ok) => { responder = () => ok(marco); }));
    abrir("/operacao/eventos?data=2027-03-15");
    fireEvent.click(screen.getByRole("button", { name: "Próximo mês" }));
    responder();
    fireEvent.click(screen.getByRole("button", { name: "Mês anterior" }));
    expect(await screen.findByRole("button", { name: "Abrir o dia 15/03/2027" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("?serie abre a ficha do evento", async () => {
    abrir("/operacao/eventos?serie=s9");
    expect(await screen.findByText("ficha da série s9")).toBeInTheDocument();
  });

  test.each(["?data=2027-02-30", "?data=ontem"])("endereço inválido (%s) abre a agenda normal", async (query) => {
    abrir(`/operacao/eventos${query}`);
    await waitFor(() => expect(getEventsAgenda).toHaveBeenCalled());
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
