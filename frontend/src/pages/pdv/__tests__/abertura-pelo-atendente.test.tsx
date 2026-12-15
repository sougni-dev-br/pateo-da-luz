// Quem abre o turno: a abertura vai pela rota certa, o teclado da tela preenche o fundo e a gestão aceita quem a loja deixou abrir.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, test, vi } from "vitest";

import { pdv, type EstadoPdv } from "../../../api/pdv";
import { GestaoNoAparelho } from "../GestaoNoAparelho";
import { AberturaDoTurno } from "../Pdv";

vi.mock("../useEuNoPdv", () => ({ useEuNoPdv: () => ({ pode: () => true, carregando: false, eu: null }) }));

const estado = {
  hoje: "2026-01-05", turno: null, turnosEmConferencia: [], modoCaixa: "FIXO",
  pontosCaixa: [{ id: "p1", nome: "Caixa 1", ativo: true }],
} as unknown as EstadoPdv;

const tecla = (nome: string) => fireEvent.click(screen.getByRole("button", { name: nome }));

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("abertura do turno", () => {
  test("o teclado da tela preenche o fundo de troco e o OK abre o caixa pela rota do gestor", async () => {
    const gestor = vi.spyOn(pdv, "abrirTurno").mockResolvedValue({ id: "t1" });
    const atendente = vi.spyOn(pdv, "abrirTurnoPeloAtendente").mockResolvedValue({ id: "t1" });
    const aoAbrir = vi.fn();
    render(<MemoryRouter><AberturaDoTurno estado={estado} podeAbrir aoAbrir={aoAbrir} noAparelho /></MemoryRouter>);
    tecla("1"); tecla("5"); tecla("0"); tecla(","); tecla("5");
    expect((screen.getByLabelText(/Fundo de troco/) as HTMLInputElement).value).toBe("150,5");
    fireEvent.click(screen.getByRole("button", { name: /Abrir caixa$/ }));
    await waitFor(() => expect(aoAbrir).toHaveBeenCalled());
    expect(gestor).toHaveBeenCalledWith({ numero: expect.any(Number), fundos: [{ pontoCaixaId: "p1", fundoTroco: "150.50" }] });
    expect(atendente).not.toHaveBeenCalled();
  });

  test("com a regra aberta, a abertura vai pela rota que confere a regra da loja", async () => {
    const gestor = vi.spyOn(pdv, "abrirTurno").mockResolvedValue({ id: "t1" });
    const atendente = vi.spyOn(pdv, "abrirTurnoPeloAtendente").mockResolvedValue({ id: "t1" });
    const aoAbrir = vi.fn();
    render(<MemoryRouter><AberturaDoTurno estado={estado} podeAbrir aoAbrir={aoAbrir} noAparelho pelaAtendente /></MemoryRouter>);
    tecla("2"); tecla("0"); tecla("0");
    fireEvent.click(screen.getByRole("button", { name: /Abrir caixa$/ }));
    await waitFor(() => expect(aoAbrir).toHaveBeenCalled());
    expect(atendente).toHaveBeenCalledWith({ numero: expect.any(Number), fundos: [{ pontoCaixaId: "p1", fundoTroco: "200.00" }] });
    expect(gestor).not.toHaveBeenCalled();
  });

  test("Apagar e Limpar corrigem o valor digitado", () => {
    render(<MemoryRouter><AberturaDoTurno estado={estado} podeAbrir aoAbrir={() => undefined} noAparelho /></MemoryRouter>);
    tecla("9"); tecla("8"); tecla("Apagar o último");
    expect((screen.getByLabelText(/Fundo de troco/) as HTMLInputElement).value).toBe("9");
    tecla("Limpar");
    expect((screen.getByLabelText(/Fundo de troco/) as HTMLInputElement).value).toBe("");
  });
});

describe("abrir o caixa pela gestão do aparelho", () => {
  const gestores = [{ id: "g1", nome: "Gerente" }];
  const abridores = [{ id: "a1", nome: "Atendente" }];
  const tela = (pelaAtendente: boolean) => render(
    <MemoryRouter><GestaoNoAparelho gestores={gestores} abridores={abridores} pelaAtendente={pelaAtendente} aoSair={() => undefined} abrirCaixa={<p>início</p>} /></MemoryRouter>,
  );

  test("com a regra aberta, quem a loja deixou abrir aparece junto do gestor", () => {
    tela(true);
    expect(screen.getByRole("button", { name: /Gerente/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Atendente/ })).toBeTruthy();
  });

  test("com a regra de sempre, só o gestor aparece", () => {
    tela(false);
    expect(screen.getByRole("button", { name: /Gerente/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Atendente/ })).toBeNull();
  });
});
