import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { AnalisePeriodoMetasCmv, HistoricoMetaCmv, ItemComparadoMetaCmv, PrecoOuQuantidadeMetaCmv, LinhaPainelMetaCmv, PainelMetasCmv, PeriodoMetasCmv, ResumoComparadoMetaCmv, VisoesMetaCmv } from "../api/client";

const getPainelMetasCmv = vi.fn();
const getPeriodoMetasCmv = vi.fn();
const getMetasCmv = vi.fn();
const getVisoesMetasCmv = vi.fn();
const getAnalisePeriodoMetasCmv = vi.fn();
vi.mock("../api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/client")>()),
  getPainelMetasCmv: (...a: unknown[]) => getPainelMetasCmv(...a),
  getPeriodoMetasCmv: (...a: unknown[]) => getPeriodoMetasCmv(...a),
  getMetasCmv: (...a: unknown[]) => getMetasCmv(...a),
  getVisoesMetasCmv: (...a: unknown[]) => getVisoesMetasCmv(...a),
  getAnalisePeriodoMetasCmv: (...a: unknown[]) => getAnalisePeriodoMetasCmv(...a),
}));

import { HideValuesProvider } from "../design-system";
import { SessionContext, type SessionContextValue } from "../context/SessionContext";
import { MemoryRouter } from "react-router-dom";
import { CmvMetas } from "./CmvMetas";
import { periodoDoAtalho } from "./cmv-metas/periodo";
import { competenceOf } from "./dashboard/logic";
import { avisosDoPeriodo, textoDoPlacar } from "./cmv-metas/VisaoDoPeriodo";
import { fraseDoPreco, passosDaPonte } from "./cmv-metas/PrecoOuQuantidade";

const sessao = (o: Partial<SessionContextValue> = {}) => ({
  user: { name: "Pessoa Exemplo" }, setUser: () => undefined, hideSensitiveValues: false, toggleSensitiveValues: () => undefined,
  canAccessSection: () => true, hasPermission: () => true, ...o,
}) as unknown as SessionContextValue;
const renderTela = (url: string, s = sessao()) => render(
  <SessionContext.Provider value={s}><HideValuesProvider><MemoryRouter initialEntries={[url]}><CmvMetas /></MemoryRouter></HideValuesProvider></SessionContext.Provider>
);

const mes = (m: string, o: Partial<HistoricoMetaCmv> = {}): HistoricoMetaCmv => ({
  mes: m, faturamento: 100000, compras: 30000, base: "COMPRAS", comprasSobreFaturamento: 30, realizadoPercentual: 30,
  alvoPercentual: 32, alertaPercentual: 30, status: "AMARELO", ...o,
});
const periodo = (o: Partial<PeriodoMetasCmv> = {}): PeriodoMetasCmv => ({
  de: "2026-07", ate: "2026-09", hoje: "2026-12-01", incluiMesCorrente: false,
  meses: [mes("2026-07"), mes("2026-08", { base: "CMV_REAL", realizadoPercentual: 35, status: "VERMELHO" }), mes("2026-09", { realizadoPercentual: 25, status: "VERDE" })],
  consolidado: {
    faturamento: 300000, compras: 90000, comprasSobreFaturamento: 30, realizadoPercentual: 30, custoConsiderado: 90000,
    meta: { alvoPercentual: 32, alertaPercentual: 30 }, status: "AMARELO",
    placar: { verde: 1, amarelo: 1, vermelho: 1, semMeta: 0 }, meses: { total: 3, cmvReal: 1, compras: 2 },
  },
  ...o,
});

