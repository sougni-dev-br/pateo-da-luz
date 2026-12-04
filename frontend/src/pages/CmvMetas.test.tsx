import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { LinhaPainelMetaCmv, ListaMetasCmv, PainelMetasCmv, RankingMetaCmv, VisoesMetaCmv } from "../api/client";

const getPainelMetasCmv = vi.fn();
const getMetasCmv = vi.fn();
const salvarMetaCmv = vi.fn();
const removerMetaCmv = vi.fn();
const getVisoesMetasCmv = vi.fn();
const getDivisoesCmv = vi.fn();
vi.mock("../api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/client")>()),
  getPainelMetasCmv: (...a: unknown[]) => getPainelMetasCmv(...a),
  getMetasCmv: (...a: unknown[]) => getMetasCmv(...a),
  salvarMetaCmv: (...a: unknown[]) => salvarMetaCmv(...a),
  removerMetaCmv: (...a: unknown[]) => removerMetaCmv(...a),
  getVisoesMetasCmv: (...a: unknown[]) => getVisoesMetasCmv(...a),
  getDivisoesCmv: (...a: unknown[]) => getDivisoesCmv(...a),
}));

import { HideValuesProvider } from "../design-system";
import { SessionContext, type SessionContextValue } from "../context/SessionContext";
import { MemoryRouter } from "react-router-dom";
import { CmvMetas } from "./CmvMetas";

// Money lê o contexto de ocultar valores, que por sua vez lê a sessão.
const SESSAO = { user: null, setUser: () => undefined, hideSensitiveValues: false, toggleSensitiveValues: () => undefined, canAccessSection: () => true, hasPermission: () => true } as unknown as SessionContextValue;
const renderTela = (url = "/cmv/metas?mes=2026-11") => render(<SessionContext.Provider value={SESSAO}><HideValuesProvider><MemoryRouter initialEntries={[url]}><CmvMetas /></MemoryRouter></HideValuesProvider></SessionContext.Provider>);

const vazio: RankingMetaCmv = { linhas: [], outros: { quantidade: 0, compras: 0, comprasAnterior: 0 }, total: 0, totalAnterior: 0 };
const visoes = (o: Partial<VisoesMetaCmv> = {}): VisoesMetaCmv => ({
  mes: "2026-11", mesAnterior: "2026-10", ateODia: "2026-11-10", mesCorrente: true, diasNoMes: 30, diasNoMesAnterior: 31, comparacaoAteODia: 10,
  meta: { alvoPercentual: 30, alertaPercentual: 27 }, faturamento: 100000, faturamentoAnterior: 90000,
  ritmo: {
    atual: Array.from({ length: 10 }, (_, i) => ({ dia: i + 1, faturamento: 10000, compras: 3300 })),
    anterior: Array.from({ length: 31 }, (_, i) => ({ dia: i + 1, faturamento: 9000, compras: 2500 })),
  },
  distribuicao: {
    categoria: vazio, subcategoria: vazio, produto: vazio,
    fornecedor: { linhas: [{ id: "f1", nome: "Hortifruti Exemplo", compras: 20000, comprasAnterior: 10000 }, { id: "f2", nome: "Açougue Exemplo", compras: 13000, comprasAnterior: 0 }], outros: { quantidade: 0, compras: 0, comprasAnterior: 0 }, total: 33000, totalAnterior: 10000 },
  },
  ...o,
});

const linhaGeral = (o: Partial<LinhaPainelMetaCmv> = {}): LinhaPainelMetaCmv => ({
  escopo: "GERAL", divisao: null, nome: "Geral", faturamento: 100000,
  meta: { id: "m1", alvoPercentual: 30, alertaPercentual: 27 },
  compras: 33000, pedidosAbertos: 2000, base: "COMPRAS", comprasSobreFaturamento: 33, realizadoPercentual: 33, status: "VERMELHO",
  projecao: { faturamentoProjetado: 300000, comprasComprometidas: 35000, percentualProjetado: 11.67, tetoDeCompras: 90000, margemParaComprar: -5000 },
  ...o,
});

