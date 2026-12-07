import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const sessao = vi.hoisted(() => ({ user: { id: "u1", role: "GESTAO_COMPLETA", modulePermissions: {} as Record<string, unknown> } }));
vi.mock("../../../../context/SessionContext", () => ({ useSession: () => sessao }));
vi.mock("../../../../api/reservationIndicators", () => ({ getIndicadores: vi.fn() }));
vi.mock("../../../../api/reservations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../api/reservations")>()),
  getOpcoesDeReserva: vi.fn(),
  getAgendaDeReservas: vi.fn(),
}));

import { getIndicadores } from "../../../../api/reservationIndicators";
import { getAgendaDeReservas, getOpcoesDeReserva } from "../../../../api/reservations";
import { HideValuesProvider } from "../../../../design-system";
import { opcoes } from "../../__tests__/fixtures";
import { AgendaReservas } from "../../AgendaReservas";
import { indicadores, semNada } from "./fixtures";

function Endereco() {
  return <output data-testid="endereco">{useLocation().search}</output>;
}
const abrir = (busca = "?aba=indicadores") => render(
  <HideValuesProvider>
    <MemoryRouter initialEntries={[{ pathname: "/reservas/agenda", search: busca }]}><AgendaReservas /><Endereco /></MemoryRouter>
  </HideValuesProvider>,
);
const regiao = (nome: string) => screen.findByRole("region", { name: nome });
const ultimoPeriodo = () => vi.mocked(getIndicadores).mock.lastCall![0];

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 5, 12));
  sessao.user.modulePermissions = { reservations: { view: true } };
  vi.mocked(getIndicadores).mockResolvedValue(indicadores());
  vi.mocked(getOpcoesDeReserva).mockResolvedValue(opcoes());
  vi.mocked(getAgendaDeReservas).mockResolvedValue({ items: [], occupancy: [] });
});
afterEach(() => vi.useRealTimers());

