import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { CalendarItem, CalendarView } from "../../../api/client";
import { SessionContext, type SessionContextValue } from "../../../context/SessionContext";

// Tela do Calendário. Dados fictícios (repositório público).
vi.mock("../../../api/client", () => ({ getCalendar: vi.fn() }));

import { getCalendar } from "../../../api/client";
import { Calendario } from "../Calendario";

const item = (campos: Partial<CalendarItem> & { id: string; titulo: string }): CalendarItem => ({
  origem: "anotacoes", tipo: "anotacao", inicio: "2026-12-10", fim: "2026-12-10", diaInteiro: true, turno: "DIA_TODO",
  ambiente: null, pessoas: null, status: null, cor: "#2F5F98", prioridade: "NORMAL", linkOrigem: null, sensivel: false, ...campos,
});
const visao = (campos: Partial<CalendarView> = {}): CalendarView => ({
  inicio: "2026-11-29", fim: "2027-01-02", hoje: "2026-12-04",
  fontes: [
    { camada: "anotacoes", estado: "ok" }, { camada: "datas", estado: "ok" }, { camada: "eventos", estado: "ok" },
    { camada: "folgas", estado: "sem_permissao", motivo: "Você não tem permissão para ver esta informação." },
    { camada: "reservas", estado: "indisponivel", motivo: "O módulo ainda não está disponível." },
  ],
  itens: [
    item({ id: "natal", titulo: "Natal", origem: "datas", tipo: "feriado", inicio: "2026-12-25", fim: "2026-12-25" }),
    item({ id: "n1", titulo: "Entrega de bebidas", inicio: "2026-12-10T09:00", diaInteiro: false, turno: "ALMOCO" }),
    item({ id: "e1", titulo: "Feira Exemplo", origem: "eventos", tipo: "evento_externo", linkOrigem: "/operacao/eventos?data=2026-12-10" }),
    item({ id: "n2", titulo: "Terceira", turno: "JANTAR" }),
    item({ id: "n3", titulo: "Quarta" }),
  ],
  previsao: [{ data: "2026-12-10", almoco: 120, tamanho: "MEDIO", poucaBase: false }],
  alertas: [{ data: "2026-12-10", tipo: "dia_fechado_com_evento", gravidade: "info", mensagem: "Há evento num dia fechado.", itens: ["e1"] }],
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

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-04T12:00:00"));
  vi.mocked(getCalendar).mockResolvedValue(visao());
});
afterEach(() => vi.useRealTimers());

describe("mês", () => {
  test("pede a grade inteira e mostra até 3 itens por dia, com o resto contado", async () => {
    abrir();
    const dia = await celula(/^10 de dezembro/);
    expect(getCalendar).toHaveBeenCalledWith("2026-11-29", "2027-01-02", expect.anything());
    expect(within(dia).getByText("+1")).toBeInTheDocument();
    expect(within(dia).getByText(/120/)).toBeInTheDocument();
    expect(dia.getAttribute("aria-label")).toMatch(/4 itens.*1 alerta/);
    expect(within(await celula(/^25 de dezembro/)).getByText("Natal")).toBeInTheDocument();
  });

  test("marca hoje e esmaece o passado", async () => {
    abrir();
    expect((await celula(/^4 de dezembro/)).getAttribute("aria-current")).toBe("date");
    expect((await celula(/^3 de dezembro/)).className).toContain("cal-passado");
  });

  test("sem mês na URL abre o mês atual; mês inválido também", async () => {
    abrir("/calendario?mes=2026-99");
    await celula(/^4 de dezembro/);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Dezembro 2026");
  });

  test("avança o mês e busca de novo", async () => {
    abrir();
    await celula(/^10 de dezembro/);
    vi.mocked(getCalendar).mockResolvedValue(visao({ inicio: "2026-12-27", fim: "2027-02-06", itens: [], alertas: [], previsao: [] }));
    fireEvent.click(screen.getByRole("button", { name: "Próximo mês" }));
    await waitFor(() => expect(getCalendar).toHaveBeenLastCalledWith("2026-12-27", "2027-02-06", expect.anything()));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Janeiro 2027");
  });

  test("falha mostra o erro e permite tentar de novo", async () => {
    vi.mocked(getCalendar).mockRejectedValueOnce(new Error("Sem conexão."));
    abrir();
    expect(await screen.findByRole("alert")).toHaveTextContent("Sem conexão.");
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await celula(/^10 de dezembro/);
  });
});

describe("camadas", () => {
  test("explica o que não aparece, sem botão para essas camadas", async () => {
    abrir();
    await celula(/^10 de dezembro/);
    expect(screen.getByText(/Sem permissão para ver: Folgas e férias/)).toBeInTheDocument();
    expect(screen.getByText(/Ainda indisponível: Reservas/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Folgas e férias" })).toBeNull();
    expect(screen.getByRole("button", { name: "Painel de eventos" }).getAttribute("aria-pressed")).toBe("true");
  });

  test("fonte com erro é avisada", async () => {
    vi.mocked(getCalendar).mockResolvedValue(visao({ fontes: [{ camada: "eventos", estado: "erro", motivo: "Não foi possível carregar esta informação." }] }));
    abrir();
    expect(await screen.findByText(/Não carregou: Painel de eventos/)).toBeInTheDocument();
  });

  test("esconder uma camada tira os itens e a escolha é lembrada", async () => {
    const tela = abrir();
    await celula(/^10 de dezembro/);
    fireEvent.click(screen.getByRole("button", { name: "Painel de eventos" }));
    expect(screen.queryByText("Feira Exemplo")).toBeNull();
    tela.unmount();
    abrir();
    await celula(/^10 de dezembro/);
    expect(screen.getByRole("button", { name: "Painel de eventos" }).getAttribute("aria-pressed")).toBe("false");
    expect(getCalendar).toHaveBeenCalledTimes(2);
  });
});

describe("painel do dia", () => {
  test("abre ao tocar no dia, por turno, com alerta, previsão e link para a origem", async () => {
    abrir();
    fireEvent.click(await celula(/^10 de dezembro/));
    const painel = await screen.findByRole("dialog");
    expect(painel).toHaveTextContent("quinta-feira, 10 de dezembro");
    expect(within(painel).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Dia todo", "Almoço", "Jantar"]);
    expect(painel).toHaveTextContent("Há evento num dia fechado.");
    expect(painel).toHaveTextContent("Previsão de almoço: 120");
    expect(painel).toHaveTextContent("09:00");
    expect(within(painel).getByRole("link", { name: "Abrir no Painel de eventos: Feira Exemplo" }).getAttribute("href")).toBe("/operacao/eventos?data=2026-12-10");
    expect(within(painel).queryByRole("link", { name: /Entrega de bebidas/ })).toBeNull();
    fireEvent.click(within(painel).getByRole("button", { name: "Fechar" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  test("a data na URL abre o dia direto, no mês dela", async () => {
    abrir("/calendario?data=2026-12-25");
    expect(await screen.findByRole("dialog")).toHaveTextContent("Natal");
    expect(getCalendar).toHaveBeenCalledWith("2026-11-29", "2027-01-02", expect.anything());
  });

  test("dia sem nada diz que está vazio", async () => {
    abrir();
    fireEvent.click(await celula(/^8 de dezembro/));
    expect(await screen.findByRole("dialog")).toHaveTextContent("Nada marcado neste dia");
  });
});
