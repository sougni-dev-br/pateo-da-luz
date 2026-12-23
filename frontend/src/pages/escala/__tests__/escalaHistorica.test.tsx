import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../../api/client", () => ({
  getEmployees: vi.fn(),
  getEscalaHistorica: vi.fn(),
  baixarEscalaHistoricaCsv: vi.fn(),
  salvarArquivo: vi.fn(),
}));

import { baixarEscalaHistoricaCsv, getEmployees, getEscalaHistorica, salvarArquivo } from "../../../api/client";
import { EscalaHistorica } from "../../EscalaHistorica";

const emp = (id: string, firstName: string, isActive: boolean) => ({ id, firstName, lastName: "Silva", displayName: null, isActive });
const consulta = {
  funcionario: { id: "e2", nome: "Vitória Silva", setor: "Salão", ativo: false, admissao: "2026-01-10", desligamento: "2026-07-24" },
  from: "2026-07-04", to: "2026-07-05",
  dias: [
    { date: "2026-07-04", diaSemana: 6, situacao: "ATESTADO", origem: "ESCALA", feriado: null, diaDoDesligamento: false, divergencia: null },
    { date: "2026-07-05", diaSemana: 0, situacao: "SEM_REGISTRO", origem: "NENHUMA", feriado: null, diaDoDesligamento: false, divergencia: null },
  ],
  resumo: { ATESTADO: 1, SEM_REGISTRO: 1, total: 2 },
};

beforeEach(() => {
  vi.clearAllMocks();
  (getEmployees as ReturnType<typeof vi.fn>).mockResolvedValue([emp("e1", "Ana", true), emp("e2", "Vitória", false)]);
  (getEscalaHistorica as ReturnType<typeof vi.fn>).mockResolvedValue(consulta);
  (baixarEscalaHistoricaCsv as ReturnType<typeof vi.fn>).mockResolvedValue(new Blob(["x"]));
});

const abrir = () => render(<MemoryRouter><EscalaHistorica /></MemoryRouter>);

describe("Escala histórica", () => {
  test("lista também os desligados e só consulta com funcionário escolhido", async () => {
    abrir();
    expect(await screen.findByRole("option", { name: /Vitória Silva \(desligado\)/ })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Consultar" }) as HTMLButtonElement).disabled).toBe(true);
  });

  test("consulta e mostra resumo, situação e origem de cada dia", async () => {
    abrir();
    await screen.findByRole("option", { name: /Vitória/ });
    fireEvent.change(screen.getByLabelText("Funcionário"), { target: { value: "e2" } });
    fireEvent.change(screen.getByLabelText("De"), { target: { value: "2026-07-04" } });
    fireEvent.change(screen.getByLabelText("Até"), { target: { value: "2026-07-05" } });
    fireEvent.click(screen.getByRole("button", { name: "Consultar" }));
    expect(await screen.findByText(/desligamento 24\/07\/2026/)).toBeTruthy();
    expect(getEscalaHistorica).toHaveBeenCalledWith("e2", "2026-07-04", "2026-07-05");
    expect(screen.getAllByText("Atestado").length).toBeGreaterThan(0);
    expect(screen.getByText("Escala do ERP")).toBeTruthy();
    expect(screen.getAllByText("Sem registro").length).toBeGreaterThan(0);
  });

  test("mostra a mensagem quando a consulta falha", async () => {
    (getEscalaHistorica as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("Período grande demais"));
    abrir();
    await screen.findByRole("option", { name: /Vitória/ });
    fireEvent.change(screen.getByLabelText("Funcionário"), { target: { value: "e1" } });
    fireEvent.click(screen.getByRole("button", { name: "Consultar" }));
    expect(await screen.findByText("Período grande demais")).toBeTruthy();
  });

  test("baixa a planilha do período escolhido", async () => {
    abrir();
    await screen.findByRole("option", { name: /Vitória/ });
    fireEvent.change(screen.getByLabelText("Funcionário"), { target: { value: "e2" } });
    fireEvent.change(screen.getByLabelText("De"), { target: { value: "2026-07-01" } });
    fireEvent.change(screen.getByLabelText("Até"), { target: { value: "2026-07-31" } });
    fireEvent.click(screen.getByRole("button", { name: /Baixar planilha/ }));
    await waitFor(() => expect(salvarArquivo).toHaveBeenCalled());
    expect(baixarEscalaHistoricaCsv).toHaveBeenCalledWith("e2", "2026-07-01", "2026-07-31");
    expect((salvarArquivo as ReturnType<typeof vi.fn>).mock.calls[0][1]).toBe("escala-historica-2026-07-01-a-2026-07-31.csv");
  });
});
