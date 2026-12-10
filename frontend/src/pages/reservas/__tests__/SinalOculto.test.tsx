import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const sessao = vi.hoisted(() => ({ user: { id: "u1", role: "GESTAO_COMPLETA", modulePermissions: {} as Record<string, unknown> } }));
vi.mock("../../../context/SessionContext", () => ({ useSession: () => sessao }));
vi.mock("../../../api/reservations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/reservations")>()),
  getOpcoesDeReserva: vi.fn(), getReserva: vi.fn(), editarReserva: vi.fn(), getAgendaDeReservas: vi.fn(), getConfiguracaoDeReservas: vi.fn(),
}));

import { editarReserva, getAgendaDeReservas, getConfiguracaoDeReservas, getOpcoesDeReserva, getReserva } from "../../../api/reservations";
import { HideValuesProvider } from "../../../design-system";
import { AgendaReservas } from "../AgendaReservas";
import { consumo, ficha, opcoes, reserva } from "./fixtures";
import { abrirDetalhe, esperarFicha, tudo } from "./montarDetalhe";

const oculta = () => ficha({
  eventStatus: "ORCAMENTO", deposit: null, depositHidden: true, status: "CHEGOU", actualPeople: 4,
  consumption: consumo({ total: 900, paidTotal: 100, deposit: null, difference: null }),
});
const AVISO = /só aparece para quem tem a permissão de valores de eventos/i;

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 4, 13, 0));
  sessao.user.modulePermissions = { reservations: tudo };
  vi.mocked(getOpcoesDeReserva).mockResolvedValue(opcoes());
  vi.mocked(getConfiguracaoDeReservas).mockResolvedValue(opcoes());
  vi.mocked(getReserva).mockResolvedValue(oculta());
  vi.mocked(editarReserva).mockResolvedValue(oculta());
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("sinal oculto numa reserva com evento", () => {
  test("a ficha diz por que o sinal não aparece e não mostra o que falta receber", async () => {
    abrirDetalhe();
    await esperarFicha();
    expect(screen.getByRole("region", { name: "Dados da reserva" })).toHaveTextContent(AVISO);
    const totais = screen.getByRole("group", { name: "Totais da mesa" });
    expect(totais).toHaveTextContent(/R\$\s*900,00/);
    expect(totais).toHaveTextContent(/R\$\s*100,00/);
    expect(totais).not.toHaveTextContent(/R\$\s*800,00/);
    expect(totais).toHaveTextContent(/Falta receber.*permissão de valores/i);
  });

  test("na edição não há campos de sinal, e salvar não manda sinal", async () => {
    abrirDetalhe();
    await esperarFicha();
    fireEvent.click(await screen.findByRole("button", { name: "Editar reserva" }));
    await screen.findByRole("form", { name: "Editar reserva" });
    expect(screen.queryByLabelText("Sinal pago")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Sem sinal")).not.toBeInTheDocument();
    expect(screen.getByRole("form", { name: "Editar reserva" })).toHaveTextContent(AVISO);
    fireEvent.change(screen.getByLabelText("Mesas"), { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar alterações" }));
    await waitFor(() => expect(editarReserva).toHaveBeenCalledWith("r1", expect.objectContaining({ tables: "12", deposit: null, keepDeposit: true })));
  });

  test("a agenda marca a reserva em vez de calar", async () => {
    vi.mocked(getAgendaDeReservas).mockResolvedValue({ items: [reserva({ deposit: null, depositHidden: true })], occupancy: [] });
    render(
      <HideValuesProvider>
        <MemoryRouter initialEntries={["/reservas/agenda?data=2026-12-04"]}><AgendaReservas /></MemoryRouter>
      </HideValuesProvider>,
    );
    expect((await screen.findAllByText("Sinal: sem acesso")).length).toBeGreaterThan(0);
  });
});