describe("Aba Indicadores", () => {
  test("quem só vê reservas tem a aba; abrir a agenda não lê indicadores", async () => {
    abrir("");
    fireEvent.click(screen.getByRole("tab", { name: "Indicadores" }));
    await waitFor(() => expect(getIndicadores).toHaveBeenCalled());
    expect(screen.getByTestId("endereco").textContent).toContain("aba=indicadores");
    expect(screen.queryByRole("tab", { name: "Configurações" })).not.toBeInTheDocument();
  });

  test("começa no mês corrente e mostra o resumo", async () => {
    abrir();
    const resumo = await regiao("Resumo do período");
    expect(ultimoPeriodo()).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    for (const texto of ["Reservas", "Comparecimento", "75,0%", "25,0%", "Pessoas atendidas", "1.000,00", "66,67", "2 visitas com consumo", "2 canceladas"]) {
      expect(resumo).toHaveTextContent(texto);
    }
    expect(getAgendaDeReservas).not.toHaveBeenCalled();
  });

  test("quebra por situação, mês, tipo, canal e origem", async () => {
    abrir();
    expect(await regiao("Reservas por situação")).toHaveTextContent("Não compareceu");
    const mes = within(await regiao("Por mês")).getByRole("table", { name: "Por mês" });
    expect(mes).toHaveTextContent("Dezembro de 2026");
    expect(await regiao("Por tipo")).toHaveTextContent("Confraternização");
    const canal = await regiao("Por canal");
    expect(canal).toHaveTextContent("WhatsApp");
    expect(canal).toHaveTextContent("Sem canal");
    expect(await regiao("Por origem do cliente")).toHaveTextContent("Sem origem");
  });

  test("eventos: conversão, perdas e receita contratada com aviso de que não vai ao financeiro", async () => {
    abrir();
    const eventos = await regiao("Eventos do período");
    for (const texto of ["75,0%", "3 aprovados ou além", "1 perdido", "1 em aberto", "Preço", "Novembro de 2026", "3.250,00", "1 sem valor", "Não entra no financeiro"]) {
      expect(eventos).toHaveTextContent(texto);
    }
  });

  test("sem permissão de valores, a receita some e a tela explica", async () => {
    const base = indicadores();
    vi.mocked(getIndicadores).mockResolvedValue(indicadores({ canSeeValues: false, events: { ...base.events!, contractedByMonth: [{ month: "2026-11", events: 2 }] } }));
    abrir();
    const eventos = await regiao("Eventos do período");
    expect(eventos).toHaveTextContent("Valores ocultos");
    expect(eventos).toHaveTextContent("Novembro de 2026");
    expect(within(eventos).queryByRole("columnheader", { name: "Receita" })).not.toBeInTheDocument();
  });

  test("sem permissão de eventos, diz por que a parte de eventos não aparece", async () => {
    vi.mocked(getIndicadores).mockResolvedValue(indicadores({ canSeeEvents: false, canSeeValues: false, events: null }));
    abrir();
    expect(await regiao("Eventos do período")).toHaveTextContent("sem permissão para ver eventos");
  });

  test("período sem reservas diz que está vazio", async () => {
    vi.mocked(getIndicadores).mockResolvedValue(semNada());
    abrir();
    expect(await screen.findByText("Nenhuma reserva no período.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Por mês" })).not.toBeInTheDocument();
  });

  test("erro aparece com nova tentativa, nunca como período vazio", async () => {
    vi.mocked(getIndicadores).mockRejectedValueOnce(new Error("Sem acesso."));
    abrir();
    expect(await screen.findByRole("alert")).toHaveTextContent("Sem acesso.");
    expect(screen.queryByText("Nenhuma reserva no período.")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await regiao("Resumo do período")).toBeInTheDocument();
  });

  test("atalho e datas mudam o período e ficam no endereço", async () => {
    abrir();
    await regiao("Resumo do período");
    fireEvent.click(screen.getByRole("button", { name: "Mês anterior" }));
    await waitFor(() => expect(ultimoPeriodo()).toEqual({ from: "2026-11-01", to: "2026-11-30" }));
    expect(screen.getByRole("button", { name: "Mês anterior" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.change(screen.getByLabelText("De"), { target: { value: "2026-10-15" } });
    await waitFor(() => expect(ultimoPeriodo()).toEqual({ from: "2026-10-15", to: "2026-11-30" }));
    expect(screen.getByTestId("endereco").textContent).toContain("de=2026-10-15");
  });

  test("o período escolhido sobrevive à ida e volta pelas abas", async () => {
    abrir();
    await regiao("Resumo do período");
    fireEvent.click(screen.getByRole("button", { name: "Este ano" }));
    fireEvent.click(screen.getByRole("tab", { name: "Agenda" }));
    fireEvent.click(await screen.findByRole("button", { name: "Próximo dia" }));
    fireEvent.click(screen.getByRole("tab", { name: "Indicadores" }));
    await waitFor(() => expect(ultimoPeriodo()).toEqual({ from: "2026-01-01", to: "2026-12-31" }));
  });

  test("em dezembro, dois atalhos dão no mesmo período: só um fica marcado", async () => {
    abrir("?aba=indicadores&de=2026-01-01&ate=2026-12-31");
    await regiao("Resumo do período");
    expect(screen.getByRole("button", { name: "Este ano" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Últimos 12 meses" })).toHaveAttribute("aria-pressed", "false");
  });

  test("período invertido não consulta e explica", async () => {
    abrir("?aba=indicadores&de=2026-12-10&ate=2026-12-01");
    expect(await screen.findByRole("alert")).toHaveTextContent("O início do período vem antes do fim.");
    expect(getIndicadores).not.toHaveBeenCalled();
  });

  test("ano pela metade ou campo apagado não consultam; ao sair, o campo volta ao período em uso", async () => {
    abrir();
    await regiao("Resumo do período");
    const de = screen.getByLabelText("De");
    for (const valor of ["0002-12-01", ""]) fireEvent.change(de, { target: { value: valor } });
    fireEvent.blur(de);
    expect(de).toHaveValue("2026-12-01");
    expect(getIndicadores).toHaveBeenCalledTimes(1);
  });
});
