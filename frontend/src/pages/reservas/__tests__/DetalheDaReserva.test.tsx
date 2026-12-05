import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const sessao = vi.hoisted(() => ({ user: { id: "u1", role: "GESTAO_COMPLETA", modulePermissions: {} as Record<string, unknown> } }));
vi.mock("../../../context/SessionContext", () => ({ useSession: () => sessao }));
vi.mock("../../../api/reservations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/reservations")>()),
  getOpcoesDeReserva: vi.fn(), getReserva: vi.fn(), mudarStatus: vi.fn(), fazerCheckIn: vi.fn(), desfazerStatus: vi.fn(),
}));

import { ApiError } from "../../../api/client";
import { desfazerStatus, fazerCheckIn, getOpcoesDeReserva, getReserva, mudarStatus } from "../../../api/reservations";
import { ficha, opcoes } from "./fixtures";
import { abrirDetalhe, esperarFicha, tudo } from "./montarDetalhe";

const comFicha = (o: Parameters<typeof ficha>[0] = {}) => vi.mocked(getReserva).mockResolvedValue(ficha(o));
const botao = (name: string | RegExp) => screen.getByRole("button", { name });
const semBotao = (name: string | RegExp) => expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
const acoes = () => screen.getByRole("region", { name: "Situação" });

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 4, 13, 0));
  sessao.user.modulePermissions = { reservations: tudo };
  vi.mocked(getOpcoesDeReserva).mockResolvedValue(opcoes());
  comFicha();
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("Detalhe da reserva: dados", () => {
  test("mostra a reserva, o pagamento, o histórico e o atalho do WhatsApp", async () => {
    comFicha({
      billingMode: "UNICA", courtesyPeople: 1, courtesyNotes: "aniversariante", needsHighChair: true,
      deposit: { amount: 150, date: "2026-12-01", paymentMethodId: "f1", methodLabel: "PIX", notes: null },
    });
    abrirDetalhe();
    await esperarFicha();
    expect(getReserva).toHaveBeenCalledWith("r1", expect.anything());
    expect(screen.getByText("Reservas · RES-2026-000001")).toBeInTheDocument();
    const dados = screen.getByRole("region", { name: "Dados da reserva" });
    for (const texto of ["(11) 90000-0001", "Comanda única", "1 cortesia", "aniversariante", "Cadeirão", "Mesa perto da janela", "Operador Um"]) {
      expect(dados).toHaveTextContent(texto);
    }
    expect(dados).toHaveTextContent(/R\$\s*150,00/);
    const whats = screen.getByRole("link", { name: "Abrir WhatsApp" });
    expect(whats).toHaveAttribute("href", "https://wa.me/5511900000001");
    expect(whats).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByRole("link", { name: "Voltar à agenda" })).toHaveAttribute("href", "/reservas/agenda?data=2026-12-04");
    const historico = screen.getByRole("region", { name: "Histórico" });
    expect(historico).toHaveTextContent("Confirmada");
    expect(historico).toHaveTextContent("Operador Dois");
  });

  test("reserva de tipo evento leva ao orçamento, para quem pode ver eventos", async () => {
    sessao.user.modulePermissions = { reservations: tudo, "reservation-events": tudo };
    comFicha({ type: { id: "t3", name: "Corporativo", color: "#276749", isEvent: true } });
    abrirDetalhe();
    await esperarFicha();
    expect(screen.getByRole("link", { name: "Orçamento do evento" })).toHaveAttribute("href", "/reservas/eventos/r1");
  });

  test.each([
    ["sem permissão de eventos", true, { reservations: tudo }],
    ["em reserva que não é evento", false, { reservations: tudo, "reservation-events": tudo }],
  ])("não oferece o orçamento %s", async (_caso, isEvent, permissoes) => {
    sessao.user.modulePermissions = permissoes;
    comFicha({ type: { id: "t3", name: "Corporativo", color: "#276749", isEvent } });
    abrirDetalhe();
    await esperarFicha();
    expect(screen.queryByRole("link", { name: "Orçamento do evento" })).not.toBeInTheDocument();
  });

  test("telefone que não é WhatsApp não ganha o atalho", async () => {
    comFicha({ customer: { id: "c1", name: "Cliente Teste", phone: "+5511900000001", isWhatsapp: false, anonymized: false } });
    abrirDetalhe();
    await esperarFicha();
    expect(screen.queryByRole("link", { name: "Abrir WhatsApp" })).not.toBeInTheDocument();
  });

  test("sem permissão de ver, diz por quê em vez de ficar vazia", () => {
    sessao.user.modulePermissions = {};
    abrirDetalhe();
    expect(screen.getByText(/não tem permissão para ver reservas/)).toBeInTheDocument();
    expect(getReserva).not.toHaveBeenCalled();
  });

  test("falha de carga mostra o motivo e permite tentar de novo", async () => {
    vi.mocked(getReserva).mockRejectedValueOnce(new ApiError("Reserva não encontrada.", 404));
    abrirDetalhe();
    expect(await screen.findByRole("alert")).toHaveTextContent("Reserva não encontrada.");
    fireEvent.click(botao("Tentar de novo"));
    await esperarFicha();
  });

  test("quem só vê não recebe botões de alteração e é avisado", async () => {
    sessao.user.modulePermissions = { reservations: { ...tudo, create: false, edit: false, approve: false } };
    abrirDetalhe();
    await esperarFicha();
    expect(acoes()).toHaveTextContent("Você pode ver a reserva, mas não alterar");
    semBotao(/^Chegou/);
    semBotao("Cancelar reserva");
    semBotao("Editar reserva");
  });

  test("cliente anonimizado fica só para leitura", async () => {
    comFicha({ customer: { id: "c1", name: "Cliente Teste", phone: null, isWhatsapp: false, anonymized: true } });
    abrirDetalhe();
    await esperarFicha();
    expect(acoes()).toHaveTextContent("dados do cliente foram apagados");
    semBotao(/^Chegou/);
    semBotao("Editar reserva");
  });
});

