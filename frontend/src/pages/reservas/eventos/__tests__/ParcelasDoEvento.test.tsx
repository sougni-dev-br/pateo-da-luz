import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const sessao = vi.hoisted(() => ({ user: { id: "u1", role: "GESTAO_COMPLETA", modulePermissions: {} as Record<string, unknown> } }));
vi.mock("../../../../context/SessionContext", () => ({ useSession: () => sessao }));
vi.mock("../../../../api/reservationEvents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../api/reservationEvents")>()),
  getEvento: vi.fn(), getResponsaveis: vi.fn(), getParcelas: vi.fn(), lancarParcela: vi.fn(), alterarParcela: vi.fn(),
  pagarParcela: vi.fn(), estornarParcela: vi.fn(), cancelarParcela: vi.fn(),
}));

import { ApiError } from "../../../../api/client";
import { alterarParcela, cancelarParcela, estornarParcela, getEvento, getParcelas, getResponsaveis, lancarParcela, pagarParcela } from "../../../../api/reservationEvents";
import { VERSAO, evento, ficha, parcelas, reservaDoEvento } from "./fixtures";
import { abrirEvento, botao, esperarEvento, preencher, regiao, semBotao, soVer, tudo } from "./montarEvento";

const clicar = (name: string | RegExp) => fireEvent.click(botao(name));
const secao = () => regiao("Sinal e parcelas");
const abrirParcelas = async () => {
  abrirEvento();
  await esperarEvento();
  await screen.findByRole("list", { name: "Parcelas" });
};
const liberado = async (name: string) => {
  await waitFor(() => expect(botao(name)).toBeEnabled());
  clicar(name);
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 4, 13, 0));
  sessao.user.modulePermissions = { "reservation-events": tudo, "reservation-events-values": tudo, reservations: tudo };
  vi.mocked(getResponsaveis).mockResolvedValue({ items: [] });
  vi.mocked(getEvento).mockResolvedValue(ficha());
  vi.mocked(getParcelas).mockResolvedValue(parcelas());
  for (const gravacao of [lancarParcela, alterarParcela, pagarParcela, estornarParcela, cancelarParcela]) vi.mocked(gravacao).mockResolvedValue(parcelas());
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("Sinal e parcelas", () => {
  test("mostra totais, situação das parcelas e que nada vai ao financeiro", async () => {
    await abrirParcelas();
    for (const texto of [/R\$\s*4\.300,00/, /R\$\s*3\.800,00/, /Pendente/, /Paga/, /PIX/, /Só registro/]) expect(secao()).toHaveTextContent(texto);
  });

  test("sinal da reserva aparece e impede um segundo sinal", async () => {
    vi.mocked(getParcelas).mockResolvedValue(parcelas({ items: [], reservationDeposit: { amount: 200, date: "2026-12-01", paymentMethodId: "f1", methodLabel: "PIX", notes: null } }));
    abrirEvento();
    await esperarEvento();
    expect(await screen.findByText(/Sinal anotado na reserva/)).toBeInTheDocument();
    clicar("Lançar parcela");
    expect(screen.queryByRole("option", { name: "Sinal" })).not.toBeInTheDocument();
  });

  test("lança parcela com a versão do evento", async () => {
    await abrirParcelas();
    clicar("Lançar parcela");
    preencher("Valor (R$)", "80000");
    preencher("Vencimento", "2026-12-12");
    clicar("Salvar parcela");
    await waitFor(() => expect(lancarParcela).toHaveBeenCalledWith("r1", { eventUpdatedAt: VERSAO, kind: "PARCELA", amount: 800, dueDate: "2026-12-12", notes: null }));
    await waitFor(() => expect(getEvento).toHaveBeenCalledTimes(2));
  });

  test("parcela sem valor não é enviada", async () => {
    await abrirParcelas();
    clicar("Lançar parcela");
    clicar("Salvar parcela");
    expect(screen.getByRole("alert")).toHaveTextContent("valor");
    expect(lancarParcela).not.toHaveBeenCalled();
  });

  test("edita a parcela pendente com a versão dela", async () => {
    await abrirParcelas();
    clicar("Editar sinal");
    preencher("Valor (R$)", "120000");
    clicar("Salvar parcela");
    await waitFor(() => expect(alterarParcela).toHaveBeenCalledWith("r1", "pa1", { updatedAt: VERSAO, kind: "SINAL", amount: 1200, dueDate: "2026-12-08", notes: null }));
  });

  test("baixa usa hoje por padrão e a forma escolhida", async () => {
    await abrirParcelas();
    clicar("Dar baixa no sinal");
    preencher("Forma de pagamento", "f1");
    clicar("Confirmar baixa");
    await waitFor(() => expect(pagarParcela).toHaveBeenCalledWith("r1", "pa1", { updatedAt: VERSAO, paidDate: "2026-12-04", paymentMethodId: "f1" }));
  });

  test("estorno e cancelamento pedem confirmação", async () => {
    const confirmar = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
    await abrirParcelas();
    clicar("Estornar parcela 2");
    expect(estornarParcela).not.toHaveBeenCalled();
    clicar("Estornar parcela 2");
    await waitFor(() => expect(estornarParcela).toHaveBeenCalledWith("r1", "pa2", VERSAO));
    await liberado("Cancelar sinal");
    await waitFor(() => expect(cancelarParcela).toHaveBeenCalledWith("r1", "pa1", VERSAO));
    expect(confirmar).toHaveBeenCalledTimes(3);
  });

  test("evento perdido: só estornar e cancelar", async () => {
    vi.mocked(getEvento).mockResolvedValue(ficha({ reservation: reservaDoEvento({ status: "CANCELADA" }), event: evento({ commercialStatus: "PERDIDO", lostReason: "DATA", nextStatuses: [] }) }));
    await abrirParcelas();
    semBotao("Lançar parcela");
    semBotao("Dar baixa no sinal");
    semBotao("Editar sinal");
    expect(botao("Cancelar sinal")).toBeInTheDocument();
    expect(botao("Estornar parcela 2")).toBeInTheDocument();
  });

  test("só ver valores: nenhuma ação", async () => {
    sessao.user.modulePermissions = { "reservation-events": soVer, "reservation-events-values": soVer };
    await abrirParcelas();
    for (const nome of ["Lançar parcela", /parcela \d/, /sinal/]) semBotao(nome);
  });

  test("conflito recarrega as parcelas a pedido", async () => {
    vi.mocked(pagarParcela).mockRejectedValue(new ApiError("Esta parcela foi alterada por outra pessoa.", 409, { stale: true }));
    await abrirParcelas();
    clicar("Dar baixa no sinal");
    clicar("Confirmar baixa");
    fireEvent.click(await screen.findByRole("button", { name: "Carregar a versão atual" }));
    await waitFor(() => expect(getParcelas).toHaveBeenCalledTimes(2));
  });

  test("falha ao carregar parcelas não vira lista vazia", async () => {
    vi.mocked(getParcelas).mockRejectedValue(new Error("Parcelas indisponíveis"));
    abrirEvento();
    await esperarEvento();
    expect(await screen.findByText("Parcelas indisponíveis")).toBeInTheDocument();
    expect(screen.queryByText("Nenhuma parcela lançada.")).not.toBeInTheDocument();
  });
});

