// O painel do dia no visual do Shine PDV (docs/design/shine-pdv/relatorios). Os números vêm prontos do servidor.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { pdv } from "../../../api/pdv";
import { painelDoDia, type PainelDoPdv } from "../../../api/pdvRelatorios";
import { GestaoNoAparelho } from "../GestaoNoAparelho";
import { PainelDoDia } from "../relatorios/PainelDoDia";

vi.mock("../../../api/pdvRelatorios", () => ({ acessoAosRelatorios: vi.fn(() => Promise.resolve({ detalhar: false })),  painelDoDia: vi.fn() }));
vi.mock("../useAoVivo", () => ({ useAoVivo: vi.fn() }));
vi.mock("../../../api/pdv", async (original) => ({ ...(await original<typeof import("../../../api/pdv")>()), pdv: { eu: vi.fn() } }));

const soma = (linhas: number, valor: string) => ({ linhas, unidades: String(linhas), valor });
const painel = (outro: Partial<PainelDoPdv> = {}, vendas: Partial<PainelDoPdv["vendas"]> = {}): PainelDoPdv => ({
  periodo: { de: "2026-01-08", ate: "2026-01-08" }, hoje: "2026-01-08", loja: "Restaurante Exemplo", turnoAberto: { numero: 2, dia: "2026-01-08" },
  valoresOcultos: false,
  vendas: {
    bruto: "8484.00", liquido: "8234.00", taxaServico: "798.40", total: "9032.40",
    descontos: { valor: "186.00", contas: 5 }, acrescimos: { valor: "0.00", contas: 0 }, cortesias: { valor: "64.00", itens: 3 },
    taxaRemovida: { valor: "25.00", contas: 3 }, ...vendas,
  },
  contas: 61, clientes: 120, clientesInformados: { contas: 52, pessoas: 104 }, ticketConta: "134.98", ticketCliente: "68.75",
  cancelamentos: { itens: soma(4, "96.00"), perdas: soma(3, "118.00"), contasPagas: { contas: 0, ...soma(0, "0.00") }, valor: "214.00", contas: 0 },
  formas: [{ forma: "CREDITO", valor: "3388.40" }, { forma: "PIX_ESTATICO", valor: "2710.00" }],
  setores: [{ setor: "COZINHA", unidades: "90", valor: "5690.00" }, { setor: null, unidades: "2", valor: "90.00" }],
  emAberto: { contas: 6, valor: "742.30", contaPedida: 2, abertaDesde: new Date(Date.now() - 108 * 60_000).toISOString() },
  diferencaDeCaixa: { total: "-4.00", naoContados: 1, caixas: [{ nome: "Caixa principal", turno: 1, dia: "2026-01-08", diferenca: "-4.00", formas: [{ forma: "DINHEIRO", diferenca: "-4.00" }] }, { nome: "Caixa principal", turno: 2, dia: "2026-01-08", diferenca: null, formas: [] }] },
  ...outro,
});
const texto = (nome: string) => screen.getByRole("region", { name: nome }).textContent!.replace(/\s/g, " ");