const geral: LinhaPainelMetaCmv = {
  escopo: "GERAL", divisao: null, nome: "Geral", faturamento: 100000, meta: { id: "m1", alvoPercentual: 30, alertaPercentual: 27 },
  compras: 33000, pedidosAbertos: 2000, base: "COMPRAS", comprasSobreFaturamento: 33, realizadoPercentual: 33, status: "VERMELHO", projecao: null,
};
const painel = (m = "2026-11"): PainelMetasCmv => ({
  mes: m, hoje: "2026-12-01", ateODia: `${m}-30`, mesCorrente: false, faturamento: 100000, cmvRealCiclo: null,
  linhas: [geral, { ...geral, escopo: "DIVISAO", divisao: "BUFFET", nome: "Buffet", faturamento: 40000, compras: 14000, realizadoPercentual: 35, meta: null, status: "SEM_DADOS" }],
  historico: [mes("2026-10"), mes(m)],
});
const vazio = { linhas: [], outros: { quantidade: 0, compras: 0, comprasAnterior: 0 }, total: 0, totalAnterior: 0 };
const visoes = (m = "2026-11"): VisoesMetaCmv => ({
  mes: m, mesAnterior: "2026-10", ateODia: `${m}-30`, mesCorrente: false, diasNoMes: 30, diasNoMesAnterior: 31, comparacaoAteODia: 30,
  meta: { alvoPercentual: 30, alertaPercentual: 27 }, faturamento: 100000, faturamentoAnterior: 90000, ritmo: { atual: [], anterior: [] },
  distribuicao: { categoria: vazio, subcategoria: vazio, produto: vazio, fornecedor: { ...vazio, linhas: [{ id: "f1", nome: "Hortifruti Exemplo", compras: 20000, comprasAnterior: 10000 }], total: 20000, totalAnterior: 10000 } },
});

const comparado = (o: Partial<ResumoComparadoMetaCmv>): ResumoComparadoMetaCmv => ({
  de: "2026-04", ate: "2026-06", faturamento: 300000, compras: 84000, realizadoPercentual: 28, comprasSobreFaturamento: 28,
  meta: null, status: "SEM_DADOS", poucasNotas: { mediana: 150, meses: [] }, mesesSemFaturamento: 0, ...o,
});
const analise = (o: Partial<AnalisePeriodoMetasCmv> = {}): AnalisePeriodoMetasCmv => ({
  de: "2026-07", ate: "2026-09", incluiMesCorrente: false,
  divisoes: [
    { divisao: "BUFFET", nome: "Buffet", faturamento: 120000, compras: 45600, realizadoPercentual: 38, meta: { alvoPercentual: 33, alertaPercentual: 30 }, status: "VERMELHO", desvioEmReais: 6000, mesesSemMeta: 0 },
    { divisao: "BAR", nome: "Bar", faturamento: 60000, compras: 13200, realizadoPercentual: 22, meta: { alvoPercentual: 25, alertaPercentual: 22 }, status: "AMARELO", desvioEmReais: -1800, mesesSemMeta: 0 },
    { divisao: "DELIVERY", nome: "Delivery", faturamento: 30000, compras: 9000, realizadoPercentual: 30, meta: null, status: "SEM_DADOS", desvioEmReais: null, mesesSemMeta: 3 },
  ],
  comprasSemDivisao: 1500,
  altas: {
    comparacao: { de: "2026-04", ate: "2026-06", ateODia: "2026-06-30" },
    categoria: [{ id: "c1", nome: "Peixes Exemplo", compras: 30000, comprasAnterior: 20000, aumento: 10000 }],
    fornecedor: [{ id: "f1", nome: "Pescados Exemplo", compras: 25000, comprasAnterior: 0, aumento: 25000 }],
    produto: [],
  },
  comparativos: {
    anterior: comparado({}),
    anoAnterior: comparado({ de: "2025-07", ate: "2025-09", compras: 400, realizadoPercentual: 0.13, poucasNotas: { mediana: 150, meses: [{ mes: "2025-07", notas: 0 }, { mes: "2025-08", notas: 0 }, { mes: "2025-09", notas: 2 }] } }),
  },
  ...o,
});

