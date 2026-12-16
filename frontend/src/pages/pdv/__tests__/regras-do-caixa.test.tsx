// Opções da loja para o caixa: sangria (desligada ou com senha) e quem abriu conferindo o próprio caixa.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { pdv, type CaixaDoTurno, type CaixasDoTurno as Lista } from "../../../api/pdv";
import { CaixasDoTurno, Movimento } from "../CaixasDoTurno";

vi.mock("../../../api/pdv", async (original) => {
  const real = await original<typeof import("../../../api/pdv")>();
  return { ...real, pdv: { movimento: vi.fn(), supervisores: vi.fn(), conferirCaixa: vi.fn() } };
});
afterEach(() => vi.clearAllMocks());

const caixa = (extra: Partial<CaixaDoTurno> = {}) => ({
  id: "c1", turnoId: "t1", modo: "FIXO", pontoCaixaId: "p1", responsavelId: "ana", fundoTroco: "100.00", status: "ABERTO",
  abertoEm: "2026-12-16T12:00:00Z", entregueEm: null, entreguePorId: null, conferidoEm: null, conferidoPorId: null,
  justificativaDiferenca: null, observacao: null, legado: false, meu: true, nome: "Caixa 1", responsavel: "Ana",
  entreguePor: null, conferidoPor: null, conferencia: null, ...extra,
}) as CaixaDoTurno;

const lista = (sangria: Lista["sangria"], c = caixa()): Lista => ({
  turno: { id: "t1", modoCaixa: "FIXO", status: "ABERTO" }, podeConferir: false, sangria, caixas: [c],
});

const preencher = (valor: string) => {
  fireEvent.change(screen.getByLabelText("Valor (R$)"), { target: { value: valor } });
  fireEvent.change(screen.getByLabelText("Motivo"), { target: { value: "depósito no cofre" } });
  fireEvent.click(screen.getByRole("button", { name: "Registrar" }));
};

describe("sangria conforme a loja", () => {
  test("desligada: só há suprimento", () => {
    render(<Movimento turnoId="t1" caixas={lista({ ativa: false, senha: "NUNCA", semSenhaAte: "0.00" })} aoSalvar={() => {}} />);
    expect(screen.queryByRole("radio", { name: /Sangria/ })).not.toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Suprimento/ })).toBeChecked();
  });

  test("acima do valor: pede a senha antes de registrar", async () => {
    vi.mocked(pdv.supervisores).mockResolvedValue([{ id: "g1", nome: "Gerente" }]);
    render(<Movimento turnoId="t1" caixas={lista({ ativa: true, senha: "ACIMA_DO_VALOR", semSenhaAte: "50.00" })} aoSalvar={() => {}} />);
    preencher("50,01");
    expect(await screen.findByText("Autorizar sangria")).toBeInTheDocument();
    expect(pdv.movimento).not.toHaveBeenCalled();
  });

  test("até o valor: registra direto", async () => {
    vi.mocked(pdv.movimento).mockResolvedValue({} as never);
    render(<Movimento turnoId="t1" caixas={lista({ ativa: true, senha: "ACIMA_DO_VALOR", semSenhaAte: "50.00" })} aoSalvar={() => {}} />);
    preencher("50,00");
    await waitFor(() => expect(pdv.movimento).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("Autorizar sangria")).not.toBeInTheDocument();
  });
});

describe("conferir o próprio caixa", () => {
  const entregue = (confiroOProprio: boolean) => caixa({
    status: "ENTREGUE", entreguePorId: "ana", entreguePor: "Ana", confiroOProprio,
    conferencia: { contagens: [{ forma: "DINHEIRO", esperado: "100.00", contado: "100.00", contadoConferencia: null, diferenca: "0.00" }], movimentos: [] },
  });
  const tela = (c: CaixaDoTurno) => render(<CaixasDoTurno lista={lista(undefined, c)} euId="ana" podeEntregar aoMudar={() => {}} />);

  test("quando a loja deixa, mostra a conferência avisando que fica marcada", () => {
    tela(entregue(true));
    expect(screen.getByText(/conferir o próprio/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Confirmar conferência/ })).toBeInTheDocument();
  });

  test("sem a regra, continua pedindo outra pessoa", () => {
    tela(entregue(false));
    expect(screen.getByText(/outra pessoa confere/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Confirmar conferência/ })).not.toBeInTheDocument();
  });
});
