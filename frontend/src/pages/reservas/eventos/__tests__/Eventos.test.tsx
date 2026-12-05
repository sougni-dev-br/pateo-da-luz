import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const sessao = vi.hoisted(() => ({ user: { id: "u1", role: "GESTAO_COMPLETA", modulePermissions: {} as Record<string, unknown> } }));
vi.mock("../../../../context/SessionContext", () => ({ useSession: () => sessao }));
vi.mock("../../../../api/reservationEvents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../api/reservationEvents")>()),
  getEventos: vi.fn(), getAlertasDeEventos: vi.fn(), getResponsaveis: vi.fn(),
}));

import { getAlertasDeEventos, getEventos, getResponsaveis } from "../../../../api/reservationEvents";
import { HideValuesProvider } from "../../../../design-system";
import { Eventos } from "../Eventos";
import { alertas, daLista, lista } from "./fixtures";

const tudo = { view: true, create: true, edit: true, delete: true, approve: true, admin: false };
const abrir = (endereco = "/reservas/eventos") => render(
  <HideValuesProvider><MemoryRouter initialEntries={[endereco]}><Eventos /></MemoryRouter></HideValuesProvider>,
);
const tabela = () => screen.findByRole("table", { name: "Eventos" });
const funil = () => screen.getByRole("group", { name: "Funil comercial" });

beforeEach(() => {
  vi.clearAllMocks();
  sessao.user.modulePermissions = { "reservation-events": tudo, "reservation-events-values": tudo, reservations: tudo };
  vi.mocked(getEventos).mockResolvedValue(lista());
  vi.mocked(getAlertasDeEventos).mockResolvedValue(alertas());
  vi.mocked(getResponsaveis).mockResolvedValue({ items: [{ id: "u1", name: "Operador Um" }] });
});
afterEach(() => vi.restoreAllMocks());

