import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, test, vi } from "vitest";

const sessao = vi.hoisted(() => ({ user: { id: "u1", role: "GESTAO_COMPLETA", modulePermissions: {} as Record<string, unknown> } }));
vi.mock("../../../context/SessionContext", () => ({ useSession: () => sessao }));
vi.mock("../../../api/reservations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/reservations")>()),
  getOpcoesDeReserva: vi.fn(),
  getAgendaDeReservas: vi.fn(),
  getConfiguracaoDeReservas: vi.fn(),
}));

import { type Agenda, getAgendaDeReservas, getConfiguracaoDeReservas, getOpcoesDeReserva } from "../../../api/reservations";
import { HideValuesProvider } from "../../../design-system";
import { AgendaReservas } from "../AgendaReservas";
import { opcoes, reserva } from "./fixtures";

const tudo = { view: true, create: true, edit: true, delete: false, approve: false, admin: false };
const agenda = (o: Partial<Agenda> = {}): Agenda => ({
  items: [reserva(), reserva({ id: "r2", code: "RES-2026-000002", status: "PRE_RESERVA", arrivalTime: null, notes: null, expectedPeople: 70, customer: { id: "c2", name: "Outro Cliente", phone: null, isWhatsapp: false, anonymized: false } })],
  occupancy: [{ date: "2026-12-04", shift: "ALMOCO", people: 75, preReservationPeople: 70, reservations: 2, capacity: 80, level: "WARNING" }],
  ...o,
});
const abrir = (endereco = "/reservas/agenda?data=2026-12-04", state?: unknown) => {
  const [pathname, search] = endereco.split("?");
  return render(
    <HideValuesProvider>
      <MemoryRouter initialEntries={[{ pathname, search: search ? `?${search}` : "", state }]}><AgendaReservas /></MemoryRouter>
    </HideValuesProvider>,
  );
};
const turno = (nome: string) => screen.getByRole("region", { name: nome });
const ultimoPedido = () => vi.mocked(getAgendaDeReservas).mock.calls.slice(-1)[0][0];

beforeEach(() => {
  vi.clearAllMocks();
  sessao.user.modulePermissions = { reservations: tudo };
  vi.mocked(getOpcoesDeReserva).mockResolvedValue(opcoes());
  vi.mocked(getConfiguracaoDeReservas).mockResolvedValue(opcoes());
  vi.mocked(getAgendaDeReservas).mockResolvedValue(agenda());
});

