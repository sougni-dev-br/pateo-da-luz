import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../../api/reservations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/reservations")>()),
  getConfiguracaoDeReservas: vi.fn(),
  salvarRegrasDeReserva: vi.fn(),
  salvarItemDeCadastro: vi.fn(),
}));

import { getConfiguracaoDeReservas, salvarItemDeCadastro, salvarRegrasDeReserva } from "../../../api/reservations";
import { ConfiguracoesReservas } from "../ConfiguracoesReservas";
import { opcoes } from "./fixtures";

const abrir = () => render(<ConfiguracoesReservas />);
const secao = (nome: string) => within(screen.getByRole("region", { name: nome }));
const preencher = (campo: HTMLElement, valor: string) => fireEvent.change(campo, { target: { value: valor } });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getConfiguracaoDeReservas).mockResolvedValue(opcoes());
  vi.mocked(salvarRegrasDeReserva).mockResolvedValue(opcoes());
  vi.mocked(salvarItemDeCadastro).mockResolvedValue({ id: "novo" });
});

describe("Configurações de reservas", () => {
  test("salva turnos e regras por inteiro", async () => {
    abrir();
    await screen.findByRole("region", { name: "Turnos e regras" });
    const regras = secao("Turnos e regras");
    preencher(regras.getByLabelText("Capacidade do Happy hour"), "40");
    preencher(regras.getByLabelText("Capacidade do Almoço"), "");
    preencher(regras.getByLabelText("Aviso de lotação (%)"), "90");
    fireEvent.click(regras.getByRole("button", { name: "Salvar turnos e regras" }));
    await waitFor(() => expect(salvarRegrasDeReserva).toHaveBeenCalledWith({
      childFreeMaxAge: 5, childPaidMaxAge: 10, occupancyWarningPct: 90, guestDeadlineAlertDays: 7, installmentAlertDays: 7,
      shifts: [
        { shift: "ALMOCO", capacity: null, startTime: "11:30", endTime: "15:00" },
        { shift: "HAPPY_HOUR", capacity: 40, startTime: null, endTime: null },
        { shift: "JANTAR", capacity: 100, startTime: "18:00", endTime: "23:00" },
      ],
    }));
    expect(await screen.findByText("Turnos e regras salvos.")).toBeInTheDocument();
  });

  test("sem regras gravadas, parte dos valores padrão", async () => {
    vi.mocked(getConfiguracaoDeReservas).mockResolvedValue(opcoes({ settings: {} }));
    abrir();
    expect(await screen.findByLabelText("Aviso de lotação (%)")).toHaveValue(80);
    expect(screen.getByLabelText("Criança isenta até (anos)")).toHaveValue(null);
  });

  test("valor inválido avisa sem gravar, em vez de apagar o que estava salvo", async () => {
    abrir();
    await screen.findByRole("region", { name: "Turnos e regras" });
    const regras = secao("Turnos e regras");
    preencher(regras.getByLabelText("Aviso de lotação (%)"), "");
    fireEvent.click(regras.getByRole("button", { name: "Salvar turnos e regras" }));
    expect(regras.getByText("Informe o aviso de lotação, de 1 a 100%.")).toBeInTheDocument();
    preencher(regras.getByLabelText("Aviso de lotação (%)"), "80");
    preencher(regras.getByLabelText("Capacidade do Jantar"), "0");
    fireEvent.click(regras.getByRole("button", { name: "Salvar turnos e regras" }));
    expect(regras.getByText(/A capacidade é um número inteiro maior que zero/)).toBeInTheDocument();
    expect(salvarRegrasDeReserva).not.toHaveBeenCalled();
  });

  test("cria um tipo de reserva", async () => {
    abrir();
    await screen.findByRole("region", { name: "Tipos de reserva" });
    const tipos = secao("Tipos de reserva");
    fireEvent.click(tipos.getByRole("button", { name: "Novo tipo" }));
    preencher(tipos.getByLabelText("Nome"), "Confraternização");
    preencher(tipos.getByLabelText("Cor"), "#276749");
    preencher(tipos.getByLabelText("Turno sugerido"), "ALMOCO");
    fireEvent.click(tipos.getByLabelText("É evento (permite orçamento)"));
    fireEvent.click(tipos.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(salvarItemDeCadastro).toHaveBeenCalledWith(
      "types", { name: "Confraternização", color: "#276749", isEvent: true, defaultShift: "ALMOCO", isActive: true, sortOrder: 2 }, undefined,
    ));
    expect(getConfiguracaoDeReservas).toHaveBeenCalledTimes(2);
  });

  test("editar envia o registro inteiro", async () => {
    abrir();
    await screen.findByRole("region", { name: "Ambientes" });
    const ambientes = secao("Ambientes");
    fireEvent.click(ambientes.getByRole("button", { name: "Editar Salão principal" }));
    preencher(ambientes.getByLabelText("Capacidade"), "70");
    fireEvent.click(ambientes.getByLabelText("Ativo"));
    fireEvent.click(ambientes.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(salvarItemDeCadastro).toHaveBeenCalledWith(
      "areas", { name: "Salão principal", capacity: 70, isActive: false, sortOrder: 0 }, "a1",
    ));
  });

  test("erro ao salvar fica na tela e mantém o formulário", async () => {
    vi.mocked(salvarItemDeCadastro).mockRejectedValueOnce(new Error("Já existe uma origem com este nome."));
    abrir();
    await screen.findByRole("region", { name: "Como o cliente conheceu" });
    const origens = secao("Como o cliente conheceu");
    fireEvent.click(origens.getByRole("button", { name: "Nova origem" }));
    preencher(origens.getByLabelText("Nome"), "Indicação");
    fireEvent.click(origens.getByRole("button", { name: "Salvar" }));
    expect(await origens.findByText("Já existe uma origem com este nome.")).toBeInTheDocument();
    expect(origens.getByLabelText("Nome")).toHaveValue("Indicação");
  });

  test("erro ao carregar não mostra listas vazias", async () => {
    vi.mocked(getConfiguracaoDeReservas).mockRejectedValueOnce(new Error("Sem conexão."));
    abrir();
    expect(await screen.findByText("Sem conexão.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Ambientes" })).not.toBeInTheDocument();
  });
});
