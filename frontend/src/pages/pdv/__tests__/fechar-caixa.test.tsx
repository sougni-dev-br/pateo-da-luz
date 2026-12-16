// Fechar caixa no aparelho: aparece no menu quando há turno para fechar e leva de encerrar à contagem.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { pdv, type EuDoAparelho } from "../../../api/pdv";
import { FecharCaixaNoAparelho } from "../FecharCaixaNoAparelho";
import { MenuDoAparelho } from "../MenuDoAparelho";

vi.mock("../../../api/pdv", async (original) => {
  const real = await original<typeof import("../../../api/pdv")>();
  return { ...real, pdv: { turnosAFechar: vi.fn(), caixas: vi.fn(), encerrarVendas: vi.fn() } };
});
afterEach(() => vi.clearAllMocks());

const eu = (extra: Partial<EuDoAparelho> = {}) => ({
  aparelho: { id: "a1", nome: "Tablet" }, terminal: { id: "t1", nome: "Caixa", modo: "COMPARTILHADO", janelaSegundos: 30 },
  turnoAberto: false, ocupado: null, identificacao: null, pessoas: [], gestores: [], fechadores: [{ id: "p1", nome: "Atendente de Teste" }], ...extra,
}) as unknown as EuDoAparelho;
const menu = (dados: EuDoAparelho) => render(<MenuDoAparelho eu={dados} aoEscolher={() => {}} aoAtualizar={() => {}} />);

describe("Fechar caixa no aparelho", () => {
  test("com turno esperando conferência, o menu oferece fechar o caixa", () => {
    menu(eu({ turnoEmConferencia: true }));
    expect(screen.getByRole("button", { name: "Fechar caixa" })).toBeEnabled();
  });

  test("sem turno para fechar, não aparece", () => {
    menu(eu());
    expect(screen.queryByRole("button", { name: "Fechar caixa" })).not.toBeInTheDocument();
  });

  test("encerrar pede confirmação e não oferece abrir caixa novo", async () => {
    vi.mocked(pdv.turnosAFechar).mockResolvedValue({ turnos: ["t1"] });
    vi.mocked(pdv.caixas).mockResolvedValue({ turno: { id: "t1", numero: 1, modoCaixa: "POR_PESSOA", status: "ABERTO" }, podeConferir: false, possoEncerrar: true, caixas: [] });
    vi.mocked(pdv.encerrarVendas).mockResolvedValue({} as never);
    render(<FecharCaixaNoAparelho pessoa={{ id: "p1", nome: "Atendente de Teste" }} aoSair={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Encerrar as vendas" }));
    expect(pdv.encerrarVendas).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /Abrir o meu caixa/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Sim, encerrar as vendas" }));
    await waitFor(() => expect(pdv.encerrarVendas).toHaveBeenCalledWith("t1", undefined));
  });
});
