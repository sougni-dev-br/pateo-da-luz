import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate, type NavigateFunction } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { CalendarItem, CalendarView } from "../../../api/client";
import { SessionContext, type SessionContextValue } from "../../../context/SessionContext";

// Pontos da revisão da tela do mês. Dados fictícios (repositório público).
vi.mock("../../../api/client", () => ({ getCalendar: vi.fn() }));

import { getCalendar } from "../../../api/client";
import { Calendario } from "../Calendario";
import { horaNoDia } from "../logica";

const item = (campos: Partial<CalendarItem> & { id: string; titulo: string }): CalendarItem => ({
  origem: "anotacoes", tipo: "anotacao", inicio: "2026-12-10", fim: "2026-12-10", diaInteiro: true, turno: "DIA_TODO",
  ambiente: null, pessoas: null, status: null, cor: "#2F5F98", prioridade: "NORMAL", linkOrigem: null, sensivel: false, ...campos,
});
const visao: CalendarView = {
  inicio: "2026-11-29", fim: "2027-01-02", hoje: "2026-12-04",
  fontes: [{ camada: "anotacoes", estado: "ok" }, { camada: "eventos", estado: "erro" }, { camada: "folgas", estado: "sem_permissao" }],
  itens: [
    item({ id: "natal", titulo: "Natal", origem: "datas", tipo: "feriado", inicio: "2026-12-25", fim: "2026-12-25" }),
    item({ id: "f1", titulo: "Colaborador A", origem: "folgas", tipo: "folga", inicio: "2026-12-11", fim: "2026-12-11" }),
    item({ id: "t1", titulo: "Show fictício", turno: "DIA_TODO", diaInteiro: false, inicio: "2026-12-10T19:00", fim: "2026-12-10T22:00" }),
  ],
  previsao: [{ data: "2026-12-10", almoco: 120, tamanho: "MEDIO", poucaBase: false }],
  alertas: [{ data: "2026-12-10", tipo: "conflito_de_ambiente", gravidade: "conflito", mensagem: "Dois usos do salão.", itens: [] }],
};

let navegar: NavigateFunction;
function Sonda() {
  navegar = useNavigate();
  const { pathname, search } = useLocation();
  return <output data-testid="url">{pathname + search}</output>;
}
const abrir = (url = "/calendario?mes=2026-12") => render(
  <MemoryRouter initialEntries={["/inicio", url]} initialIndex={1}>
    <SessionContext.Provider value={{ user: { id: "u1", role: "ADMIN" } } as unknown as SessionContextValue}>
      <Calendario />
      <Sonda />
    </SessionContext.Provider>
  </MemoryRouter>,
);
const celula = (rotulo: RegExp) => screen.findByRole("button", { name: rotulo }, { timeout: 8000 });

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-04T12:00:00"));
  vi.mocked(getCalendar).mockResolvedValue(visao);
});
afterEach(() => vi.useRealTimers());

describe("célula", () => {
  test("o rótulo diz feriado, gravidade do alerta e previsão", async () => {
    abrir();
    expect((await celula(/^10 de dezembro/)).getAttribute("aria-label")).toMatch(/1 alerta de conflito.*previsão de almoço 120/);
    expect((await celula(/^25 de dezembro/)).getAttribute("aria-label")).toMatch(/feriado: Natal/);
  });

  test("no celular, data comemorativa e folgas têm marcador próprio", async () => {
    abrir();
    expect((await celula(/^25 de dezembro/)).querySelector(".cal-pontos .cal-marca-data")).not.toBeNull();
    expect((await celula(/^11 de dezembro/)).querySelector(".cal-pontos .cal-marca-folga")).toHaveTextContent("1");
  });
});

describe("painel", () => {
  test("avisa o que não carregou e o que falta permissão, sem afirmar que o dia está vazio", async () => {
    abrir();
    fireEvent.click(await celula(/^8 de dezembro/));
    const painel = await screen.findByRole("dialog");
    expect(painel).toHaveTextContent("Não carregou: Painel de eventos");
    expect(painel).toHaveTextContent("Sem permissão para ver: Folgas e férias");
    expect(painel).not.toHaveTextContent("Nada marcado");
  });

  test("item com horário e sem turno não aparece como dia todo", async () => {
    abrir();
    fireEvent.click(await celula(/^10 de dezembro/));
    const painel = await screen.findByRole("dialog");
    expect(within(painel).getByRole("heading", { level: 3 })).toHaveTextContent("Com horário");
  });

  test("voltar do navegador fecha o painel sem sair do Calendário", async () => {
    abrir();
    fireEvent.click(await celula(/^10 de dezembro/));
    await screen.findByRole("dialog");
    act(() => { void navegar(-1); });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByTestId("url")).toHaveTextContent("/calendario?mes=2026-12");
  });

  test("fechar um link direto não sai do Calendário", async () => {
    abrir("/calendario?data=2026-12-10");
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Fechar" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByTestId("url")).toHaveTextContent("/calendario?mes=2026-12");
  });
});

describe("endereço", () => {
  test("data fora do mês pedido manda no mês", async () => {
    abrir("/calendario?mes=2026-12&data=2027-03-15");
    await screen.findByRole("dialog");
    expect(getCalendar).toHaveBeenCalledWith("2027-02-28", "2027-04-03", expect.anything());
  });

  test("data fora dos anos aceitos é ignorada", async () => {
    abrir("/calendario?data=2019-05-01");
    await celula(/^10 de dezembro/);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("horário de item com vários dias", () => {
  const longo = item({ id: "v", titulo: "Montagem", diaInteiro: false, inicio: "2026-12-10T18:00", fim: "2026-12-12T12:00" });
  test.each([
    ["2026-12-10", "18:00", "desde 18:00"],
    ["2026-12-11", null, null],
    ["2026-12-12", "até 12:00", "até 12:00"],
  ])("em %s", (data, curto, texto) => {
    expect(horaNoDia(longo, data)).toMatchObject({ curto, texto });
  });
});