let imprimir: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.clearAllMocks();
  getMetasCmv.mockResolvedValue({ divisoes: [], metas: [] });
  getPeriodoMetasCmv.mockImplementation(async (de: string, ate: string) => periodo({ de, ate }));
  getPainelMetasCmv.mockImplementation(async (m: string) => painel(m));
  getVisoesMetasCmv.mockImplementation(async (m: string) => visoes(m));
  getAnalisePeriodoMetasCmv.mockImplementation(async (de: string, ate: string) => analise({ de, ate }));
  imprimir = vi.fn();
  window.print = imprimir as unknown as typeof window.print;
});
afterEach(() => { document.body.classList.remove("imprimindo-metas-cmv"); });

describe("CmvMetas — período", () => {
  test("com de e até no endereço, mostra o período somado e não o painel do mês", async () => {
    renderTela("/cmv/metas?de=2026-07&ate=2026-09");
    expect(await screen.findByText("CMV do período")).toBeInTheDocument();
    expect(getPeriodoMetasCmv).toHaveBeenCalledWith("2026-07", "2026-09");
    expect(getPainelMetasCmv).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { level: 1, name: "jul/2026 a set/2026 · 3 meses" })).toBeInTheDocument();
    expect(screen.getByText("1 dentro")).toBeInTheDocument();
    expect(screen.getByText("1 acima")).toBeInTheDocument();
    // Mistura de bases vira aviso, não fica escondida.
    expect(screen.getByText(/1 mês entra pelo CMV real do ciclo e 2 por compras/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Mês a mês (geral)" })).toBeInTheDocument();
  });

  test("o botão Período parte dos 3 meses que terminam no mês da tela; Um mês volta ao último mês", async () => {
    renderTela("/cmv/metas?mes=2026-11");
    await screen.findByText("CMV do mês");
    fireEvent.click(screen.getByRole("button", { name: "Período" }));
    await waitFor(() => expect(getPeriodoMetasCmv).toHaveBeenCalledWith("2026-09", "2026-11"));
    await screen.findByText("CMV do período");
    getPainelMetasCmv.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Um mês" }));
    await waitFor(() => expect(getPainelMetasCmv).toHaveBeenCalledWith("2026-11"));
  });

  test("atalho escolhe o período e fica marcado", async () => {
    renderTela("/cmv/metas?de=2026-07&ate=2026-09");
    await screen.findByText("CMV do período");
    fireEvent.click(screen.getByRole("button", { name: "Ano passado" }));
    const esperado = periodoDoAtalho("ano-passado", competenceOf(new Date()));
    await waitFor(() => expect(getPeriodoMetasCmv).toHaveBeenCalledWith(esperado.de, esperado.ate));
    expect(screen.getByRole("button", { name: "Ano passado" })).toHaveAttribute("aria-pressed", "true");
  });

  test("período inválido mostra o motivo e não consulta", async () => {
    renderTela("/cmv/metas?de=2026-09&ate=2026-07");
    expect(await screen.findByText("O mês inicial vem depois do final.")).toBeInTheDocument();
    await waitFor(() => expect(getMetasCmv).toHaveBeenCalled());
    expect(getPeriodoMetasCmv).not.toHaveBeenCalled();
  });

  test("de/até à mão: só consulta quando o período fecha", async () => {
    renderTela("/cmv/metas?de=2026-07&ate=2026-09");
    await screen.findByText("CMV do período");
    getPeriodoMetasCmv.mockClear();
    fireEvent.change(screen.getByLabelText("De"), { target: { value: "2026-10" } });
    expect(screen.getByRole("alert")).toHaveTextContent("O mês inicial vem depois do final.");
    expect(getPeriodoMetasCmv).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("De"), { target: { value: "2026-05" } });
    await waitFor(() => expect(getPeriodoMetasCmv).toHaveBeenCalledWith("2026-05", "2026-09"));
  });
});

