// A tela de Vendas no visual do Shine PDV (docs/design/shine-pdv/relatorios). Os números vêm prontos do servidor.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { painelDoDia, vendasDoPeriodo, type VendasDoPdv } from "../../../api/pdvRelatorios";
import { Relatorios } from "../relatorios/Relatorios";
import { Vendas } from "../relatorios/Vendas";

vi.mock("../../../api/pdvRelatorios", () => ({ painelDoDia: vi.fn(), vendasDoPeriodo: vi.fn(), acessoAosRelatorios: vi.fn(() => Promise.resolve({ detalhar: false })) }));
vi.mock("../useAoVivo", () => ({ useAoVivo: vi.fn() }));

const soma = (linhas: number, valor: string) => ({ linhas, unidades: String(linhas), valor });
const vendas = (outro: Partial<VendasDoPdv> = {}): VendasDoPdv => ({
  periodo: { de: "2026-01-01", ate: "2026-01-08" }, hoje: "2026-01-08", loja: "Restaurante Exemplo", turnoAberto: null, valoresOcultos: false, caixaAbertoDesde: null,
  vendas: {
    bruto: "1000.00", liquido: "900.00", taxaServico: "90.00", total: "990.00",
    descontos: { valor: "60.00", contas: 2 }, acrescimos: { valor: "0.00", contas: 0 }, cortesias: { valor: "40.00", itens: 3 }, taxaRemovida: { valor: "0.00", contas: 0 },
  },
  contas: 12, clientes: 20, clientesInformados: { contas: 10, pessoas: 18 }, ticketConta: "75.00", ticketCliente: "45.00",
  cancelamentos: { itens: soma(2, "30.00"), perdas: soma(0, "0.00"), contasPagas: { contas: 0, ...soma(0, "0.00") }, valor: "30.00", contas: 0 },
  formas: [{ forma: "CREDITO", valor: "742.50" }, { forma: "DINHEIRO", valor: "247.50" }],
  porDia: [{ dia: "2026-01-07", liquido: "300.00", contas: 4, clientes: 7 }, { dia: "2026-01-08", liquido: "600.00", contas: 8, clientes: 13 }],
  porDiaDaSemana: [{ semana: 3, dias: 1, liquido: "300.00", contas: 4, clientes: 7 }, { semana: 4, dias: 1, liquido: "600.00", contas: 8, clientes: 13 }],
  porHora: [{ hora: 12, liquido: "700.00", contas: 9, clientes: 15 }, { hora: 0, liquido: "200.00", contas: 3, clientes: 5 }],
  ...outro,
});
const texto = (nome: string) => screen.getByRole("region", { name: nome }).textContent!.replace(/\s/g, " ");
const botao = (nome: string) => screen.getByRole("button", { name: nome });

beforeEach(() => { vi.mocked(vendasDoPeriodo).mockResolvedValue(vendas()); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("vendas", () => {
  test("abre no mês, com a conta do faturamento e as séries", async () => {
    render(<Vendas aoVoltar={() => {}} />);
    await screen.findByRole("region", { name: "Faturamento líquido" });
    expect(vendasDoPeriodo).toHaveBeenCalledWith({});
    for (const trecho of ["BrutoR$ 1.000,00", "Descontos (2 contas)− R$ 60,00", "Cortesias (3 itens)− R$ 40,00", "LíquidoR$ 900,00", "Total cobradoR$ 990,00"]) expect(texto("Faturamento líquido")).toContain(trecho);
    expect(texto("Contas")).toContain("12fechadas em 2 dias");
    expect(texto("Por dia")).toContain("qui., 08/01 · hojeR$ 600,008 contas · 13 clientes");
    expect(texto("Por dia").indexOf("08/01")).toBeLessThan(texto("Por dia").indexOf("07/01"));
    expect(texto("Por horário")).toContain("0h às 1hR$ 200,00");
    expect(texto("Formas de pagamento")).toContain("CréditoR$ 742,50");
    expect(botao("Este mês").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(botao("Dia da semana"));
    expect(texto("Por dia")).toContain("QuartaR$ 300,001 dia · 4 contas · 7 clientes");
  });

  test("atalhos, datas, turno e tipo pedem o recorte ao servidor", async () => {
    render(<Vendas aoVoltar={() => {}} />);
    await screen.findByRole("region", { name: "Faturamento líquido" });
    fireEvent.click(botao("Ontem"));
    await waitFor(() => expect(vendasDoPeriodo).toHaveBeenLastCalledWith({ de: "2026-01-07", ate: "2026-01-07" }));
    fireEvent.click(screen.getByRole("button", { name: /^Filtros:/ }));
    fireEvent.click(botao("1º turno"));
    fireEvent.click(botao("Balcão"));
    await waitFor(() => expect(vendasDoPeriodo).toHaveBeenLastCalledWith({ de: "2026-01-07", ate: "2026-01-07", turno: 1, tipo: "BALCAO" }));
    expect(screen.getByRole("button", { name: /Filtros: 1º turno, balcão/ })).toBeTruthy();
    // Fim antes do começo leva o começo junto.
    fireEvent.click(botao("07/01"));
    fireEvent.change(screen.getByLabelText("Até"), { target: { value: "2026-01-02" } });
    await waitFor(() => expect(vendasDoPeriodo).toHaveBeenLastCalledWith({ de: "2026-01-02", ate: "2026-01-02", turno: 1, tipo: "BALCAO" }));
  });

  test("valores escondidos aparecem como traço e a tela oferece o período até a véspera do caixa aberto", async () => {
    vi.mocked(vendasDoPeriodo).mockResolvedValue(vendas({
      valoresOcultos: true, caixaAbertoDesde: "2026-01-08", formas: [],
      vendas: { ...vendas().vendas, bruto: null, liquido: null, taxaServico: null, total: null }, ticketConta: null, ticketCliente: null,
      porDia: [{ dia: "2026-01-08", liquido: null, contas: 8, clientes: 13 }], porHora: [],
    }));
    render(<Vendas aoVoltar={() => {}} />);
    await screen.findByRole("region", { name: "Faturamento líquido" });
    expect(texto("Faturamento líquido")).toContain("Bruto—");
    expect(texto("Por dia")).toContain("—8 contas · 13 clientes");
    fireEvent.click(botao("Ver até 07/01"));
    await waitFor(() => expect(vendasDoPeriodo).toHaveBeenLastCalledWith({ de: "2026-01-01", ate: "2026-01-07" }));
  });

  test("as abas trocam de relatório e o Detalhe do painel abre Vendas no mesmo dia", async () => {
    vi.mocked(painelDoDia).mockResolvedValue({
      ...vendas(), periodo: { de: "2026-01-08", ate: "2026-01-08" }, setores: [], emAberto: null, diferencaDeCaixa: null,
    });
    render(<Relatorios aoVoltar={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Ver detalhe de faturamento líquido" }));
    await waitFor(() => expect(vendasDoPeriodo).toHaveBeenLastCalledWith({ de: "2026-01-08", ate: "2026-01-08" }));
    expect(botao("Vendas").getAttribute("aria-current")).toBe("page");
    fireEvent.click(botao("Painel do dia"));
    expect(await screen.findByRole("button", { name: "Ver detalhe de formas de pagamento" })).toBeTruthy();
  });
});
