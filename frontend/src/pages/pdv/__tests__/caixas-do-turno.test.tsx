import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { pdv, type CaixaDoTurno, type CaixasDoTurno as Lista } from "../../../api/pdv";
import { CaixasDoTurno } from "../CaixasDoTurno";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: { entregarCaixa: vi.fn(async () => ({})), conferirCaixa: vi.fn(async () => ({})), abrirMeuCaixa: vi.fn(async () => ({})) },
}));

const caixa = (c: Partial<CaixaDoTurno>): CaixaDoTurno => ({
  id: "cx1", turnoId: "t1", modo: "FIXO", nome: "Caixa principal", pontoCaixaId: "p1", responsavelId: "u-abriu", responsavel: "Pessoa A",
  fundoTroco: "100.00", status: "ABERTO", abertoEm: "2026-12-07T12:00:00.000Z", entregueEm: null, entreguePorId: null, entreguePor: null,
  conferidoEm: null, conferidoPorId: null, conferidoPor: null, justificativaDiferenca: null, observacao: null, legado: false, meu: false,
  conferencia: null, ...c,
});
const lista = (caixas: CaixaDoTurno[], extra: Partial<Lista> = {}): Lista => ({
  turno: { id: "t1", modoCaixa: "FIXO", status: "ABERTO" }, podeConferir: false, caixas, ...extra,
});
const emConferencia = { turno: { id: "t1", modoCaixa: "FIXO" as const, status: "EM_CONFERENCIA" as const } };
const conferencia = {
  contagens: [{ forma: "DINHEIRO" as const, esperado: "250.00", contado: "240.00", contadoConferencia: null, diferenca: "-10.00" }],
  movimentos: [],
};

afterEach(() => vi.clearAllMocks());