describe("Sinal e parcelas: releitura e descarte", () => {
  test("enquanto o evento é relido depois de gravar, nada novo abre e a lista não pisca", async () => {
    await abrirParcelas();
    vi.mocked(getEvento).mockReturnValue(new Promise(() => {}));
    clicar("Lançar parcela");
    preencher("Valor (R$)", "80000");
    preencher("Vencimento", "2026-12-12");
    clicar("Salvar parcela");
    await waitFor(() => expect(getEvento).toHaveBeenCalledTimes(2));
    expect(botao("Lançar parcela")).toBeDisabled();
    expect(botao("Editar orçamento")).toBeDisabled();
    expect(screen.getByRole("list", { name: "Parcelas" })).toBeInTheDocument();
  });

  test("a versão nova do evento, já trazida pela gravação, não relê as parcelas", async () => {
    const nova = "2026-12-04T16:00:00.000Z";
    vi.mocked(getEvento).mockResolvedValueOnce(ficha()).mockResolvedValue(ficha({ event: evento({ updatedAt: nova }) }));
    vi.mocked(lancarParcela).mockResolvedValue(parcelas({ eventUpdatedAt: nova }));
    await abrirParcelas();
    clicar("Lançar parcela");
    preencher("Valor (R$)", "80000");
    preencher("Vencimento", "2026-12-12");
    clicar("Salvar parcela");
    await waitFor(() => expect(botao("Lançar parcela")).toBeEnabled());
    expect(getParcelas).toHaveBeenCalledTimes(1);
  });

  test("qualquer recusa por conflito oferece a versão atual", async () => {
    vi.mocked(pagarParcela).mockRejectedValue(new ApiError("Esta parcela não está pendente.", 409));
    await abrirParcelas();
    clicar("Dar baixa no sinal");
    clicar("Confirmar baixa");
    expect(await screen.findByRole("button", { name: "Carregar a versão atual" })).toBeInTheDocument();
  });

  test("o sinal é anunciado como sinal", async () => {
    await abrirParcelas();
    for (const nome of ["Dar baixa no sinal", "Editar sinal", "Cancelar sinal"]) expect(botao(nome)).toBeInTheDocument();
  });

  test("baixa preenchida pede confirmação para descartar", async () => {
    const confirmar = vi.spyOn(window, "confirm").mockReturnValue(false);
    await abrirParcelas();
    clicar("Dar baixa no sinal");
    preencher("Forma de pagamento", "f1");
    clicar("Voltar");
    expect(confirmar).toHaveBeenCalled();
    expect(screen.getByLabelText("Forma de pagamento")).toHaveValue("f1");
  });
});
