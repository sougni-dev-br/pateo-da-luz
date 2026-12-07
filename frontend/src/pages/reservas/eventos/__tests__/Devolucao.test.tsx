import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const sessao = vi.hoisted(() => ({ user: { id: "u1", role: "GESTAO_COMPLETA", modulePermissions: {} as Record<string, unknown> } }));
vi.mock("../../../../context/SessionContext", () => ({ useSession: () => sessao }));
vi.mock("../../../../api/reservationEvents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../api/reservationEvents")>()),
  getEvento: vi.fn(), getResponsaveis: vi.fn(), getParcelas: vi.fn(), registrarDevolucao: vi.fn(),
}));

import { getEvento, getParcelas, getResponsaveis, registrarDevolucao } from "../../../../api/reservationEvents";
import { VERSAO, evento, eventoSemValores, ficha, parcelas, reservaDoEvento } from "./fixtures";
import { abrirEvento, botao, esperarEvento, preencher, semBotao, soVer, tudo } from "./montarEvento";

const naoVeio = reservaDoEvento({ status: "NO_SHOW", date: "2026-11-28" });
const devolvido = { date: "2026-11-30", amount: 500, notes: "Devolvido por Pix" };
const comFicha = (o: Parameters<typeof ficha>[0] = {}) => vi.mocked(getEvento).mockResolvedValue(ficha({ reservation: naoVeio, ...o }));
const secao = () => screen.getByRole("region", { name: "Devolução ao cliente" });

beforeEach(() => {
  vi.clearAllMocks();
  sessao.user.modulePermissions = { "reservation-events": tudo, "reservation-events-values": tudo, reservations: tudo };
  vi.mocked(getResponsaveis).mockResolvedValue({ items: [] });
  vi.mocked(getParcelas).mockResolvedValue(parcelas());
  comFicha();
  vi.mocked(registrarDevolucao).mockResolvedValue(ficha({ reservation: naoVeio, event: evento({ hasRefund: true, refund: devolvido }) }));
});
afterEach(() => vi.restoreAllMocks());

describe("Evento: devolução ao cliente que não compareceu", () => {
  test("reserva que não é de não comparecimento não mostra a seção", async () => {
    comFicha({ reservation: reservaDoEvento() });
    abrirEvento();
    await esperarEvento();
    expect(screen.queryByRole("region", { name: "Devolução ao cliente" })).not.toBeInTheDocument();
  });

  test("sem devolução, explica que o evento continua na receita e registra com data, valor e observação", async () => {
    abrirEvento();
    await esperarEvento();
    expect(within(secao()).getByText(/continua na receita contratada/i)).toBeInTheDocument();
    fireEvent.click(botao("Registrar devolução"));
    preencher("Data da devolução", "2026-11-30");
    preencher("Valor devolvido (R$)", "50000");
    preencher("Observação", "Devolvido por Pix");
    fireEvent.click(botao("Salvar devolução"));
    await waitFor(() => expect(registrarDevolucao).toHaveBeenCalledWith("r1", { updatedAt: VERSAO, refund: devolvido }));
    expect(await within(secao()).findByText(/sai da receita contratada/i)).toBeInTheDocument();
  });

  test("data anterior ao dia do evento não é enviada", async () => {
    abrirEvento();
    await esperarEvento();
    fireEvent.click(botao("Registrar devolução"));
    preencher("Data da devolução", "2026-11-27");
    preencher("Valor devolvido (R$)", "50000");
    fireEvent.click(botao("Salvar devolução"));
    expect(await within(secao()).findByText(/anterior ao dia do evento/i)).toBeInTheDocument();
    expect(registrarDevolucao).not.toHaveBeenCalled();
  });

  test("valor vazio não é enviado", async () => {
    abrirEvento();
    await esperarEvento();
    fireEvent.click(botao("Registrar devolução"));
    fireEvent.click(botao("Salvar devolução"));
    expect(await within(secao()).findByText(/informe o valor/i)).toBeInTheDocument();
    expect(registrarDevolucao).not.toHaveBeenCalled();
  });

  test("devolução registrada mostra os dados e pode ser removida com confirmação", async () => {
    comFicha({ event: evento({ hasRefund: true, refund: devolvido }) });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.mocked(registrarDevolucao).mockResolvedValue(ficha({ reservation: naoVeio }));
    abrirEvento();
    await esperarEvento();
    expect(within(secao()).getByText("Devolvido por Pix")).toBeInTheDocument();
    expect(within(secao()).getByText(/30\/11\/2026/)).toBeInTheDocument();
    fireEvent.click(botao("Remover devolução"));
    await waitFor(() => expect(registrarDevolucao).toHaveBeenCalledWith("r1", { updatedAt: VERSAO, refund: null }));
  });

  test("sem ver valores, só diz se houve devolução", async () => {
    sessao.user.modulePermissions = { "reservation-events": tudo, reservations: tudo };
    comFicha({ canSeeValues: false, event: eventoSemValores({ hasRefund: true }) });
    abrirEvento();
    await esperarEvento();
    expect(within(secao()).getByText(/devolução registrada/i)).toBeInTheDocument();
    expect(within(secao()).getByText(/só aparecem para quem vê os valores/i)).toBeInTheDocument();
    semBotao("Remover devolução");
    semBotao("Registrar devolução");
  });

  test("vendo valores mas sem editar, não há botão", async () => {
    sessao.user.modulePermissions = { "reservation-events": tudo, "reservation-events-values": soVer, reservations: tudo };
    abrirEvento();
    await esperarEvento();
    semBotao("Registrar devolução");
  });
});