const painel = (linhas: LinhaPainelMetaCmv[]): PainelMetasCmv => ({
  mes: "2026-11", hoje: "2026-11-10", ateODia: "2026-11-10", mesCorrente: true, faturamento: 100000,
  cmvRealCiclo: null, linhas, historico: [],
});

const cadastro: ListaMetasCmv = {
  divisoes: [{ id: "BUFFET", nome: "Buffet" }],
  metas: [{ id: "m1", escopo: "GERAL", divisao: null, divisaoNome: null, alvoPercentual: 30, alertaPercentual: 27, vigenciaInicio: "2026-01-01", vigenciaFim: null, observacao: null }],
};

beforeEach(() => {
  vi.clearAllMocks();
  getMetasCmv.mockResolvedValue(cadastro);
  salvarMetaCmv.mockResolvedValue({ id: "novo" });
  removerMetaCmv.mockResolvedValue({ ok: true });
  getVisoesMetasCmv.mockResolvedValue(visoes());
  getDivisoesCmv.mockResolvedValue({ desde: "2026-09-01", produtos: [], regras: [] });
});

const linhaDivisao = (divisao: LinhaPainelMetaCmv["divisao"], nome: string, o: Partial<LinhaPainelMetaCmv> = {}): LinhaPainelMetaCmv =>
  linhaGeral({ escopo: "DIVISAO", divisao, nome, meta: null, status: "SEM_DADOS", projecao: null, ...o });