describe("caixas do turno", () => {
  test("entrega às cegas: pede a contagem sem mostrar o esperado e exige o dinheiro", async () => {
    render(<CaixasDoTurno lista={lista([caixa({})], emConferencia)} euId="u-caixa" podeEntregar aoMudar={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: "Contar e entregar" }));
    expect(screen.queryByText(/esperado/i, { selector: "td, th, span, strong" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Entregar o caixa" }));
    expect(await screen.findByText(/Informe o dinheiro da gaveta/)).toBeTruthy();
    expect(pdv.entregarCaixa).not.toHaveBeenCalled();
  });

  test("entrega envia só as formas preenchidas, em texto com 2 casas", async () => {
    const confirmar = vi.spyOn(window, "confirm");
    const aoMudar = vi.fn();
    render(<CaixasDoTurno lista={lista([caixa({})], emConferencia)} euId="u-caixa" podeEntregar aoMudar={aoMudar} />);
    fireEvent.click(screen.getByRole("button", { name: "Contar e entregar" }));
    fireEvent.change(screen.getByLabelText("Dinheiro (R$)"), { target: { value: "240,5" } });
    fireEvent.click(screen.getByRole("button", { name: "Entregar o caixa" }));
    expect(await screen.findByText(/não recebe mais pagamentos/)).toBeTruthy();
    expect(pdv.entregarCaixa).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Sim, entregar o caixa" }));
    expect(confirmar).not.toHaveBeenCalled();
    await waitFor(() => expect(pdv.entregarCaixa).toHaveBeenCalledWith("cx1", [{ forma: "DINHEIRO", contado: "240.50" }], undefined));
    await waitFor(() => expect(aoMudar).toHaveBeenCalled());
  });

  test("caixa fixo com o turno vendendo: não oferece a entrega (só depois de encerrar as vendas)", () => {
    render(<CaixasDoTurno lista={lista([caixa({})])} euId="u-caixa" podeEntregar aoMudar={() => undefined} />);
    expect(screen.queryByRole("button", { name: "Contar e entregar" })).toBeNull();
    expect(screen.getByText(/depois de encerrar as vendas/)).toBeTruthy();
  });

  test("caixa por pessoa com o turno vendendo: o responsável entrega", () => {
    const porPessoa = { turno: { id: "t1", modoCaixa: "POR_PESSOA" as const, status: "ABERTO" as const } };
    render(<CaixasDoTurno lista={lista([caixa({ modo: "POR_PESSOA", pontoCaixaId: null, meu: true, responsavelId: "u-caixa" })], porPessoa)} euId="u-caixa" podeEntregar aoMudar={() => undefined} />);
    expect(screen.getByRole("button", { name: "Contar e entregar" })).toBeTruthy();
  });

  test("no aparelho, a conferência pede a senha de quem confere", async () => {
    const semDiferenca = { ...conferencia, contagens: [{ ...conferencia.contagens[0], contado: "250.00", diferenca: "0.00" }] };
    render(<CaixasDoTurno lista={lista([caixa({ status: "ENTREGUE", entreguePorId: "u-caixa", conferencia: semDiferenca })], { podeConferir: true })} euId="u-sup" podeEntregar pedeSenha aoMudar={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: /Confirmar conferência/ }));
    expect(await screen.findByText(/Digite a sua senha do PDV/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Sua senha do PDV/), { target: { value: "135790" } });
    fireEvent.click(screen.getByRole("button", { name: /Confirmar conferência/ }));
    await waitFor(() => expect(pdv.conferirCaixa).toHaveBeenCalledWith("cx1", [], undefined, "135790"));
  });

  test("caixa entregue sem conferência no retorno: avisa que o esperado é só de quem confere", () => {
    render(<CaixasDoTurno lista={lista([caixa({ status: "ENTREGUE", entreguePorId: "u-caixa", entreguePor: "Pessoa B" })])} euId="u-caixa" podeEntregar aoMudar={() => undefined} />);
    expect(screen.getByText(/aparecem só para quem confere/)).toBeTruthy();
    expect(screen.queryByText("R$ 250,00")).toBeNull();
  });

  test("quem entregou não confere, mesmo podendo conferir", () => {
    render(<CaixasDoTurno lista={lista([caixa({ status: "ENTREGUE", entreguePorId: "u-sup", conferencia })], { podeConferir: true })} euId="u-sup" podeEntregar aoMudar={() => undefined} />);
    expect(screen.getByText(/Você entregou este caixa/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Confirmar conferência/ })).toBeNull();
  });

  test("conferência mostra a diferença, recalcula com a recontagem e exige justificativa", async () => {
    render(<CaixasDoTurno lista={lista([caixa({ status: "ENTREGUE", entreguePorId: "u-caixa", conferencia })], { podeConferir: true })} euId="u-sup" podeEntregar aoMudar={() => undefined} />);
    expect(screen.getAllByText(/-\s?R\$\s?10,00/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /Confirmar conferência/ }));
    expect(await screen.findByText(/Escreva a justificativa/)).toBeTruthy();
    expect(pdv.conferirCaixa).not.toHaveBeenCalled();

    // Recontagem que bate com o esperado zera a diferença, mas mudou o entregue: a justificativa continua obrigatória.
    fireEvent.change(screen.getByLabelText("Recontagem de Dinheiro"), { target: { value: "250" } });
    expect(screen.getByLabelText("Justificativa (obrigatória)")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Justificativa (obrigatória)"), { target: { value: "nota de 10 presa na gaveta" } });
    fireEvent.click(screen.getByRole("button", { name: /Confirmar conferência/ }));
    await waitFor(() => expect(pdv.conferirCaixa).toHaveBeenCalledWith("cx1", [{ forma: "DINHEIRO", contado: "250.00" }], "nota de 10 presa na gaveta", undefined));
  });

  test("recontagem igual ao entregue e sem diferença: justificativa opcional", async () => {
    const semDiferenca = { ...conferencia, contagens: [{ ...conferencia.contagens[0], contado: "250.00", diferenca: "0.00" }] };
    render(<CaixasDoTurno lista={lista([caixa({ status: "ENTREGUE", entreguePorId: "u-caixa", conferencia: semDiferenca })], { podeConferir: true })} euId="u-sup" podeEntregar aoMudar={() => undefined} />);
    fireEvent.change(screen.getByLabelText("Recontagem de Dinheiro"), { target: { value: "250,00" } });
    expect(screen.getByLabelText("Justificativa (opcional)")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Confirmar conferência/ }));
    await waitFor(() => expect(pdv.conferirCaixa).toHaveBeenCalledWith("cx1", [{ forma: "DINHEIRO", contado: "250.00" }], undefined, undefined));
  });

  test("por pessoa sem caixa meu: oferece abrir o próprio caixa", () => {
    render(<CaixasDoTurno lista={lista([], { turno: { id: "t1", modoCaixa: "POR_PESSOA", status: "ABERTO" } })} euId="u-caixa" podeEntregar aoMudar={() => undefined} />);
    expect(screen.getByRole("form", { name: "Abrir o meu caixa" })).toBeTruthy();
  });
});
