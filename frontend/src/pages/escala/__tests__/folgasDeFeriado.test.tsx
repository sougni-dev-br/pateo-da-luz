import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import { FolgasDeFeriado, type SaldoFeriadoPessoa } from "../FolgasDeFeriado";

// Lista "Folgas de feriado a tirar" da Escala: quem tem saldo, de onde ele vem e quem tirou sem saldo.
const ANA: SaldoFeriadoPessoa = { id: "a", nome: "Ana Teste", saldo: 2, trabalhados: ["2026-11-02", "2026-11-20"], tiradas: [] };
const BIA: SaldoFeriadoPessoa = { id: "b", nome: "Bia Teste", saldo: 4, trabalhados: ["2026-10-12", "2026-11-02", "2026-11-15", "2026-11-20"], tiradas: [] };
const CAIO: SaldoFeriadoPessoa = { id: "c", nome: "Caio Teste", saldo: 0, trabalhados: ["2026-11-20"], tiradas: ["2026-11-25"] };
const DANI: SaldoFeriadoPessoa = { id: "d", nome: "Dani Teste", saldo: -1, trabalhados: [], tiradas: ["2026-11-10"] };

describe("Folgas de feriado a tirar", () => {
  test("mostra o total e as pessoas com saldo, da maior para a menor; quem está zerado não entra", () => {
    render(<FolgasDeFeriado pessoas={[ANA, BIA, CAIO]} podeEditar={false} onAjustar={vi.fn()} />);
    expect(screen.getByRole("heading", { name: /Folgas de feriado a tirar/i })).toBeTruthy();
    expect(screen.getByText(/6 folga\(s\) · 2 pessoa\(s\)/)).toBeTruthy();
    const linhas = screen.getAllByRole("listitem");
    expect(linhas.map((l) => within(l).getByText(/Teste/).textContent)).toEqual(["Bia Teste", "Ana Teste"]);
    expect(screen.queryByText("Caio Teste")).toBeNull();
  });

  test("cada pessoa mostra os feriados trabalhados e as folgas já tiradas", () => {
    render(<FolgasDeFeriado pessoas={[ANA, { ...CAIO, saldo: 1 }]} podeEditar={false} onAjustar={vi.fn()} />);
    expect(screen.getByText(/trabalhou 02\/11, 20\/11/)).toBeTruthy();
    expect(screen.getByText(/tirou 25\/11/)).toBeTruthy();
  });

  test("a parte que vem do ajuste manual aparece (saldo 2 com 1 feriado trabalhado = +1 manual)", () => {
    render(<FolgasDeFeriado pessoas={[{ id: "j", nome: "Jo Teste", saldo: 2, trabalhados: ["2026-11-20"], tiradas: [] }]} podeEditar={false} onAjustar={vi.fn()} />);
    expect(screen.getByText(/trabalhou 20\/11 · ajuste manual \+1/)).toBeTruthy();
  });

  test("saldo negativo aparece como folga tirada sem saldo", () => {
    render(<FolgasDeFeriado pessoas={[DANI]} podeEditar={false} onAjustar={vi.fn()} />);
    expect(screen.getByText(/Dani Teste/)).toBeTruthy();
    expect(screen.getByText(/tirou sem saldo/i)).toBeTruthy();
  });

  test("com permissão, ajusta o saldo à mão (+ e −)", () => {
    const onAjustar = vi.fn();
    render(<FolgasDeFeriado pessoas={[ANA]} podeEditar onAjustar={onAjustar} />);
    fireEvent.click(screen.getByRole("button", { name: /Mais uma folga de feriado para Ana Teste/i }));
    fireEvent.click(screen.getByRole("button", { name: /Menos uma folga de feriado para Ana Teste/i }));
    expect(onAjustar.mock.calls).toEqual([["a", 1], ["a", -1]]);
  });

  test("em tela cheia começa recolhida, só com o total", () => {
    render(<FolgasDeFeriado pessoas={[ANA]} podeEditar={false} onAjustar={vi.fn()} recolhidaDeInicio />);
    expect(screen.getByText(/2 folga\(s\) · 1 pessoa\(s\)/)).toBeTruthy();
    expect(screen.queryByRole("listitem")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /ver quem/i }));
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });

  test("recolhe e abre a lista; sem ninguém com saldo, diz que está tudo em dia", () => {
    const { rerender } = render(<FolgasDeFeriado pessoas={[ANA]} podeEditar={false} onAjustar={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /recolher/i }));
    expect(screen.queryByRole("listitem")).toBeNull();
    rerender(<FolgasDeFeriado pessoas={[CAIO]} podeEditar={false} onAjustar={vi.fn()} />);
    expect(screen.getByText(/ninguém tem folga de feriado a tirar/i)).toBeTruthy();
  });
});