describe("CmvMetas — PDF", () => {
  test("do período: a folha traz o resultado em palavras e o mês a mês, e abre a impressão", async () => {
    renderTela("/cmv/metas?de=2026-07&ate=2026-09");
    await screen.findByText("CMV do período");
    fireEvent.click(screen.getByRole("button", { name: /Gerar PDF/ }));
    await waitFor(() => expect(imprimir).toHaveBeenCalledOnce());
    const folha = document.querySelector(".fmt")!;
    expect(folha).toHaveTextContent("No período: CMV de 30,0% contra a meta de 32,0% (alerta em 30,0%). Em alerta, 2 pontos abaixo da meta.");
    expect(folha).toHaveTextContent("Gerado em");
    expect(folha).toHaveTextContent("por Pessoa Exemplo");
    expect(folha.querySelectorAll(".fmt-mensal tbody tr")).toHaveLength(3);
    expect(document.title).toBe("Metas de CMV - jul/2026 a set/2026 · 3 meses - Pateo da Luz");
    // Fechar a impressão desmonta a folha e devolve o título.
    fireEvent(window, new Event("afterprint"));
    await waitFor(() => expect(document.querySelector(".fmt")).toBeNull());
    expect(document.title).not.toContain("Metas de CMV");
    expect(document.body).not.toHaveClass("imprimindo-metas-cmv");
  });

  test("do mês: divisões e onde foram as compras entram na folha", async () => {
    renderTela("/cmv/metas?mes=2026-11");
    await screen.findByText("CMV do mês");
    await waitFor(() => expect(getVisoesMetasCmv).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole("button", { name: /Gerar PDF/ })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: /Gerar PDF/ }));
    const folha = document.querySelector(".fmt")!;
    expect(folha).toHaveTextContent("No mês: CMV de 33,0% contra a meta de 30,0%");
    expect(folha).toHaveTextContent("Buffet");
    expect(folha).toHaveTextContent("Hortifruti Exemplo");
    expect(folha).toHaveTextContent("+100%");
  });

  test("bloqueado com os valores ocultos e enquanto os números não chegam", async () => {
    let soltar: (p: PeriodoMetasCmv) => void = () => undefined;
    getPeriodoMetasCmv.mockReturnValue(new Promise<PeriodoMetasCmv>((r) => { soltar = r; }));
    renderTela("/cmv/metas?de=2026-07&ate=2026-09");
    expect(screen.getByRole("button", { name: /Gerar PDF/ })).toBeDisabled();
    soltar(periodo());
    await screen.findByText("CMV do período");
    expect(screen.getByRole("button", { name: /Gerar PDF/ })).toBeEnabled();
  });

  test("com ocultar valores ligado o PDF não sai", async () => {
    renderTela("/cmv/metas?de=2026-07&ate=2026-09", sessao({ hideSensitiveValues: true }));
    await screen.findByText("CMV do período");
    expect(screen.getByRole("button", { name: /Gerar PDF/ })).toBeDisabled();
  });
});

describe("avisos e placar do período", () => {
  const c = periodo().consolidado;
  test("mês sem meta e sem faturamento não tira a meta do período, e o aviso diz isso", () => {
    const p = periodo({ consolidado: { ...c, placar: { ...c.placar, semMeta: 2 }, meses: { total: 5, cmvReal: 1, compras: 4 } } });
    expect(avisosDoPeriodo(p)[0]).toBe("2 meses do período não têm meta geral, mas também não tiveram faturamento: não pesam na meta do período.");
  });
  test("sem meta no período, o aviso diz que não há com o que comparar", () => {
    const p = periodo({ consolidado: { ...c, meta: null, status: "SEM_DADOS", placar: { ...c.placar, semMeta: 1 } } });
    expect(avisosDoPeriodo(p)[0]).toBe("1 mês do período não tem meta geral: o período fica sem meta para comparar.");
  });
  test("placar fecha com o total: mês com meta e sem faturamento aparece à parte", () => {
    const p = periodo({ consolidado: { ...c, meses: { total: 4, cmvReal: 1, compras: 3 } } });
    expect(textoDoPlacar(p)).toEqual(["1 dentro", "1 em alerta", "1 acima", "1 sem faturamento"]);
  });
});