describe("Detalhe da reserva: situação", () => {
  test("Chegou em um toque, com as pessoas previstas", async () => {
    vi.mocked(fazerCheckIn).mockResolvedValue(ficha({ status: "CHEGOU", actualPeople: 5, nextStatuses: ["CONCLUIDA"], undoTo: "CONFIRMADA" }));
    abrirDetalhe();
    await esperarFicha();
    fireEvent.click(botao("Chegou (5 pessoas)"));
    expect(await screen.findByRole("button", { name: "Concluir" })).toBeInTheDocument();
    expect(fazerCheckIn).toHaveBeenCalledWith("r1", { actualPeople: 5 });
    expect(getReserva).toHaveBeenCalledTimes(1);
  });

  test("dá para ajustar quantas pessoas chegaram; zero não registra", async () => {
    vi.mocked(fazerCheckIn).mockResolvedValue(ficha({ status: "CHEGOU", actualPeople: 6 }));
    abrirDetalhe();
    await esperarFicha();
    const campo = screen.getByLabelText("Pessoas que chegaram");
    fireEvent.change(campo, { target: { value: "0" } });
    expect(botao(/^Chegou/)).toBeDisabled();
    fireEvent.change(campo, { target: { value: "6" } });
    fireEvent.click(botao("Chegou (6 pessoas)"));
    await waitFor(() => expect(fazerCheckIn).toHaveBeenCalledWith("r1", { actualPeople: 6 }));
  });

  test("antes do dia não oferece Chegou nem Não compareceu, e explica", async () => {
    comFicha({ date: "2026-12-10" });
    abrirDetalhe();
    await esperarFicha();
    semBotao(/^Chegou/);
    semBotao("Não compareceu");
    expect(acoes()).toHaveTextContent("liberam no dia da reserva");
  });

  test("confirma a pré-reserva", async () => {
    comFicha({ status: "PRE_RESERVA", nextStatuses: ["CONFIRMADA", "CHEGOU", "CANCELADA", "NO_SHOW"] });
    vi.mocked(mudarStatus).mockResolvedValue(ficha());
    abrirDetalhe();
    await esperarFicha();
    fireEvent.click(botao("Confirmar"));
    await waitFor(() => expect(mudarStatus).toHaveBeenCalledWith("r1", { status: "CONFIRMADA" }));
  });

  test("não compareceu pede confirmação", async () => {
    const confirmar = vi.spyOn(window, "confirm").mockReturnValue(false);
    vi.mocked(mudarStatus).mockResolvedValue(ficha({ status: "NO_SHOW", nextStatuses: [] }));
    abrirDetalhe();
    await esperarFicha();
    fireEvent.click(botao("Não compareceu"));
    expect(mudarStatus).not.toHaveBeenCalled();
    confirmar.mockReturnValue(true);
    fireEvent.click(botao("Não compareceu"));
    await waitFor(() => expect(mudarStatus).toHaveBeenCalledWith("r1", { status: "NO_SHOW" }));
  });

  test("cancelar exige o motivo", async () => {
    vi.mocked(mudarStatus).mockResolvedValue(ficha({ status: "CANCELADA", cancelReason: "Desistiu", nextStatuses: [] }));
    abrirDetalhe();
    await esperarFicha();
    fireEvent.click(botao("Cancelar reserva"));
    expect(botao("Confirmar cancelamento")).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Motivo do cancelamento"), { target: { value: " Desistiu " } });
    fireEvent.click(botao("Confirmar cancelamento"));
    await waitFor(() => expect(mudarStatus).toHaveBeenCalledWith("r1", { status: "CANCELADA", reason: "Desistiu" }));
    await waitFor(() => semBotao("Confirmar cancelamento"));
  });

  test("com evento em aberto, o cancelamento pede o motivo da perda", async () => {
    sessao.user.modulePermissions = { reservations: tudo, "reservation-events": tudo };
    comFicha({ eventStatus: "ORCAMENTO_ENVIADO" });
    vi.mocked(mudarStatus).mockResolvedValue(ficha({ status: "CANCELADA" }));
    abrirDetalhe();
    await esperarFicha();
    fireEvent.click(botao("Cancelar reserva"));
    fireEvent.change(screen.getByLabelText("Motivo do cancelamento"), { target: { value: "Mudou de ideia" } });
    expect(botao("Confirmar cancelamento")).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Motivo da perda do evento"), { target: { value: "PRECO" } });
    fireEvent.click(botao("Confirmar cancelamento"));
    await waitFor(() => expect(mudarStatus).toHaveBeenCalledWith("r1", { status: "CANCELADA", reason: "Mudou de ideia", lostReason: "PRECO" }));
  });

  test("com evento em aberto e sem editar Eventos, explica quem pode cancelar", async () => {
    comFicha({ eventStatus: "ORCAMENTO_ENVIADO" });
    abrirDetalhe();
    await esperarFicha();
    fireEvent.click(botao("Cancelar reserva"));
    expect(acoes()).toHaveTextContent("só quem edita Eventos pode cancelá-la");
    semBotao("Confirmar cancelamento");
  });

  test("desfazer exige permissão de aprovar e um motivo", async () => {
    comFicha({ status: "CHEGOU", actualPeople: 5, nextStatuses: ["CONCLUIDA"], undoTo: "CONFIRMADA" });
    vi.mocked(desfazerStatus).mockResolvedValue(ficha());
    abrirDetalhe();
    await esperarFicha();
    fireEvent.click(botao("Desfazer (voltar para Confirmada)"));
    fireEvent.change(screen.getByLabelText("Motivo para desfazer"), { target: { value: "ok" } });
    expect(botao("Confirmar volta")).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Motivo para desfazer"), { target: { value: "Toque errado" } });
    fireEvent.click(botao("Confirmar volta"));
    await waitFor(() => expect(desfazerStatus).toHaveBeenCalledWith("r1", { from: "CHEGOU", reason: "Toque errado" }));
  });

  test("sem aprovar, não há desfazer", async () => {
    sessao.user.modulePermissions = { reservations: { ...tudo, approve: false } };
    comFicha({ status: "CHEGOU", nextStatuses: ["CONCLUIDA"], undoTo: "CONFIRMADA" });
    abrirDetalhe();
    await esperarFicha();
    semBotao(/^Desfazer/);
  });

  test("se a reserva mudou no caminho, mostra o aviso e relê", async () => {
    vi.mocked(fazerCheckIn).mockRejectedValue(new ApiError("A reserva mudou enquanto você olhava.", 409));
    abrirDetalhe();
    await esperarFicha();
    fireEvent.click(botao(/^Chegou/));
    expect(await within(acoes()).findByRole("alert")).toHaveTextContent("A reserva mudou");
    await waitFor(() => expect(getReserva).toHaveBeenCalledTimes(2));
  });

  test("recusa por mudança no caminho fecha o painel: o próximo toque não desfaz outra etapa", async () => {
    comFicha({ status: "CONCLUIDA", nextStatuses: [], undoTo: "CHEGOU" });
    vi.mocked(desfazerStatus).mockRejectedValue(new ApiError("Alterada por outra pessoa.", 409));
    abrirDetalhe();
    await esperarFicha();
    fireEvent.click(botao("Desfazer (voltar para Chegou)"));
    fireEvent.change(screen.getByLabelText("Motivo para desfazer"), { target: { value: "Toque errado" } });
    fireEvent.click(botao("Confirmar volta"));
    expect(await within(acoes()).findByRole("alert")).toHaveTextContent("Alterada por outra pessoa");
    semBotao("Confirmar volta");
  });

  test("o motivo respeita o limite do servidor", async () => {
    abrirDetalhe();
    await esperarFicha();
    fireEvent.click(botao("Cancelar reserva"));
    expect(screen.getByLabelText("Motivo do cancelamento")).toHaveAttribute("maxlength", "300");
  });

  test("toque duplo registra uma vez só", async () => {
    vi.mocked(fazerCheckIn).mockReturnValue(new Promise(() => undefined));
    abrirDetalhe();
    await esperarFicha();
    const chegou = botao(/^Chegou/);
    fireEvent.click(chegou);
    fireEvent.click(chegou);
    expect(fazerCheckIn).toHaveBeenCalledTimes(1);
    expect(chegou).toBeDisabled();
  });
});
