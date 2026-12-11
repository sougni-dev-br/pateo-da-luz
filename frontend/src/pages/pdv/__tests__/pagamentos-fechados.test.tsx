import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { pdv, type ContasParaCorrigir, type PagamentoDeContaFechada } from "../../../api/pdv";
import { PagamentosFechados } from "../PagamentosFechados";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: { contasParaCorrigir: vi.fn(), pagamentosDaConta: vi.fn(), corrigirPagamento: vi.fn(), supervisores: vi.fn() },
}));

const pagamento = (p: Partial<PagamentoDeContaFechada> = {}): PagamentoDeContaFechada => ({
  id: "pg1", forma: "CREDITO", valor: "44.00", nsu: "111", autorizacao: null, bandeiraCodigo: null, descricaoOutro: null,
  maquininhaId: "m1", maquininha: "Salão", lancadoEm: "2026-12-10T15:00:00Z", caixaAberto: true, parte: null, ...p,
});
const turno = (contas = 1): ContasParaCorrigir => ({
  contas: contas ? [{ pedidoId: "p1", total: "44.00", fechadaEm: "2026-12-10T15:00:00Z", mesa: 3, comanda: 9, cartao: null }] : [],
  maquininhas: [{ id: "m1", nome: "Salão" }, { id: "m2", nome: "Balcão" }],
  motivos: [{ id: "motivo_corr_forma", tipo: "CORRECAO_PAGAMENTO", nome: "Forma escolhida errada" }],
});

beforeEach(() => {
  vi.mocked(pdv.supervisores).mockResolvedValue([{ id: "s1", nome: "Gerente Fictício" }]);
});
afterEach(() => vi.clearAllMocks());

async function corrigirAte(forma: string) {
  fireEvent.click(screen.getByRole("button", { name: "Corrigir um pagamento" }));
  fireEvent.click(await screen.findByRole("button", { name: /Ver os pagamentos de Mesa 3/ }));
  fireEvent.click(await screen.findByRole("button", { name: /Corrigir Crédito de R\$\s44,00/ }));
  const dialogo = await screen.findByRole("dialog", { name: "Corrigir pagamento" });
  fireEvent.change(within(dialogo).getByLabelText("Forma certa"), { target: { value: forma } });
  fireEvent.click(within(dialogo).getByRole("button", { name: "Continuar com a senha" }));
}

async function autorizar() {
  const dialogo = await screen.findByRole("dialog", { name: "Autorizar correção de pagamento" });
  fireEvent.click(await within(dialogo).findByLabelText("Forma escolhida errada"));
  for (const digito of "123456") fireEvent.click(within(dialogo).getByRole("button", { name: digito }));
  fireEvent.click(within(dialogo).getByRole("button", { name: /Autorizar/ }));
}

describe("correção de pagamento de conta fechada", () => {
  test("abre com o que está gravado, pede motivo e senha, e avisa que a nota não muda", async () => {
    vi.mocked(pdv.contasParaCorrigir).mockResolvedValue(turno());
    vi.mocked(pdv.pagamentosDaConta).mockResolvedValue({ pagamentos: [pagamento()] });
    vi.mocked(pdv.corrigirPagamento).mockResolvedValue({ aplicada: true });
    render(<PagamentosFechados />);
    await corrigirAte("DEBITO");
    await autorizar();
    await waitFor(() => expect(pdv.corrigirPagamento).toHaveBeenCalledWith("pg1", expect.objectContaining({
      forma: "DEBITO", maquininhaId: "m1", nsu: "111", motivoId: "motivo_corr_forma", autorizacao: { supervisorId: "s1", pin: "123456" },
    })));
    expect(await screen.findByText(/A nota fiscal já emitida continua como foi enviada/)).toBeInTheDocument();
  });

  test("com o caixa entregue, diz que nada mudou", async () => {
    vi.mocked(pdv.contasParaCorrigir).mockResolvedValue(turno());
    vi.mocked(pdv.pagamentosDaConta).mockResolvedValue({ pagamentos: [pagamento({ caixaAberto: false })] });
    vi.mocked(pdv.corrigirPagamento).mockResolvedValue({ aplicada: false });
    render(<PagamentosFechados />);
    await corrigirAte("DINHEIRO");
    await autorizar();
    expect(await screen.findByText(/Nada mudou: o caixa deste pagamento já foi entregue/)).toBeInTheDocument();
  });

  test("sem conta fechada, diz que não há", async () => {
    vi.mocked(pdv.contasParaCorrigir).mockResolvedValue(turno(0));
    render(<PagamentosFechados />);
    fireEvent.click(screen.getByRole("button", { name: "Corrigir um pagamento" }));
    expect(await screen.findByText("Nenhuma conta fechada neste turno.")).toBeInTheDocument();
  });
});
