import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const sessao = vi.hoisted(() => ({ user: { id: "u1", role: "GESTAO_COMPLETA", modulePermissions: {} as Record<string, unknown> } }));
vi.mock("../../../context/SessionContext", () => ({ useSession: () => sessao }));
vi.mock("../../../api/reservations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/reservations")>()),
  getOpcoesDeReserva: vi.fn(), getReserva: vi.fn(), editarReserva: vi.fn(),
}));

import { ApiError } from "../../../api/client";
import { editarReserva, getOpcoesDeReserva, getReserva } from "../../../api/reservations";
import { ficha, opcoes } from "./fixtures";
import { abrirDetalhe, esperarFicha, tudo } from "./montarDetalhe";

const botao = (name: string | RegExp) => screen.getByRole("button", { name });
const digitar = (rotulo: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(rotulo), { target: { value } });
const editar = async () => {
  abrirDetalhe();
  await esperarFicha();
  fireEvent.click(await screen.findByRole("button", { name: "Editar reserva" }));
  await screen.findByRole("form", { name: "Editar reserva" });
};
const semFormulario = () => expect(screen.queryByRole("form", { name: "Editar reserva" })).not.toBeInTheDocument();

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 4, 13, 0));
  sessao.user.modulePermissions = { reservations: tudo };
  vi.mocked(getOpcoesDeReserva).mockResolvedValue(opcoes());
  vi.mocked(getReserva).mockResolvedValue(ficha());
  vi.mocked(editarReserva).mockResolvedValue(ficha({ tables: "12", updatedAt: "2026-12-04T16:00:00.000Z" }));
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("Editar a reserva", () => {
  test("envia a reserva completa, com o sinal registrado agora", async () => {
    await editar();
    expect(botao("Salvar alterações")).toBeDisabled();
    digitar("Mesas", " 12 ");
    fireEvent.click(screen.getByLabelText("Sinal pago"));
    digitar("Valor do sinal (R$)", "15000");
    digitar("Forma de pagamento", "f1");
    fireEvent.click(botao("Salvar alterações"));
    await waitFor(() => expect(editarReserva).toHaveBeenCalledWith("r1", {
      typeId: "t1", date: "2026-12-04", shift: "ALMOCO", arrivalTime: "12:30", adults: 4, childrenPaid: 1, childrenFree: 0,
      areaId: null, tables: "12", channel: "TELEFONE", occasion: null, onSiteContactName: null, onSiteContactPhone: null,
      dietaryRestrictions: null, needsHighChair: false, needsAccessibility: false, bringsCake: false, needsDecoration: false,
      notes: "Mesa perto da janela", billingMode: null, courtesyPeople: 0, courtesyNotes: null,
      deposit: { amount: 150, date: "2026-12-04", paymentMethodId: "f1", notes: null }, updatedAt: "2026-12-01T13:00:00.000Z",
    }));
    expect(await screen.findByText("Reserva atualizada.")).toBeInTheDocument();
    semFormulario();
  });

  test("a forma de um sinal antigo continua escolhida mesmo fora da lista", async () => {
    vi.mocked(getReserva).mockResolvedValue(ficha({ deposit: { amount: 80, date: "2026-12-01", paymentMethodId: "antiga", methodLabel: "Forma antiga", notes: null } }));
    await editar();
    expect(screen.getByLabelText("Forma de pagamento")).toHaveValue("antiga");
    digitar("Mesas", "3");
    fireEvent.click(botao("Salvar alterações"));
    await waitFor(() => expect(vi.mocked(editarReserva).mock.calls[0][1].deposit).toEqual({ amount: 80, date: "2026-12-01", paymentMethodId: "antiga", notes: null }));
  });

  test("valida antes de enviar", async () => {
    await editar();
    fireEvent.click(screen.getByLabelText("Sinal pago"));
    fireEvent.click(botao("Salvar alterações"));
    expect(screen.getByRole("alert")).toHaveTextContent("Informe o valor do sinal.");
    expect(editarReserva).not.toHaveBeenCalled();
  });

  test("depois da chegada, data e turno ficam travados", async () => {
    vi.mocked(getReserva).mockResolvedValue(ficha({ status: "CHEGOU", nextStatuses: ["CONCLUIDA"] }));
    await editar();
    expect(screen.getByLabelText("Data")).toBeDisabled();
    expect(screen.getByLabelText("Turno")).toBeDisabled();
  });

  test("em evento, sem permissão de valores, sinal e cortesias ficam travados", async () => {
    vi.mocked(getReserva).mockResolvedValue(ficha({ eventStatus: "CONTRATO_ASSINADO" }));
    await editar();
    expect(screen.getByLabelText("Sinal pago")).toBeDisabled();
    expect(screen.getByLabelText("Cortesias (pessoas que não pagam)")).toBeDisabled();
    expect(screen.getByText(/só quem edita os valores de Eventos/)).toBeInTheDocument();
  });

  test("em evento, com permissão de valores, o sinal pode mudar", async () => {
    sessao.user.modulePermissions = { reservations: tudo, "reservation-events-values": tudo };
    vi.mocked(getReserva).mockResolvedValue(ficha({ eventStatus: "CONTRATO_ASSINADO" }));
    await editar();
    expect(screen.getByLabelText("Sinal pago")).toBeEnabled();
  });

  test("tela desatualizada mantém o digitado e oferece recarregar", async () => {
    vi.mocked(editarReserva).mockRejectedValue(new ApiError("A reserva mudou enquanto você editava.", 409, { stale: true }));
    await editar();
    digitar("Mesas", "9");
    fireEvent.click(botao("Salvar alterações"));
    expect(await screen.findByRole("alert")).toHaveTextContent("A reserva mudou");
    expect(screen.getByLabelText("Mesas")).toHaveValue("9");
    fireEvent.click(botao("Carregar a versão atual"));
    await waitFor(() => expect(getReserva).toHaveBeenCalledTimes(2));
  });

  test("recusa por regra não oferece recarregar", async () => {
    vi.mocked(editarReserva).mockRejectedValue(new ApiError("O evento desta reserva já tem parcela de sinal.", 409));
    await editar();
    digitar("Mesas", "9");
    fireEvent.click(botao("Salvar alterações"));
    expect(await screen.findByRole("alert")).toHaveTextContent("parcela de sinal");
    expect(screen.queryByRole("button", { name: "Carregar a versão atual" })).not.toBeInTheDocument();
  });

  test("os limites dos campos são os do servidor; enquanto salva, nada muda", async () => {
    vi.mocked(editarReserva).mockReturnValue(new Promise(() => undefined));
    await editar();
    expect(screen.getByLabelText("Mesas")).toHaveAttribute("maxlength", "60");
    expect(screen.getByLabelText("Observações")).toHaveAttribute("maxlength", "2000");
    digitar("Mesas", "9");
    fireEvent.click(botao("Salvar alterações"));
    expect(screen.getByLabelText("Mesas")).toBeDisabled();
  });

  test("fechar com alterações pede confirmação", async () => {
    const confirmar = vi.spyOn(window, "confirm").mockReturnValue(false);
    await editar();
    digitar("Mesas", "9");
    fireEvent.click(botao("Fechar sem salvar"));
    expect(screen.getByRole("form", { name: "Editar reserva" })).toBeInTheDocument();
    confirmar.mockReturnValue(true);
    fireEvent.click(botao("Fechar sem salvar"));
    semFormulario();
  });
});
