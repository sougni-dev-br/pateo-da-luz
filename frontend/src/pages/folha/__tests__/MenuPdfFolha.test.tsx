// Menu "PDF" da Folha. Dados fictícios.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { PayrollListItem } from "../../../api/client";
import { MenuPdfFolha } from "../MenuPdfFolha";

const pdf = vi.hoisted(() => ({ gerar: vi.fn(async () => undefined) }));
vi.mock("../pdfFolhaMes", async (original) => ({ ...(await original<object>()), gerarPdfFolhaMes: pdf.gerar }));

const item = (id: string, type: PayrollListItem["type"]) =>
  ({ id, type, employeeName: "Ana Souza", amount: "10.00", details: null, status: "PENDING" }) as PayrollListItem;

describe("MenuPdfFolha", () => {
  it("oferece a folha completa e só os tipos do mês, e gera o escolhido", async () => {
    const itens = [item("1", "SALARIO"), item("2", "ADIANTAMENTO")];
    render(<MenuPdfFolha itens={itens} year={2026} month={10} onErro={vi.fn()} />);
    fireEvent.keyDown(screen.getByRole("button", { name: /PDF/ }), { key: "Enter" });
    expect((await screen.findAllByRole("menuitem")).map((e) => e.textContent)).toEqual([
      "Folha completa (2)", "Adiantamento (1)", "Salário (1)",
    ]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Salário (1)" }));
    await waitFor(() => expect(pdf.gerar).toHaveBeenCalledWith(itens, { year: 2026, month: 10, secao: "SALARIO" }));
  });

  it("fica desligado sem lançamento", () => {
    render(<MenuPdfFolha itens={[]} year={2026} month={10} onErro={vi.fn()} />);
    expect(screen.getByRole("button", { name: /PDF/ })).toHaveProperty("disabled", true);
  });
});