describe("Agenda de reservas", () => {
  test("dia: lotação por turno, com pré-reservas destacadas", async () => {
    abrir();
    expect(await screen.findByText("75 de 80 pessoas")).toBeInTheDocument();
    expect(ultimoPedido()).toEqual({ from: "2026-12-04", to: "2026-12-04" });
    const almoco = turno("Almoço");
    expect(within(almoco).getByText("2 reservas")).toBeInTheDocument();
    expect(within(almoco).getByText("Quase cheio")).toBeInTheDocument();
    expect(within(almoco).getByText("70 em pré-reserva")).toBeInTheDocument();
    expect(within(almoco).getByRole("meter", { name: "Lotação do Almoço" })).toHaveAttribute("aria-valuenow", "75");
    // Turno sem reserva aparece com a capacidade e a mensagem de vazio; sem capacidade, sem indicador.
    expect(within(turno("Jantar")).getByText("0 de 100 pessoas")).toBeInTheDocument();
    expect(within(turno("Jantar")).getByText("Nenhuma reserva neste turno.")).toBeInTheDocument();
    expect(within(turno("Happy hour")).queryByRole("meter")).not.toBeInTheDocument();
  });

  test("cada reserva mostra nome, pessoas, horário, tipo e situação", async () => {
    abrir();
    const tabela = within(await screen.findByRole("table", { name: "Reservas do Almoço" }));
    const linha = tabela.getByText("Cliente Teste").closest("tr")!;
    expect(linha).toHaveTextContent("12:30");
    expect(linha).toHaveTextContent("5");
    expect(linha).toHaveTextContent("Mesa");
    expect(linha).toHaveTextContent("Confirmada");
    expect(linha).toHaveTextContent("(11) 90000-0001");
  });

  test("observação fica atrás do + e só aparece onde existe", async () => {
    abrir();
    const tabela = within(await screen.findByRole("table", { name: "Reservas do Almoço" }));
    expect(tabela.queryByText("Mesa perto da janela")).not.toBeInTheDocument();
    const mais = tabela.getByRole("button", { name: "Ver observação de Cliente Teste" });
    expect(tabela.queryByRole("button", { name: "Ver observação de Outro Cliente" })).not.toBeInTheDocument();
    fireEvent.click(mais);
    expect(tabela.getByText("Mesa perto da janela")).toBeInTheDocument();
    expect(mais).toHaveAttribute("aria-expanded", "true");
  });

  test("erro mostra a mensagem e nunca finge que está vazio", async () => {
    vi.mocked(getAgendaDeReservas).mockRejectedValueOnce(new Error("Você não tem permissão para esta ação."));
    abrir();
    expect(await screen.findByText("Você não tem permissão para esta ação.")).toBeInTheDocument();
    expect(screen.queryByText("Nenhuma reserva neste turno.")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByText("75 de 80 pessoas")).toBeInTheDocument();
  });

  test("filtros de turno, tipo e situação vão para a consulta", async () => {
    abrir();
    await screen.findByText("75 de 80 pessoas");
    fireEvent.change(screen.getByLabelText("Turno"), { target: { value: "JANTAR" } });
    await waitFor(() => expect(ultimoPedido()).toMatchObject({ shift: "JANTAR" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Almoço" })).not.toBeInTheDocument());
    fireEvent.change(screen.getByLabelText("Tipo"), { target: { value: "t2" } });
    fireEvent.change(screen.getByLabelText("Situação"), { target: { value: "CONFIRMADA" } });
    await waitFor(() => expect(ultimoPedido()).toEqual({ from: "2026-12-04", to: "2026-12-04", shift: "JANTAR", typeId: "t2", status: "CONFIRMADA" }));
  });

  test("com filtro, o vazio diz que é do filtro", async () => {
    vi.mocked(getAgendaDeReservas).mockResolvedValue(agenda({ items: [] }));
    abrir("/reservas/agenda?data=2026-12-04&status=CANCELADA");
    expect(await within(await screen.findByRole("region", { name: "Almoço" })).findByText("Nenhuma reserva com estes filtros.")).toBeInTheDocument();
  });

  test("cabeçalho no padrão do Dashboard: título do período, voltar para hoje e atualizar", async () => {
    abrir("/reservas/agenda?data=2020-01-10&visao=mes");
    expect(await screen.findByRole("heading", { level: 1, name: "Janeiro 2020" })).toBeInTheDocument();
    expect(screen.getByText("Mês encerrado")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Escolher mês"), { target: { value: "2020-03" } });
    await waitFor(() => expect(ultimoPedido()).toEqual({ from: "2020-03-01", to: "2020-03-31" }));
    const antes = vi.mocked(getAgendaDeReservas).mock.calls.length;
    await waitFor(() => expect(screen.getByRole("button", { name: "Atualizar" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Atualizar" }));
    await waitFor(() => expect(vi.mocked(getAgendaDeReservas).mock.calls.length).toBe(antes + 1));
    expect(screen.getByRole("button", { name: "Mês atual" })).toBeInTheDocument();
  });

  test("se a releitura falhar, a agenda que estava na tela continua junto com o aviso", async () => {
    abrir();
    await screen.findByText("75 de 80 pessoas");
    vi.mocked(getAgendaDeReservas).mockRejectedValueOnce(new Error("Sem conexão."));
    fireEvent.click(screen.getByRole("button", { name: "Atualizar" }));
    expect(await screen.findByText("Sem conexão.")).toBeInTheDocument();
    expect(screen.getByText("75 de 80 pessoas")).toBeInTheDocument();
  });

  test("filtro por tipo desativado não aparece como Todos", async () => {
    abrir("/reservas/agenda?data=2026-12-04&tipo=antigo");
    await screen.findByText("75 de 80 pessoas");
    expect(screen.getByLabelText("Tipo")).toHaveDisplayValue("Tipo desativado");
  });

  test("no mês, o botão de nova reserva não leva uma data que ninguém escolheu", async () => {
    abrir("/reservas/agenda?data=2026-12-01&visao=mes");
    expect(await screen.findByRole("link", { name: "Nova reserva" })).toHaveAttribute("href", "/reservas/nova");
    expect(await screen.findByText("quase")).toBeInTheDocument();
  });

  test("navegar muda o dia consultado", async () => {
    abrir();
    await screen.findByText("75 de 80 pessoas");
    fireEvent.click(screen.getByRole("button", { name: "Próximo dia" }));
    await waitFor(() => expect(ultimoPedido()).toMatchObject({ from: "2026-12-05", to: "2026-12-05" }));
  });

  test("semana lista os sete dias e abre o dia escolhido", async () => {
    abrir("/reservas/agenda?data=2026-12-04&visao=semana");
    const sexta = await screen.findByRole("region", { name: /sexta-feira, 04\/12/ });
    expect(ultimoPedido()).toEqual({ from: "2026-11-30", to: "2026-12-06" });
    expect(screen.getAllByRole("region", { name: /\d{2}\/\d{2}\/2026/ })).toHaveLength(7);
    expect(within(sexta).getByText("Cliente Teste")).toBeInTheDocument();
    expect(within(sexta).getByText("75 de 80 pessoas")).toBeInTheDocument();
    fireEvent.click(within(sexta).getByRole("button", { name: /Abrir o dia/ }));
    await waitFor(() => expect(ultimoPedido()).toEqual({ from: "2026-12-04", to: "2026-12-04" }));
  });

  test("mês resume cada dia e abre o dia tocado", async () => {
    abrir("/reservas/agenda?data=2026-12-15&visao=mes");
    const dia = await screen.findByRole("button", { name: /04\/12\/2026: 2 reservas, 75 pessoas, quase cheio/i });
    expect(ultimoPedido()).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(screen.getByRole("button", { name: /05\/12\/2026: sem reservas/ })).toBeInTheDocument();
    fireEvent.click(dia);
    await waitFor(() => expect(ultimoPedido()).toEqual({ from: "2026-12-04", to: "2026-12-04" }));
  });

  test("nova reserva leva a data e o turno filtrado; some sem permissão de criar", async () => {
    abrir("/reservas/agenda?data=2026-12-04&turno=JANTAR");
    expect(await screen.findByRole("link", { name: "Nova reserva" })).toHaveAttribute("href", "/reservas/nova?data=2026-12-04&turno=JANTAR");
  });

  test("somente leitura não vê o botão de nova reserva nem as configurações", async () => {
    sessao.user.modulePermissions = { reservations: { view: true } };
    abrir("/reservas/agenda?data=2026-12-04&aba=config");
    expect(await screen.findByText("75 de 80 pessoas")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Nova reserva" })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Configurações" })).not.toBeInTheDocument();
    expect(getConfiguracaoDeReservas).not.toHaveBeenCalled();
  });

  test("quem administra abre as configurações", async () => {
    sessao.user.modulePermissions = { reservations: { ...tudo, admin: true } };
    abrir();
    await screen.findByText("75 de 80 pessoas");
    fireEvent.click(screen.getByRole("tab", { name: "Configurações" }));
    expect(await screen.findByRole("heading", { name: "Turnos e regras" })).toBeInTheDocument();
  });

  test("confirma a reserva que acabou de ser salva", async () => {
    abrir("/reservas/agenda?data=2026-12-04", { salva: "RES-2026-000009" });
    expect(await screen.findByText(/Reserva RES-2026-000009 salva/)).toBeInTheDocument();
  });

  test("resposta atrasada de um dia anterior é ignorada", async () => {
    let responderPrimeiro: (a: Agenda) => void = () => undefined;
    vi.mocked(getAgendaDeReservas).mockImplementationOnce(() => new Promise((resolve) => { responderPrimeiro = resolve; }));
    vi.mocked(getAgendaDeReservas).mockResolvedValue(agenda({ items: [], occupancy: [] }));
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: "Próximo dia" }));
    await screen.findByText("0 de 80 pessoas");
    responderPrimeiro(agenda());
    await Promise.resolve();
    expect(screen.queryByText("Cliente Teste")).not.toBeInTheDocument();
  });
});

describe("Pagamento na agenda", () => {
  const comPagamento = reserva({
    billingMode: "UNICA", courtesyPeople: 2, courtesyNotes: "Aniversariante",
    deposit: { amount: 200.5, date: "2026-12-01", paymentMethodId: "f1", methodLabel: "PIX", notes: null },
  });

  test("mostra sinal, comanda e cortesias; data, forma e motivo ficam na observação", async () => {
    vi.mocked(getAgendaDeReservas).mockResolvedValue(agenda({ items: [comPagamento] }));
    abrir();
    const linha = within(await screen.findByRole("table", { name: "Reservas do Almoço" })).getByText("Cliente Teste").closest("tr")!;
    expect(linha).toHaveTextContent("Sinal R$200,50");
    expect(linha).toHaveTextContent("Comanda única");
    expect(linha).toHaveTextContent("2 cortesias");
    fireEvent.click(within(linha).getByRole("button", { name: /observa/i }));
    expect(screen.getAllByText("Sinal pago em 01/12/2026 · PIX").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Cortesia: Aniversariante").length).toBeGreaterThan(0);
  });

  test("com valores ocultos, o sinal não mostra quanto foi", async () => {
    sessao.user = { ...sessao.user };
    Object.assign(sessao, { hideSensitiveValues: true, toggleSensitiveValues: () => {} });
    vi.mocked(getAgendaDeReservas).mockResolvedValue(agenda({ items: [comPagamento] }));
    abrir();
    const linha = within(await screen.findByRole("table", { name: "Reservas do Almoço" })).getByText("Cliente Teste").closest("tr")!;
    expect(within(linha).getByLabelText("valor oculto")).toBeInTheDocument();
    expect(linha).not.toHaveTextContent("200,50");
    Object.assign(sessao, { hideSensitiveValues: false });
  });
});
