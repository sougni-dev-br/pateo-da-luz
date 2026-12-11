// Pagamentos e Cancelamentos e descontos no visual do Shine PDV. Os números vêm prontos do servidor.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { acessoAosRelatorios, atendentesDoPeriodo, type AtendentesDoPdv, cancelamentosDoPeriodo, type CancelamentosDoPdv, pagamentosDoPeriodo, type PagamentosDoPdv, painelDoDia, planilhaDePagamentos } from "../../../api/pdvRelatorios";
import { Atendentes } from "../relatorios/Atendentes";
import { Cancelamentos } from "../relatorios/Cancelamentos";
import { Pagamentos } from "../relatorios/Pagamentos";
import { Relatorios } from "../relatorios/Relatorios";

vi.mock("../../../api/pdvRelatorios", () => ({
  painelDoDia: vi.fn(), pagamentosDoPeriodo: vi.fn(), planilhaDePagamentos: vi.fn(), cancelamentosDoPeriodo: vi.fn(), acessoAosRelatorios: vi.fn(), atendentesDoPeriodo: vi.fn(),
}));
vi.mock("../useAoVivo", () => ({ useAoVivo: vi.fn() }));

const topo = { periodo: { de: "2026-01-01", ate: "2026-01-08" }, hoje: "2026-01-08", loja: "Restaurante Exemplo", turnoAberto: null };
const pagamentos = (outro: Partial<PagamentosDoPdv> = {}): PagamentosDoPdv => ({
  ...topo, valoresOcultos: false, caixaAbertoDesde: null, total: "150.00",
  totais: [{ forma: "CREDITO", valor: "150.00", partes: [{ rotulo: "Credenciadora A · Visa", valor: "150.00" }] }],
  foraDasVendas: { contaCancelada: { quantos: 1, valor: "74.00" }, emAberto: { quantos: 0, valor: "0.00" } },
  quantos: 60, estornados: 0,
  pagamentos: [{
    id: "p1", em: "2026-01-08T16:42:00.000Z", conta: "Mesa 8", forma: "CREDITO", valor: "150.00", recebido: "150.00", troco: "0.00",
    bandeira: "Visa", credenciadora: "Credenciadora A", maquininha: "Maquininha 1", nsu: null, autorizacao: "8831A", semNsu: true,
    turno: 2, caixa: "Caixa 1", quem: "Ana Exemplo", estornado: false, estorno: null, contaCancelada: false, emAberto: false,
  }],
  ...outro,
});
const zero = { itens: 0, valor: "0.00" };
const cancelamentos: CancelamentosDoPdv = {
  ...topo,
  quadros: { acoes: 1, antes: zero, perda: { itens: 1, valor: "58.00" }, conta: { pagas: 0, semPagar: 0, valor: "0.00" }, desconto: { contas: 0, valor: "0.00" }, cortesia: zero, taxa: { contas: 0, valor: "0.00" }, estorno: { pagamentos: 0, valor: "0.00" } },
  quantas: 1,
  acoes: [{ id: "a1", em: "2026-01-08T16:50:00.000Z", conta: "Mesa 8", titulo: "Perda: Peixe (1)", tipos: ["PERDA"], valor: "58.00", verbo: "Cancelou", quem: "Bruno Exemplo", autorizou: "Carla Exemplo", motivo: "cliente devolveu", depoisDaPreConta: true }],
};
const medida = { quantos: 9, valor: "164.50", percentual: 5.3, fora: true };
const atendentes: AtendentesDoPdv = {
  ...topo, valoresOcultos: false, caixaAbertoDesde: null, contasParaComparar: 20, normal: { cancelado: 2.1, desconto: null },
  pessoas: [{
    id: "u1", nome: "Bruno Exemplo", contas: 38, venda: "3105.00", itens: "176", mesas: { mesas: 27, clientes: 61, ticket: "108.90", minutos: 64 },
    cancelado: medida, descontos: { quantos: 0, valor: "0.00", percentual: 0, fora: false }, cortesias: { quantos: 0, valor: "0.00" }, taxaRemovida: { quantos: 2, valor: "18.40" },
    perdas: 3, depoisDaPreConta: 0, estornos: 0, transferidos: 1, trocasDeMesa: 0, juncoes: 0, autorizou: 0, quantasAcoes: 1,
    acoes: [{ id: "a1", em: "2026-01-08T16:50:00.000Z", conta: "Mesa 8", titulo: "Perda: Peixe (1)", verbo: "Cancelou", motivo: "cliente devolveu", depoisDaPreConta: true, valor: "58.00", quem: "Bruno Exemplo", autorizou: "Carla Exemplo" }],
  }],
};
const texto = (nome: string) => screen.getByRole("region", { name: nome }).textContent!.replace(/\s/g, " ");
const botao = (nome: string | RegExp) => screen.getByRole("button", { name: nome });