beforeEach(() => { vi.mocked(painelDoDia).mockResolvedValue(painel()); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("painel do dia", () => {
  test("abre no dia que o servidor escolheu, com todos os blocos", async () => {
    render(<PainelDoDia aoVoltar={() => {}} />);
    expect(await screen.findByRole("region", { name: "Faturamento líquido" })).toBeTruthy();
    expect(painelDoDia).toHaveBeenCalledWith({});
    expect(screen.getByText(/Restaurante Exemplo · atualizado às/)).toBeTruthy();
    expect(screen.getByText("2º turno aberto")).toBeTruthy();
    for (const trecho of ["R$ 8.234,00", "Bruto", "R$ 8.484,00", "Descontos− R$ 186,00", "Cortesias− R$ 64,00", "Total cobradoR$ 9.032,40"]) expect(texto("Faturamento líquido")).toContain(trecho);
    expect(texto("Faturamento líquido")).not.toContain("Acréscimos");
    expect(texto("Contas")).toContain("61");
    expect(texto("Clientes")).toContain("104informados em 52 de 61 contas");
    expect(texto("Ticket médio")).toContain("R$ 134,98por conta · R$ 68,75 por cliente");
    expect(texto("Bar e Cozinha")).toContain("CozinhaR$ 5.690,00");
    expect(texto("Bar e Cozinha")).toContain("R$ 90,00 sem setor");
    expect(texto("Formas de pagamento")).toContain("CréditoR$ 3.388,40");
    expect(texto("Cancelamentos")).toContain("7 itens · nenhuma conta inteira");
    expect(texto("Descontos")).toContain("Taxa de serviço retirada (3)R$ 25,00");
    expect(texto("Cortesias")).toContain("3 itens por conta da casa");
    expect(texto("Diferença de caixa")).toContain("1º turno · Caixa principal · Dinheirofaltou R$ 4,00");
    expect(texto("Diferença de caixa")).toContain("ainda não contado");
    expect(texto("Em aberto agora")).toContain("Conta pedida2");
    expect(texto("Em aberto agora")).toContain("1 h 48 min");
  });

  test("falta numa forma e sobra em outra não viram 'conferiu'; fora do turno aberto não há 'em aberto'", async () => {
    vi.mocked(painelDoDia).mockResolvedValue(painel({ emAberto: null, diferencaDeCaixa: { total: "0.00", naoContados: 0, caixas: [{ nome: "Caixa principal", turno: 1, dia: "2026-01-08", diferenca: "0.00", formas: [{ forma: "CREDITO", diferenca: "-50.00" }, { forma: "DEBITO", diferenca: "50.00" }] }] } }));
    render(<PainelDoDia aoVoltar={() => {}} />);
    await screen.findByRole("region", { name: "Diferença de caixa" });
    expect(texto("Diferença de caixa")).toContain("Créditofaltou R$ 50,00");
    expect(texto("Diferença de caixa")).toContain("Débitosobrou R$ 50,00");
    expect(texto("Diferença de caixa")).not.toContain("Conferiu");
    expect(screen.queryByRole("region", { name: "Em aberto agora" })).toBeNull();
  });

  test("o acréscimo só aparece quando houver, para a conta fechar", async () => {
    vi.mocked(painelDoDia).mockResolvedValue(painel({}, { acrescimos: { valor: "3.90", contas: 1 } }));
    render(<PainelDoDia aoVoltar={() => {}} />);
    await screen.findByRole("region", { name: "Faturamento líquido" });
    expect(texto("Faturamento líquido")).toContain("Acréscimos+ R$ 3,90");
  });

  test("com caixa aberto e sem conferir caixa, nenhum valor de venda aparece", async () => {
    vi.mocked(painelDoDia).mockResolvedValue(painel({
      valoresOcultos: true, formas: [], diferencaDeCaixa: null, ticketConta: null, ticketCliente: null,
      setores: [{ setor: "COZINHA", unidades: "90", valor: null }], emAberto: { contas: 6, valor: null, contaPedida: 0, abertaDesde: null },
    }, { bruto: null, liquido: null, taxaServico: null, total: null, taxaRemovida: { valor: null, contas: 3 } }));
    render(<PainelDoDia aoVoltar={() => {}} />);
    expect(await screen.findByText("Valores de venda escondidos")).toBeTruthy();
    expect(texto("Bar e Cozinha")).toContain("90 itens");
    expect(texto("Formas de pagamento")).toContain("depois que o caixa for entregue");
    expect(texto("Faturamento líquido")).not.toContain("R$ 8.");
    expect(screen.queryByRole("region", { name: "Diferença de caixa" })).toBeNull();
  });

  test("escolher o turno e o dia relê com o filtro; Hoje volta", async () => {
    render(<PainelDoDia aoVoltar={() => {}} />);
    await screen.findByRole("region", { name: "Contas" });
    fireEvent.click(screen.getByRole("button", { name: "2º turno" }));
    await waitFor(() => expect(painelDoDia).toHaveBeenLastCalledWith({ turno: 2 }));
    fireEvent.change(screen.getByLabelText("Dia"), { target: { value: "2026-01-05" } });
    await waitFor(() => expect(painelDoDia).toHaveBeenLastCalledWith({ de: "2026-01-05", turno: 2 }));
  });

  test("falha mostra o motivo e deixa tentar de novo; voltar chama quem abriu", async () => {
    vi.mocked(painelDoDia).mockRejectedValueOnce(new Error("Sem conexão com o servidor."));
    const voltar = vi.fn();
    render(<PainelDoDia aoVoltar={voltar} />);
    expect(await screen.findByText("Sem conexão com o servidor.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByRole("region", { name: "Contas" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Voltar" }));
    expect(voltar).toHaveBeenCalled();
  });
});

describe("painel no aparelho da loja", () => {
  const gestores = [
    { id: "g1", nome: "Gerente de Teste", cadastros: true, relatorios: false },
    { id: "g2", nome: "Sócia de Teste", cadastros: false, relatorios: true },
  ];

  test("só lista quem vê relatórios e, com a senha, abre o painel sem as abas da gestão", async () => {
    vi.mocked(pdv.eu).mockResolvedValue({} as never);
    render(<MemoryRouter><GestaoNoAparelho gestores={gestores} aoSair={() => {}} rotina="relatorios" /></MemoryRouter>);
    expect(screen.queryByRole("button", { name: /Gerente de Teste/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Sócia de Teste/ }));
    for (const d of "730184") fireEvent.click(screen.getByRole("button", { name: d }));
    fireEvent.click(screen.getByRole("button", { name: "Ver o painel" }));
    expect(await screen.findByRole("region", { name: "Faturamento líquido" })).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Gestão do PDV" })).toBeNull();
  });
});