describe("Eventos: funil", () => {
  test("sem permissão, explica em vez de mostrar lista vazia", () => {
    sessao.user.modulePermissions = {};
    abrir();
    expect(screen.getByRole("alert")).toHaveTextContent("Você não tem permissão para ver eventos");
    expect(getEventos).not.toHaveBeenCalled();
  });

  test("lista os eventos com link para o orçamento, etapa e valores", async () => {
    abrir();
    const t = await tabela();
    expect(within(t).getByRole("link", { name: "Cliente Teste" })).toHaveAttribute("href", "/reservas/eventos/r1");
    expect(t).toHaveTextContent("Orçamento");
    expect(t).toHaveTextContent("Aprovado");
    expect(t).toHaveTextContent(/R\$\s*4\.300,00/);
  });

  test("cada etapa do funil conta e filtra, sem consultar de novo", async () => {
    abrir();
    await tabela();
    const aprovado = within(funil()).getByRole("button", { name: /^Aprovado/ });
    expect(aprovado).toHaveTextContent("1");
    expect(aprovado).toHaveTextContent(/R\$\s*2\.000,00/);
    fireEvent.click(aprovado);
    const t = await tabela();
    expect(within(t).getByRole("link", { name: "Cliente Aprovado" })).toBeInTheDocument();
    expect(within(t).queryByRole("link", { name: "Cliente Teste" })).not.toBeInTheDocument();
    expect(within(funil()).getByRole("button", { name: /^Aprovado/ })).toHaveAttribute("aria-pressed", "true");
    expect(getEventos).toHaveBeenCalledTimes(1);
  });

  test("etapa sem eventos diz que o filtro está vazio", async () => {
    abrir("/reservas/eventos?etapa=PERDIDO");
    expect(await screen.findByText("Nenhum evento nesta etapa.")).toBeInTheDocument();
  });

  test("sem permissão de valores, não há coluna de valor e a tela explica", async () => {
    vi.mocked(getEventos).mockResolvedValue(lista({ canSeeValues: false, items: [daLista({ total: undefined, paid: undefined })] }));
    abrir();
    const t = await tabela();
    expect(within(t).queryByRole("columnheader", { name: "Total" })).not.toBeInTheDocument();
    expect(screen.getByText(/Valores ocultos: sem permissão/)).toBeInTheDocument();
  });

  test("reservas de evento sem orçamento aparecem à parte", async () => {
    abrir();
    await tabela();
    const bloco = screen.getByRole("region", { name: "Sem orçamento" });
    expect(within(bloco).getByRole("link", { name: "Cliente Sem Orçamento" })).toHaveAttribute("href", "/reservas/eventos/r3");
  });

  test("período e responsável vão para a consulta", async () => {
    abrir("/reservas/eventos?de=2026-12-01&ate=2026-12-31&responsavel=u1");
    await tabela();
    expect(getEventos).toHaveBeenCalledWith({ from: "2026-12-01", to: "2026-12-31", responsibleUserId: "u1" }, expect.anything());
  });

  test("falha de carga mostra o erro e permite tentar de novo", async () => {
    vi.mocked(getEventos).mockRejectedValueOnce(new Error("Servidor indisponível")).mockResolvedValue(lista());
    abrir();
    expect(await screen.findByText("Servidor indisponível")).toBeInTheDocument();
    expect(screen.queryByText(/Nenhum evento/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await tabela();
  });

  test("avisa quando a lista foi cortada", async () => {
    vi.mocked(getEventos).mockResolvedValue(lista({ truncated: true }));
    abrir();
    await tabela();
    expect(screen.getByText(/reduza o período/i)).toBeInTheDocument();
  });
});

describe("Eventos: atenção", () => {
  test("mostra prazo vencido e parcela a vencer", async () => {
    abrir();
    const bloco = await screen.findByRole("region", { name: "Atenção" });
    expect(bloco).toHaveTextContent("Confirmação de convidados vencida em 03/12");
    expect(bloco).toHaveTextContent("Sinal vence em 08/12");
    expect(bloco).toHaveTextContent(/R\$\s*1\.000,00/);
  });

  test("sem permissão de valores, diz que as parcelas não são exibidas", async () => {
    vi.mocked(getAlertasDeEventos).mockResolvedValue(alertas({ canSeeValues: false, installments: null }));
    abrir();
    const bloco = await screen.findByRole("region", { name: "Atenção" });
    expect(bloco).toHaveTextContent("Parcelas não exibidas: sem permissão para ver os valores de eventos.");
  });

  test("sem nada vencendo, o bloco não ocupa a tela", async () => {
    vi.mocked(getAlertasDeEventos).mockResolvedValue(alertas({ guestDeadlines: [], installments: [] }));
    abrir();
    await tabela();
    await waitFor(() => expect(getAlertasDeEventos).toHaveBeenCalled());
    expect(screen.queryByRole("region", { name: "Atenção" })).not.toBeInTheDocument();
  });

  test("erro nos alertas fica à vista sem derrubar a lista", async () => {
    vi.mocked(getAlertasDeEventos).mockRejectedValue(new Error("Alertas indisponíveis"));
    abrir();
    expect(await screen.findByText("Alertas indisponíveis")).toBeInTheDocument();
    await tabela();
  });
});

describe("Eventos: filtros", () => {
  test("o ano pode ser digitado: data incompleta fica no campo e não vai para a consulta", async () => {
    abrir();
    await tabela();
    const de = screen.getByLabelText("De");
    fireEvent.change(de, { target: { value: "0002-12-18" } });
    expect(de).toHaveValue("0002-12-18");
    expect(getEventos).toHaveBeenCalledTimes(1);
    fireEvent.change(de, { target: { value: "2026-12-18" } });
    await waitFor(() => expect(getEventos).toHaveBeenLastCalledWith({ from: "2026-12-18", to: undefined, responsibleUserId: undefined }, expect.anything()));
  });

  test("filtrando por responsável, as reservas sem orçamento não se misturam", async () => {
    abrir("/reservas/eventos?responsavel=u1");
    await tabela();
    expect(screen.queryByRole("region", { name: "Sem orçamento" })).not.toBeInTheDocument();
  });

  test("sem prazo vencendo e sem permissão de valores, só a nota, sem caixa de atenção", async () => {
    vi.mocked(getAlertasDeEventos).mockResolvedValue(alertas({ canSeeValues: false, guestDeadlines: [], installments: null }));
    abrir();
    expect(await screen.findByText(/Parcelas não exibidas/)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Atenção" })).not.toBeInTheDocument();
  });
});