describe("CmvMetas — divisões", () => {
  test("mostra cada divisão com o faturamento dela e avisa o que ficou sem regra de rateio", async () => {
    getPainelMetasCmv.mockResolvedValue({
      ...painel([
        linhaGeral(),
        linhaDivisao("BUFFET", "Buffet", { faturamento: 40000, compras: 14000, realizadoPercentual: 35 }),
        linhaDivisao("DELIVERY", "Delivery", { faturamento: 20000, compras: 4000, realizadoPercentual: 20 }),
      ]),
      divisoes: { comprasSemDivisao: 1000, pedidosSemDivisao: 0, produtosSemDivisao: 3, faturamentoNaoDividido: 0, fatiaDelivery: 0.4 },
    });
    renderTela();
    const bloco = await screen.findByRole("region", { name: "Divisões da loja" });
    const buffet = within(bloco).getByRole("heading", { name: "Buffet" }).closest("li")!;
    expect(within(buffet).getByText("35,0%")).toBeInTheDocument();
    // Faturamento da divisão e o peso dela na loja (40 mil de 100 mil).
    expect(within(buffet).getByText("Peso na loja").nextElementSibling).toHaveTextContent("40,0%");
    expect(within(bloco).getByRole("heading", { name: "Delivery" })).toBeInTheDocument();
    // O Geral não se repete entre as divisões: ele já está no destaque.
    expect(within(bloco).queryByRole("heading", { name: "Geral" })).toBeNull();
    expect(screen.getByText(/3 produtos\) ainda sem regra de rateio/)).toBeInTheDocument();
    expect(screen.getByText(/40,0% neste mês/)).toBeInTheDocument();
  });

  test("divisão sem meta oferece definir a meta já com a divisão escolhida", async () => {
    getPainelMetasCmv.mockResolvedValue(painel([linhaGeral(), linhaDivisao("PIZZARIA", "Pizzaria/Forneria")]));
    renderTela();
    fireEvent.click(await screen.findByRole("button", { name: "Definir meta para Pizzaria/Forneria" }));
    expect(screen.getByLabelText("Vale para")).toHaveValue("DIVISAO");
    expect(screen.getByRole("combobox", { name: "Divisão" })).toHaveValue("PIZZARIA");
  });

  test("divisão com meta mostra a situação e a margem dela", async () => {
    getPainelMetasCmv.mockResolvedValue(painel([
      linhaGeral(),
      linhaDivisao("BAR", "Bar", {
        meta: { id: "b", alvoPercentual: 25, alertaPercentual: 22 }, status: "VERDE", realizadoPercentual: 20,
        projecao: { faturamentoProjetado: 50000, comprasComprometidas: 9000, percentualProjetado: 18, tetoDeCompras: 12500, margemParaComprar: 3500 },
      }),
    ]));
    renderTela();
    const bar = (await screen.findByRole("heading", { name: "Bar" })).closest("li")!;
    expect(within(bar).getByText("Dentro da meta")).toBeInTheDocument();
    expect(within(bar).getByText(/ainda dá/)).toHaveTextContent(/3\.500/);
    expect(within(bar).queryByRole("button", { name: /Definir meta/ })).toBeNull();
  });

  test("a meta nova pode ser de uma divisão", async () => {
    getPainelMetasCmv.mockResolvedValue(painel([linhaGeral()]));
    renderTela();
    fireEvent.click(await screen.findByRole("button", { name: /Nova meta/ }));
    fireEvent.change(screen.getByLabelText("Vale para"), { target: { value: "DIVISAO" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Divisão" }), { target: { value: "PIZZARIA" } });
    fireEvent.change(screen.getByLabelText(/^Meta [(]%[)]/), { target: { value: "25" } });
    fireEvent.change(screen.getByLabelText(/^Alerta [(]%[)]/), { target: { value: "22" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar meta" }));
    await waitFor(() => expect(salvarMetaCmv).toHaveBeenCalledWith(expect.objectContaining({ escopo: "DIVISAO", divisao: "PIZZARIA", alvoPercentual: 25 })));
  });
});

describe("CmvMetas", () => {
  test("mostra o realizado, a situação e avisa quando o teto de compras estourou", async () => {
    getPainelMetasCmv.mockResolvedValue(painel([linhaGeral()]));
    renderTela();
    expect((await screen.findAllByText("Acima da meta")).length).toBeGreaterThan(0);
    const margem = screen.getByRole("region", { name: "Margem para comprar" });
    expect(within(margem).getByText("Passou do teto em")).toBeInTheDocument();
    // A conta fica recolhida, mas está lá: faturamento previsto e teto.
    expect(within(margem).getByText("Como é calculado")).toBeInTheDocument();
    expect(within(margem).getByText(/Teto de compras na meta/)).toBeInTheDocument();
  });

  test("a barra diz qual marca é o alerta e qual é a meta", async () => {
    getPainelMetasCmv.mockResolvedValue(painel([linhaGeral()]));
    renderTela();
    expect(await screen.findByText("alerta 27,0%", { selector: ".mt-barra-legenda *" })).toBeInTheDocument();
    expect(screen.getByText("meta 30,0%", { selector: ".mt-barra-legenda *" })).toBeInTheDocument();
  });

  test("enquanto o painel chega, mostra o esqueleto e avisa o leitor de tela", async () => {
    getPainelMetasCmv.mockReturnValue(new Promise(() => undefined));
    renderTela();
    expect(await screen.findByText("Carregando as metas do mês…")).toBeInTheDocument();
    expect(document.querySelector(".mt-esqueleto-painel")).not.toBeNull();
    expect(screen.queryByText("Carregando…")).toBeNull();
  });

  test("com ciclo contado, a tela diz que o realizado é o CMV real e mostra compras ÷ faturamento à parte", async () => {
    getPainelMetasCmv.mockResolvedValue({
      ...painel([linhaGeral({ base: "CMV_REAL", realizadoPercentual: 65, comprasSobreFaturamento: 47.5, projecao: null })]),
      mesCorrente: false, cmvRealCiclo: { percentual: 65, periodo: "CMV abr", status: "CLOSED" },
    });
    renderTela();
    expect(await screen.findByText("CMV real · ciclo fechado", { selector: ".mt-destaque .mt-chip" })).toBeInTheDocument();
    // Mês que não é o corrente: "mês inteiro", nunca "mês fechado" (o ciclo pode estar em aberto).
    expect(screen.getByText("mês inteiro")).toBeInTheDocument();
    expect(screen.getAllByText("65,0%").length).toBeGreaterThan(0);
    // O outro jeito de medir aparece uma vez, como número de apoio.
    expect(screen.getByText("47,5%")).toBeInTheDocument();
  });

  test("ciclo ainda em aberto aparece como em aberto no destaque", async () => {
    getPainelMetasCmv.mockResolvedValue({
      ...painel([linhaGeral({ base: "CMV_REAL", realizadoPercentual: 58, projecao: null })]),
      mesCorrente: false, cmvRealCiclo: { percentual: 58, periodo: "CMV mai", status: "OPEN" },
    });
    renderTela();
    expect(await screen.findByText("CMV real · ciclo em aberto", { selector: ".mt-destaque .mt-chip" })).toBeInTheDocument();
  });

  test("meta cadastrada sem faturamento no mês continua mostrando a meta no topo", async () => {
    getPainelMetasCmv.mockResolvedValue(painel([linhaGeral({ realizadoPercentual: null, status: "SEM_DADOS", projecao: null })]));
    renderTela();
    expect(await screen.findByText("Meta 30,0% · alerta 27,0%")).toBeInTheDocument();
    expect(screen.getByText("Sem faturamento no mês")).toBeInTheDocument();
  });

  test("link antigo com a aba Divisão abre a distribuição em Categoria", async () => {
    getPainelMetasCmv.mockResolvedValue(painel([linhaGeral()]));
    renderTela("/cmv/metas?mes=2026-11&visao=divisao");
    expect(await screen.findByRole("tab", { name: "Categoria" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("tab", { name: "Divisão" })).toBeNull();
  });

  test("falha nas visões mostra aviso na distribuição, sem esqueleto piscando", async () => {
    getPainelMetasCmv.mockResolvedValue(painel([linhaGeral()]));
    getVisoesMetasCmv.mockRejectedValue(new Error("fora do ar"));
    renderTela();
    expect(await screen.findByText("Não foi possível carregar a distribuição das compras.")).toBeInTheDocument();
    expect(document.querySelector(".mt-esqueleto-lista")).toBeNull();
  });

  test("sem ciclo contado, avisa que o realizado é compras ÷ faturamento", async () => {
    getPainelMetasCmv.mockResolvedValue(painel([linhaGeral()]));
    renderTela();
    expect(await screen.findByText("compras ÷ faturamento", { selector: ".mt-destaque .mt-chip" })).toBeInTheDocument();
    // Sem ciclo, nem o cartão vazio "CMV real do ciclo —" nem o número repetido do destaque.
    expect(screen.queryByText("CMV real do ciclo")).toBeNull();
    expect(screen.queryByText("Compras ÷ faturamento", { selector: "dt" })).toBeNull();
  });

  test("mês sem meta aparece como sem meta, sem inventar semáforo", async () => {
    getPainelMetasCmv.mockResolvedValue(painel([linhaGeral({ meta: null, status: "SEM_DADOS", projecao: null, realizadoPercentual: 33 })]));
    renderTela();
    expect(await screen.findByText("Cadastre a meta geral para acompanhar o mês.")).toBeInTheDocument();
    expect(screen.getAllByText("Sem meta").length).toBeGreaterThan(0);
    expect(screen.queryByRole("region", { name: "Margem para comprar" })).toBeNull();
  });

  test("salvar manda a meta com vírgula decimal convertida e o escopo escolhido", async () => {
    getPainelMetasCmv.mockResolvedValue(painel([linhaGeral()]));
    renderTela();
    await screen.findAllByText("Acima da meta");
    fireEvent.click(screen.getByRole("button", { name: /nova meta/i }));
    const form = screen.getByRole("group", { name: /nova meta de cmv/i });
    fireEvent.change(within(form).getByLabelText(/^Meta [(]%[)]/), { target: { value: "28,5" } });
    fireEvent.change(within(form).getByLabelText(/^Alerta [(]%[)]/), { target: { value: "26" } });
    fireEvent.click(within(form).getByRole("button", { name: /salvar meta/i }));
    await waitFor(() => expect(salvarMetaCmv).toHaveBeenCalled());
    expect(salvarMetaCmv).toHaveBeenCalledWith(expect.objectContaining({ escopo: "GERAL", divisao: null, alvoPercentual: 28.5, alertaPercentual: 26 }));
    expect(await screen.findByText("Meta salva.")).toBeInTheDocument();
  });

  test("erro do servidor ao salvar fica visível e o formulário continua aberto", async () => {
    getPainelMetasCmv.mockResolvedValue(painel([linhaGeral()]));
    salvarMetaCmv.mockRejectedValue(new Error("O alerta deve ser maior que 0 e não passar da meta."));
    renderTela();
    await screen.findAllByText("Acima da meta");
    fireEvent.click(screen.getByRole("button", { name: /nova meta/i }));
    const form = screen.getByRole("group", { name: /nova meta de cmv/i });
    fireEvent.change(within(form).getByLabelText(/^Meta [(]%[)]/), { target: { value: "30" } });
    fireEvent.change(within(form).getByLabelText(/^Alerta [(]%[)]/), { target: { value: "35" } });
    fireEvent.click(within(form).getByRole("button", { name: /salvar meta/i }));
    expect(await screen.findByText(/O alerta deve ser maior/)).toBeInTheDocument();
    expect(screen.getByRole("group", { name: /nova meta de cmv/i })).toBeInTheDocument();
  });

  test("falha ao carregar mostra o erro em vez de tela vazia", async () => {
    getPainelMetasCmv.mockRejectedValue(new Error("Servidor fora do ar"));
    renderTela();
    expect(await screen.findByText("Servidor fora do ar")).toBeInTheDocument();
  });

  test("ritmo do mês compara as compras acumuladas com o teto da meta até hoje", async () => {
    getPainelMetasCmv.mockResolvedValue(painel([linhaGeral()]));
    renderTela();
    // 10 dias: compras 33.000 contra teto de 30% × 100.000 = 30.000.
    expect(await screen.findByText(/Até o dia 10: compras/)).toHaveTextContent(/acima em/);
    expect(screen.getByText("Teto da meta (30%)")).toBeInTheDocument();
  });

  test("a distribuição troca de aba como no Dashboard, com peso no CMV e variação", async () => {
    getPainelMetasCmv.mockResolvedValue(painel([linhaGeral()]));
    renderTela();
    fireEvent.click(await screen.findByRole("tab", { name: "Fornecedor" }));
    const painelAba = screen.getByRole("tabpanel", { name: "Fornecedor" });
    expect(within(painelAba).getByText("Hortifruti Exemplo")).toBeInTheDocument();
    expect(within(painelAba).getByText("20,0 pts")).toBeInTheDocument();
    expect(within(painelAba).getByText(/▲ 100%/)).toBeInTheDocument();
    expect(within(painelAba).getByText("novo")).toBeInTheDocument();
  });

  test("a aba escolhida vem do endereço", async () => {
    getPainelMetasCmv.mockResolvedValue(painel([linhaGeral()]));
    renderTela("/cmv/metas?mes=2026-11&visao=fornecedor");
    expect(await screen.findByText("Hortifruti Exemplo")).toBeInTheDocument();
  });

  test("se as visões falham, o painel continua e o erro aparece no lugar delas", async () => {
    getPainelMetasCmv.mockResolvedValue(painel([linhaGeral()]));
    getVisoesMetasCmv.mockRejectedValue(new Error("rede"));
    renderTela();
    expect(await screen.findByText("rede")).toBeInTheDocument();
    expect(screen.getAllByText("Acima da meta").length).toBeGreaterThan(0);
  });

  test("histórico abre em gráfico e alterna para a tabela", async () => {
    getPainelMetasCmv.mockResolvedValue({ ...painel([linhaGeral()]), historico: [
      { mes: "2026-10", faturamento: 300000, compras: 90000, base: "CMV_REAL", comprasSobreFaturamento: 30, realizadoPercentual: 31.5, alvoPercentual: 30, status: "VERMELHO" },
    ] });
    renderTela();
    expect(await screen.findByRole("list", { name: /Realizado de CMV por mês/ })).toHaveTextContent("31,5%");
    fireEvent.click(screen.getByRole("tab", { name: "Tabela" }));
    expect(screen.getByRole("table", { name: /Histórico de CMV/ })).toBeInTheDocument();
  });

  test("resposta atrasada do mês anterior não cobre o mês escolhido", async () => {
    let soltarNovembro: (p: PainelMetasCmv) => void = () => undefined;
    getPainelMetasCmv.mockImplementation((mes: string) =>
      mes === "2026-11"
        ? new Promise<PainelMetasCmv>((r) => { soltarNovembro = r; })
        : Promise.resolve({ ...painel([linhaGeral({ realizadoPercentual: 21, status: "VERDE" })]), mes: "2026-10", mesCorrente: false }));
    renderTela();
    fireEvent.click(await screen.findByRole("button", { name: "Mês anterior" }));
    expect((await screen.findAllByText("Dentro da meta")).length).toBeGreaterThan(0);
    // Novembro chega depois e tem de ser ignorado.
    soltarNovembro(painel([linhaGeral()]));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText("Acima da meta")).not.toBeInTheDocument();
    expect(screen.getAllByText("Dentro da meta").length).toBeGreaterThan(0);
  });

  test("com o ciclo contado, o ritmo de compras não pinta o mês de vermelho", async () => {
    getPainelMetasCmv.mockResolvedValue({ ...painel([linhaGeral({ base: "CMV_REAL", realizadoPercentual: 25, status: "VERDE", projecao: null })]), cmvRealCiclo: { percentual: 25, periodo: "Ciclo de teste", status: "CLOSED" } });
    renderTela();
    const resumo = await screen.findByText(/Até o dia 10: compras/);
    expect(resumo).toHaveTextContent(/A situação do mês segue o CMV real do ciclo/);
    expect(resumo).not.toHaveClass("mt-estouro");
  });

  test("mostra de onde vem o número de pedidos em andamento, com rascunhos e parados à parte", async () => {
    getPainelMetasCmv.mockResolvedValue({ ...painel([linhaGeral({ pedidosAbertos: 16.28 })]), pedidos: {
      contados: [{ id: "a", codigo: "PC-0079", status: "RECEBIDO_PARCIAL", referencia: "2026-11-27", totalCmv: 569.77, faltaCmv: 16.28 }],
      parados: [{ id: "b", codigo: "PC-0003", status: "APROVADO", referencia: "2026-07-07", totalCmv: 52.5, faltaCmv: 52.5 }],
      rascunhos: [{ id: "c", codigo: "PC-0078", status: "RASCUNHO", referencia: "2026-11-26", totalCmv: 1271.25, faltaCmv: 1271.25 }],
    } });
    renderTela();
    fireEvent.click(await screen.findByRole("button", { name: "Ver pedidos (1 na conta)" }));
    const detalhe = screen.getByRole("region", { name: "Pedidos de compra na conta" });
    expect(within(detalhe).getByRole("region", { name: "Entram na conta" })).toHaveTextContent("Recebido parcial · 27/11/2026");
    expect(within(detalhe).getByRole("region", { name: /Parados há mais de 30 dias/ })).toHaveTextContent("PC-0003");
    expect(within(detalhe).getByRole("region", { name: /Rascunhos/ })).toHaveTextContent("PC-0078");
    expect(within(detalhe).getByRole("link", { name: "PC-0079" })).toHaveAttribute("href", "/compras/pedidos?search=PC-0079");
  });
});

describe("CmvMetas — metas cadastradas", () => {
  const m = (id: string, inicio: string, fim: string | null, o: Record<string, unknown> = {}) => ({
    id, escopo: "GERAL" as const, divisao: null, divisaoNome: null, alvoPercentual: 45, alertaPercentual: 40,
    vigenciaInicio: `${inicio}-01`, vigenciaFim: fim, observacao: null, ...o,
  });
  // Cinco meses seguidos com a mesma meta (como o cadastro mês a mês deixa) e uma faixa antiga diferente.
  const mesesIguais = {
    divisoes: [],
    metas: [
      m("a", "2026-03", "2026-03-31", { alvoPercentual: 50, alertaPercentual: 45 }),
      m("b", "2026-04", "2026-04-30"), m("c", "2026-05", "2026-05-31"), m("d", "2026-06", "2026-06-30"),
      m("e", "2026-07", "2026-07-31"), m("f", "2026-08", null),
    ],
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-10T12:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  test("meses seguidos com a mesma meta viram uma linha; a antiga fica recolhida", async () => {
    getPainelMetasCmv.mockResolvedValue(painel([linhaGeral()]));
    getMetasCmv.mockResolvedValue(mesesIguais);
    renderTela();
    const bloco = await screen.findByRole("tabpanel", { name: "Metas" });
    const linhas = await within(bloco).findAllByRole("listitem");
    const valendo = linhas.find((l) => l.classList.contains("mt-faixa--valendo"))!;
    expect(valendo).toHaveTextContent("45,0%");
    expect(valendo).toHaveTextContent("desde 04/2026");
    expect(valendo).toHaveTextContent("5 meses cadastrados");
    expect(within(bloco).getByText("Anteriores (1)")).toBeInTheDocument();
  });

  test("remover a linha agrupada remove todos os meses dela, depois de confirmar", async () => {
    getPainelMetasCmv.mockResolvedValue(painel([linhaGeral()]));
    getMetasCmv.mockResolvedValue(mesesIguais);
    const confirmar = vi.spyOn(window, "confirm").mockReturnValue(true);
    renderTela();
    fireEvent.click(await screen.findByRole("button", { name: "Remover a meta geral (desde 04/2026)" }));
    expect(confirmar.mock.calls[0][0]).toMatch(/São 5 meses cadastrados/);
    await waitFor(() => expect(removerMetaCmv).toHaveBeenCalledTimes(5));
    expect(removerMetaCmv.mock.calls.map((c) => c[0])).toEqual(["b", "c", "d", "e", "f"]);
    confirmar.mockRestore();
  });

  test("alterar abre o formulário com os valores da meta, a partir do mês de hoje", async () => {
    getPainelMetasCmv.mockResolvedValue(painel([linhaGeral()]));
    getMetasCmv.mockResolvedValue(mesesIguais);
    renderTela();
    fireEvent.click(await screen.findByRole("button", { name: "Alterar a meta geral (desde 04/2026)" }));
    expect(screen.getByRole("heading", { name: "Alterar meta" })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Meta [(]%[)]/)).toHaveValue("45");
    expect(screen.getByLabelText(/^Alerta [(]%[)]/)).toHaveValue("40");
    expect(screen.getByLabelText("A partir de")).toHaveValue("2026-11");
    // Alterar não troca de escopo: isso seria outra meta.
    expect(screen.getByLabelText("Vale para")).toBeDisabled();
  });

  test("falha no meio da remoção fica na tela, depois da recarga", async () => {
    getPainelMetasCmv.mockResolvedValue(painel([linhaGeral()]));
    getMetasCmv.mockResolvedValue(mesesIguais);
    removerMetaCmv.mockResolvedValueOnce({ ok: true }).mockRejectedValueOnce(new Error("Sem permissão para remover."));
    const confirmar = vi.spyOn(window, "confirm").mockReturnValue(true);
    renderTela();
    fireEvent.click(await screen.findByRole("button", { name: "Remover a meta geral (desde 04/2026)" }));
    expect(await screen.findByText(/Sem permissão para remover. 1 de 5 meses chegaram a sair/)).toBeInTheDocument();
    expect(getMetasCmv).toHaveBeenCalledTimes(2);
    confirmar.mockRestore();
  });

  test("sem a permissão de editar, não há como alterar nem remover", async () => {
    getPainelMetasCmv.mockResolvedValue(painel([linhaGeral()]));
    getMetasCmv.mockResolvedValue(mesesIguais);
    const soCriar = { ...SESSAO, hasPermission: (_m: string, a: string) => a === "view" || a === "create" } as unknown as SessionContextValue;
    render(<SessionContext.Provider value={soCriar}><HideValuesProvider><MemoryRouter initialEntries={["/cmv/metas?mes=2026-11"]}><CmvMetas /></MemoryRouter></HideValuesProvider></SessionContext.Provider>);
    expect(await screen.findByText(/5 meses cadastrados/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Alterar a meta/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Remover a meta/ })).toBeNull();
  });
});

describe("CmvMetas — seção Configurar", () => {
  test("abre na aba Metas; o rateio só carrega quando a aba dele é escolhida", async () => {
    getPainelMetasCmv.mockResolvedValue(painel([linhaGeral()]));
    renderTela();
    const config = await screen.findByRole("region", { name: "Configurar" });
    expect(within(config).getByRole("tab", { name: "Metas" })).toHaveAttribute("aria-selected", "true");
    expect(getDivisoesCmv).not.toHaveBeenCalled();
    fireEvent.click(within(config).getByRole("tab", { name: "Rateio entre as divisões" }));
    expect(await within(config).findByText(/Todo produto comprado desde 01.09.2026 já tem divisão/)).toBeInTheDocument();
    expect(getDivisoesCmv).toHaveBeenCalledWith("2026-11");
  });

  test("trocar de aba não perde a regra que estava sendo editada", async () => {
    getPainelMetasCmv.mockResolvedValue(painel([linhaGeral()]));
    getDivisoesCmv.mockResolvedValue({
      desde: "2026-09-01", produtos: [],
      regras: [{ id: "r1", nivel: "CATEGORIA_DRE", referenciaId: "d2", nome: "Bebidas", cotas: { COZINHA: 0, BUFFET: 0, PIZZARIA: 0, BAR: 100, DELIVERY: 0 } }],
    });
    renderTela("/cmv/metas?mes=2026-11&config=rateio");
    fireEvent.click(await screen.findByRole("button", { name: "Editar a regra de Bebidas" }));
    fireEvent.change(screen.getByLabelText("Bar (%)"), { target: { value: "60" } });
    fireEvent.click(screen.getByRole("tab", { name: "Metas" }));
    fireEvent.click(screen.getByRole("tab", { name: "Rateio entre as divisões" }));
    expect(screen.getByLabelText("Bar (%)")).toHaveValue("60");
    expect(getDivisoesCmv).toHaveBeenCalledTimes(1);
  });

  test("link com ?config=rateio abre direto no rateio", async () => {
    getPainelMetasCmv.mockResolvedValue(painel([linhaGeral()]));
    renderTela("/cmv/metas?mes=2026-11&config=rateio");
    const config = await screen.findByRole("region", { name: "Configurar" });
    expect(within(config).getByRole("tab", { name: "Rateio entre as divisões" })).toHaveAttribute("aria-selected", "true");
    expect(getDivisoesCmv).toHaveBeenCalledWith("2026-11");
  });

  test("“Ver as regras de rateio”, nas divisões, abre a aba do rateio", async () => {
    getPainelMetasCmv.mockResolvedValue(painel([linhaGeral(), linhaDivisao("BAR", "Bar")]));
    renderTela();
    fireEvent.click(await screen.findByRole("button", { name: "Ver as regras de rateio" }));
    expect(await screen.findByRole("tab", { name: "Rateio entre as divisões" })).toHaveAttribute("aria-selected", "true");
    // A tela e o foco vão até a seção, que fica no fim da página.
    await waitFor(() => expect(screen.getByRole("heading", { name: "Configurar" })).toHaveFocus());
  });
});