beforeEach(() => {
  vi.mocked(pagamentosDoPeriodo).mockResolvedValue(pagamentos());
  vi.mocked(cancelamentosDoPeriodo).mockResolvedValue(cancelamentos);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("conferência", () => {
  test("pagamentos: totais, registro marcado, filtros e planilha", async () => {
    vi.mocked(planilhaDePagamentos).mockRejectedValue(new Error("Há caixa aberto."));
    render(<Pagamentos aoVoltar={() => {}} />);
    await screen.findByRole("region", { name: "Totais para conferir" });
    expect(texto("Totais para conferir")).toContain("Credenciadora A · VisaR$ 150,00");
    expect(texto("Fora das vendas")).toContain("Recebido em conta canceladaR$ 74,00");
    expect(texto("Cada pagamento")).toContain("08/01 · 13:42 · Mesa 8 · Créditosem NSUR$ 150,00");
    fireEvent.change(screen.getByLabelText("Forma"), { target: { value: "CREDITO" } });
    await waitFor(() => expect(pagamentosDoPeriodo).toHaveBeenLastCalledWith({ forma: "CREDITO" }));
    fireEvent.click(await screen.findByRole("button", { name: "Mostrar mais (59)" }));
    await waitFor(() => expect(pagamentosDoPeriodo).toHaveBeenLastCalledWith({ forma: "CREDITO", limite: 51 }));
    fireEvent.click(await screen.findByRole("button", { name: "Baixar planilha (CSV)" }));
    expect(await screen.findByText("Há caixa aberto.")).toBeTruthy();
  });

  test("pagamentos escondidos: nada de valor nem planilha", async () => {
    vi.mocked(pagamentosDoPeriodo).mockResolvedValue(pagamentos({ valoresOcultos: true, caixaAbertoDesde: "2026-01-08", total: null, totais: [], foraDasVendas: null, quantos: 0, pagamentos: [] }));
    render(<Pagamentos aoVoltar={() => {}} />);
    expect(await screen.findByText("Valores de venda escondidos")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Cada pagamento" })).toBeNull();
    expect(botao("Ver até 07/01")).toBeTruthy();
  });

  test("cancelamentos: quem fez, quem autorizou e o quadro filtra", async () => {
    render(<Cancelamentos aoVoltar={() => {}} />);
    await screen.findByRole("region", { name: "Ação por ação" });
    expect(texto("Ação por ação")).toContain("Perda: Peixe (1)depois da pré-contaR$ 58,00");
    expect(texto("Ação por ação")).toContain("Cancelou Bruno Exemplo · autorizou Carla Exemplo");
    fireEvent.click(botao(/^Perda/));
    await waitFor(() => expect(cancelamentosDoPeriodo).toHaveBeenLastCalledWith({ acao: "PERDA" }));
  });

  test("atendentes: taxa ao lado do normal, marca e ações que abrem", async () => {
    vi.mocked(atendentesDoPeriodo).mockResolvedValue(atendentes);
    render(<Atendentes aoVoltar={() => {}} />);
    await screen.findByRole("region", { name: "Bruno Exemplo" });
    expect(texto("Bruno Exemplo")).toContain("Cancelado ÷ lançado2× o normal ou maisR$ 164,50 em 9 itens · normal da casa: 2,1%5,3%");
    expect(texto("Bruno Exemplo")).toContain("Tempo de mesa (mediana)1 h 04 min");
    expect(texto("Bruno Exemplo")).not.toContain("cliente devolveu");
    fireEvent.click(botao("Ver as ações (1)"));
    expect(texto("Bruno Exemplo")).toContain("Cancelou Bruno Exemplo · autorizou Carla ExemploMotivo: cliente devolveu");
  });

  test("as abas de detalhe só aparecem para quem aprova relatórios", async () => {
    vi.mocked(painelDoDia).mockReturnValue(new Promise(() => {}));
    vi.mocked(acessoAosRelatorios).mockResolvedValue({ detalhar: false });
    render(<Relatorios aoVoltar={() => {}} />);
    await waitFor(() => expect(acessoAosRelatorios).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "Pagamentos" })).toBeNull();
    cleanup();
    vi.mocked(acessoAosRelatorios).mockResolvedValue({ detalhar: true });
    render(<Relatorios aoVoltar={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Cancelamentos" }));
    expect(await screen.findByRole("region", { name: "Ação por ação" })).toBeTruthy();
  });
});