describe("CmvMetas — fase 2 (decisão)", () => {
  test("no mês: quanto o CMV acima da meta custou em R$, no geral e na divisão", async () => {
    renderTela("/cmv/metas?mes=2026-11");
    await screen.findByText("CMV do mês");
    // 33% contra 30% em 100 mil de faturamento: 3 mil além da meta.
    const geral = screen.getAllByText("Além da meta")[0].closest("div")!;
    expect(geral).toHaveTextContent("3.000,00");
  });

  test("no período: desvio somado, divisões (a que mais custou primeiro) e comparativos sem comparar o que está incompleto", async () => {
    getPeriodoMetasCmv.mockImplementation(async (de: string, ate: string) => {
      const p = periodo({ de, ate });
      return { ...p, consolidado: { ...p.consolidado, desvioEmReais: 4500, poucasNotas: { mediana: 150, meses: [] } } };
    });
    renderTela("/cmv/metas?de=2026-07&ate=2026-09");
    expect(await screen.findByText("Além da meta no período")).toBeInTheDocument();
    expect(screen.getByText("Além da meta no período").closest("div")).toHaveTextContent("4.500,00");
    const divisoes = await screen.findByRole("table", { name: /Divisões no período/ });
    const linhas = divisoes.querySelectorAll("tbody tr");
    expect(linhas[0]).toHaveTextContent("Buffet");
    expect(linhas[0]).toHaveTextContent("+ R$");
    expect(linhas[1]).toHaveTextContent("Bar");
    expect(linhas[1]).toHaveTextContent("− R$");
    expect(linhas[2]).toHaveTextContent("falta em 3 meses");
    expect(screen.getByText(/1.500,00/).closest("p")).toHaveTextContent("sem regra de rateio");

    const comp = screen.getByRole("table", { name: /comparado com o anterior/ });
    const [, anterior, anoPassado] = comp.querySelectorAll("tbody tr");
    expect(anterior).toHaveTextContent("+2 pts"); // 30% agora contra 28%
    expect(anoPassado).toHaveTextContent("Incompleto no ERP: 3 meses com poucas notas lançadas");
    const celulas = anoPassado.querySelectorAll("td");
    expect(celulas[celulas.length - 1]).toHaveTextContent("—"); // a diferença não sai: dado incompleto
  });

  test("maiores altas por categoria, fornecedor e produto", async () => {
    renderTela("/cmv/metas?de=2026-07&ate=2026-09");
    expect(await screen.findByText("Peixes Exemplo")).toBeInTheDocument();
    expect(screen.getByText("+50%")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Fornecedor" }));
    expect(screen.getByText("Pescados Exemplo")).toBeInTheDocument();
    expect(screen.getByText("novo")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Produto" }));
    expect(screen.getByText("Nada cresceu contra o período de comparação.")).toBeInTheDocument();
  });

  test("comparação incompleta no ERP: as altas não são listadas (tudo pareceria novo)", async () => {
    getAnalisePeriodoMetasCmv.mockImplementation(async (de: string, ate: string) => {
      const a = analise({ de, ate });
      return { ...a, comparativos: { ...a.comparativos, anterior: comparado({ mesesSemFaturamento: 2 }) } };
    });
    renderTela("/cmv/metas?de=2026-07&ate=2026-09");
    expect(await screen.findByText(/Sem comparação confiável/)).toHaveTextContent("2 sem faturamento");
    expect(screen.queryByText("Peixes Exemplo")).toBeNull();
  });

  test("sem um mês normal de referência, o comparativo não é tratado como completo", async () => {
    getAnalisePeriodoMetasCmv.mockImplementation(async (de: string, ate: string) => {
      const a = analise({ de, ate });
      return { ...a, comparativos: { ...a.comparativos, anterior: comparado({ poucasNotas: { mediana: 4, meses: [], semBase: true } }) } };
    });
    renderTela("/cmv/metas?de=2026-07&ate=2026-09");
    const comp = await screen.findByRole("table", { name: /comparado com o anterior/ });
    const anterior = comp.querySelectorAll("tbody tr")[1];
    expect(anterior).toHaveTextContent("Não dá para conferir se as compras estão lançadas");
    const celulas = anterior.querySelectorAll("td");
    expect(celulas[celulas.length - 1]).toHaveTextContent("—");
  });

  test("aviso de poucas notas lançadas no período", async () => {
    getPeriodoMetasCmv.mockImplementation(async (de: string, ate: string) => {
      const p = periodo({ de, ate });
      return { ...p, consolidado: { ...p.consolidado, poucasNotas: { mediana: 160, meses: [{ mes: "2026-07", notas: 5 }] } } };
    });
    renderTela("/cmv/metas?de=2026-07&ate=2026-09");
    expect(await screen.findByText(/Poucas notas de compra lançadas em jul\/26 \(5 notas\), contra 160/)).toBeInTheDocument();
  });

  test("a análise falhou: o resumo do período fica e o erro aparece no lugar dela", async () => {
    getAnalisePeriodoMetasCmv.mockRejectedValue(new Error("Falha de teste"));
    renderTela("/cmv/metas?de=2026-07&ate=2026-09");
    expect(await screen.findByText("Falha de teste")).toBeInTheDocument();
    expect(screen.getByText("CMV do período")).toBeInTheDocument();
  });

  test("o PDF do período leva divisões, comparativos e altas", async () => {
    renderTela("/cmv/metas?de=2026-07&ate=2026-09");
    await screen.findByText("Peixes Exemplo");
    fireEvent.click(screen.getByRole("button", { name: /Gerar PDF/ }));
    const folha = document.querySelector(".fmt")!;
    expect(folha).toHaveTextContent("Divisões no período");
    expect(folha).toHaveTextContent("+ R$ 6.000,00");
    expect(folha).toHaveTextContent("não comparável");
    expect(folha).toHaveTextContent("Pescados Exemplo");
    fireEvent(window, new Event("afterprint"));
  });
});

const item = (o: Partial<ItemComparadoMetaCmv>): ItemComparadoMetaCmv => ({
  produtoId: "p1", nome: "Tomate Exemplo", unidade: "KG", precoAnterior: 8, precoAtual: 10, variacaoPreco: 25,
  quantidadeAnterior: 100, quantidadeAtual: 120, efeitoPreco: 240, efeitoQuantidade: 160, ...o,
});
const precoOuQuantidade = (o: Partial<PrecoOuQuantidadeMetaCmv> = {}): PrecoOuQuantidadeMetaCmv => ({
  comprasAtual: 90000, comprasAnterior: 84000, variacao: 6000, efeitoPreco: 3000, efeitoQuantidade: 1500,
  novos: { valor: 2000, itens: 3 }, sairam: { valor: 800, itens: 2 },
  semSeparacao: { variacao: 300, itens: [{ produtoId: "x", nome: "Abobrinha Exemplo", valorAtual: 500, valorAnterior: 200, motivo: "preço de alguma nota fora do padrão (conferir a unidade)" }] },
  cobertura: 96,
  maisSubiram: [item({})],
  maisCairam: [item({ produtoId: "p2", nome: "Cebola Exemplo", precoAnterior: 6, precoAtual: 5, variacaoPreco: -16.67, efeitoPreco: -50, efeitoQuantidade: 0 })],
  maisCompraram: [],
  ...o,
});

describe("Preço ou quantidade (fase 3)", () => {
  test("a frase diz quanto foi preço, quanto foi quantidade e o peso do preço no CMV", () => {
    expect(fraseDoPreco(precoOuQuantidade(), 300000).replace(/\s/g, " ")).toBe("Nos mesmos produtos, o preço somou R$ 3.000 e a quantidade somou R$ 1.500. Só o preço pesou 1 ponto no CMV do período.");
    expect(fraseDoPreco(precoOuQuantidade({ efeitoPreco: -900, efeitoQuantidade: -100 }), 300000).replace(/\s/g, " "))
      .toBe("Nos mesmos produtos, o preço economizou R$ 900 e a quantidade reduziu R$ 100. Só o preço aliviou 0,3 ponto no CMV do período.");
  });

  test("os passos da ponte levam do antes ao agora", () => {
    const p = precoOuQuantidade();
    const passos = passosDaPonte(p);
    expect(passos.map((x) => x.rotulo)).toEqual(["Preço", "Quantidade", "Produtos novos", "Produtos que saíram", "Sem separação"]);
    expect(p.comprasAnterior + passos.reduce((a, x) => a + x.valor, 0)).toBe(p.comprasAtual);
  });

  test("na tela: ponte, produtos que subiram e caíram, e os que precisam conferir a nota", async () => {
    getAnalisePeriodoMetasCmv.mockImplementation(async (de: string, ate: string) => analise({ de, ate, precoOuQuantidade: precoOuQuantidade() }));
    renderTela("/cmv/metas?de=2026-07&ate=2026-09");
    expect(await screen.findByRole("heading", { name: "Preço ou quantidade?" })).toBeInTheDocument();
    const ponte = screen.getByRole("list", { name: "Do valor de antes ao de agora" });
    expect(ponte).toHaveTextContent("Compras antes");
    expect(ponte).toHaveTextContent(/\+ R\$\s?3\.000/);
    expect(ponte).toHaveTextContent(/− R\$\s?800/);
    expect(screen.getByText(/cobrem 96% das compras/)).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Subiram de preço" })).toHaveTextContent("Tomate Exemplo");
    fireEvent.click(screen.getByRole("tab", { name: "Caíram de preço" }));
    expect(screen.getByRole("table", { name: "Caíram de preço" })).toHaveTextContent("Cebola Exemplo");
    fireEvent.click(screen.getByRole("tab", { name: "Mais comprados" }));
    expect(screen.getByText("Nenhum produto foi comprado em maior quantidade.")).toBeInTheDocument();
    expect(screen.getByText(/1 produto ficou sem separação/)).toBeInTheDocument();
    expect(screen.getByText("Abobrinha Exemplo")).toBeInTheDocument();
  });

  test("com a comparação incompleta no ERP, não separa (quase tudo pareceria novo)", async () => {
    getAnalisePeriodoMetasCmv.mockImplementation(async (de: string, ate: string) => {
      const a = analise({ de, ate, precoOuQuantidade: precoOuQuantidade() });
      return { ...a, comparativos: { ...a.comparativos, anterior: comparado({ mesesSemFaturamento: 1 }) } };
    });
    renderTela("/cmv/metas?de=2026-07&ate=2026-09");
    await screen.findByRole("heading", { name: "Preço ou quantidade?" });
    expect(screen.queryByRole("list", { name: "Do valor de antes ao de agora" })).toBeNull();
    expect(screen.queryByText("Tomate Exemplo")).toBeNull();
  });

  test("o PDF do período leva preço ou quantidade", async () => {
    getAnalisePeriodoMetasCmv.mockImplementation(async (de: string, ate: string) => analise({ de, ate, precoOuQuantidade: precoOuQuantidade() }));
    renderTela("/cmv/metas?de=2026-07&ate=2026-09");
    await screen.findByRole("heading", { name: "Preço ou quantidade?" });
    fireEvent.click(screen.getByRole("button", { name: /Gerar PDF/ }));
    const folha = document.querySelector(".fmt")!;
    expect(folha).toHaveTextContent("Preço ou quantidade?");
    expect(folha).toHaveTextContent("Só o preço pesou 1 ponto");
    expect(folha).toHaveTextContent("Tomate Exemplo");
    expect(folha).toHaveTextContent("conferir as notas: Abobrinha Exemplo");
    fireEvent(window, new Event("afterprint"));
  });
});
