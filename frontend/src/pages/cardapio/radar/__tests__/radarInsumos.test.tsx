import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { LinhaDoRadar } from "../../../../api/client";

vi.mock("../../../../api/client", async () => {
  const real = await vi.importActual<typeof import("../../../../api/client")>("../../../../api/client");
  return {
    ApiError: real.ApiError,
    getRadarDeInsumos: vi.fn(),
    getSugestoesDeTroca: vi.fn(),
    getSimulacaoDeTroca: vi.fn(),
    searchDishProducts: vi.fn(),
  };
});

import { ApiError, getRadarDeInsumos, getSimulacaoDeTroca, getSugestoesDeTroca } from "../../../../api/client";
import { HideValuesProvider } from "../../../../design-system";
import { SessionContext, type SessionContextValue } from "../../../../context/SessionContext";
import { RadarInsumos } from "../RadarInsumos";
import {
  FILTRO_INICIAL, aplicarFiltroNaUrl, categoriasDoRadar, filtrarRadar, filtroDaUrl, lerFator, nomeDaCategoria, pct, resumirRadar,
  resumirSimulacao, rotuloDaEconomia, sentidoDoEfeito, vereditoDoRadar,
} from "../regrasDoRadar";

const SESSAO = { user: { id: "u1", role: "ADMIN" }, hasPermission: () => true, canAccessSection: () => true } as unknown as SessionContextValue;
const renderizar = (url = "/cardapio/radar-insumos") => render(
  <MemoryRouter initialEntries={[url]}>
    <SessionContext.Provider value={SESSAO}><HideValuesProvider><RadarInsumos /></HideValuesProvider></SessionContext.Provider>
  </MemoryRouter>,
);

const linha = (over: Partial<LinhaDoRadar>): LinhaDoRadar => ({
  productId: "p1", name: "ALCATRA", category: "CARNES E AVES", unit: "KG", precoRecente: 60, precoBase: 50, variacao: 0.2,
  situacao: "SUBIU", gastoRecente: 1200, impacto: 200, comprasBase: 3, comprasRecentes: 2, ultimaCompra: "2026-11-20", ...over,
});
const LINHAS = [
  linha({}),
  linha({ productId: "p2", name: "BERINJELA", category: "FLV", precoBase: 5.85, precoRecente: 1.43, variacao: -0.76, situacao: "CAIU", impacto: -2168, comprasRecentes: 1 }),
  linha({ productId: "p3", name: "ACEM", precoBase: 30, precoRecente: 29.9, variacao: -0.003, situacao: "ESTAVEL", impacto: -0.2 }),
];
const PERIODO = { recente: { de: "2026-11-01", ate: "2026-11-30" }, base: { de: "2026-08-02", ate: "2026-10-31" } };

describe("regras do radar", () => {
  test("filtra por situação, categoria e nome sem acento, e ordena", () => {
    expect(filtrarRadar(LINHAS, { ...FILTRO_INICIAL, situacao: "CAIU" }).map((l) => l.name)).toEqual(["BERINJELA"]);
    expect(filtrarRadar(LINHAS, { ...FILTRO_INICIAL, categoria: "FLV" })).toHaveLength(1);
    expect(filtrarRadar([linha({ name: "SALMÃO" })], { ...FILTRO_INICIAL, busca: "salmao" })).toHaveLength(1);
    expect(filtrarRadar(LINHAS, { ...FILTRO_INICIAL, ordem: "queda" })[0]!.name).toBe("BERINJELA");
    expect(filtrarRadar(LINHAS, { ...FILTRO_INICIAL, ordem: "nome" }).map((l) => l.name)).toEqual(["ACEM", "ALCATRA", "BERINJELA"]);
  });
  test("resume alta, queda e estáveis", () => {
    expect(resumirRadar(LINHAS)).toEqual({ subiram: 1, cairam: 1, estaveis: 1, custoDaAlta: 200, ganhoDaQueda: 2168 });
  });
  test("o veredito aponta o que está mais barato e o que segurar", () => {
    const v = vereditoDoRadar(LINHAS);
    expect(v.tom).toBe("success");
    expect(v.texto).toMatch(/Mais barato agora: Berinjela/);
    expect(v.texto).toMatch(/Segure Alcatra/);
    expect(vereditoDoRadar([LINHAS[2]!]).tom).toBe("info");
  });
  test("categorias legíveis e em ordem", () => {
    expect(nomeDaCategoria("FLV")).toBe("Hortifrúti (FLV)");
    expect(categoriasDoRadar(LINHAS)).toEqual(["CARNES E AVES", "FLV"]);
  });
  test("textos: %, efeito em palavras, economia e fator", () => {
    expect(pct(-0.76)).toBe("−76%");
    expect(pct(0.001)).toBe("0%");
    expect(sentidoDoEfeito(-0.2)).toBe("igual");
    expect(sentidoDoEfeito(324)).toBe("mais");
    expect(rotuloDaEconomia(0)).toBe("mesmo preço");
    expect(rotuloDaEconomia(-0.12)).toBe("12% mais caro");
    expect(lerFator("1,15")).toBe(1.15);
    expect(lerFator("")).toBeNull();
    expect(lerFator("9")).toBeNull();
  });
  test("o filtro vai e volta pelo endereço, sem gravar o padrão", () => {
    const params = aplicarFiltroNaUrl(new URLSearchParams("aba=radar"), { situacao: "CAIU", categoria: "FLV", busca: "", ordem: "efeito" });
    expect(params.toString()).toBe("aba=radar&situacao=caiu&categoria=FLV");
    expect(filtroDaUrl(params)).toEqual({ situacao: "CAIU", categoria: "FLV", busca: "", ordem: "efeito" });
    expect(filtroDaUrl(new URLSearchParams("situacao=xx&ordem=zz"))).toEqual(FILTRO_INICIAL);
  });
  test("resumo da simulação: quantas ficam mais baratas e a média por porção", () => {
    const r = resumirSimulacao([
      { dishId: "a", name: "A", menu: "CARDAPIO", custoAntes: 10, custoDepois: 7, diferenca: -3, porcoesNoMes: null, efeitoNoMes: null },
      { dishId: "b", name: "B", menu: "DELIVERY", custoAntes: 10, custoDepois: 9, diferenca: -1, porcoesNoMes: null, efeitoNoMes: null },
    ]);
    expect(r).toMatchObject({ baratas: 2, caras: 0, media: -2 });
    expect(r.variacao).toBeCloseTo(-0.2);
  });
});

describe("tela do radar", () => {
  beforeEach(() => {
    vi.mocked(getRadarDeInsumos).mockResolvedValue({ hoje: "2026-11-30", periodo: PERIODO, linhas: LINHAS });
    vi.mocked(getSugestoesDeTroca).mockResolvedValue({
      original: { id: "p1", name: "ALCATRA", unit: "KG", averageCost: 56 },
      fonteDoCusto: "ESTOQUE",
      sugestoes: [{ produto: { id: "p9", name: "ACEM", unit: "KG", averageCost: 30 }, nota: "Cozido ou desfiado.", economia: 0.46 }],
    });
    vi.mocked(getSimulacaoDeTroca).mockResolvedValue({
      de: { id: "p1", name: "ALCATRA", unit: "KG", custo: 56 }, para: { id: "p9", name: "ACEM", unit: "KG", custo: 30 }, fator: 1,
      fonteDoCusto: "ESTOQUE", fichasQueUsam: 2,
      fichas: [{ dishId: "d1", name: "Alcatra acebolada", menu: "CARDAPIO", custoAntes: 12.2, custoDepois: 7, diferenca: -5.2, porcoesNoMes: 120, efeitoNoMes: -624 }],
      volume: { hoje: "2026-11-30", de: "2026-10-31", ate: "2026-11-29", dias: 30, efeitoNoMes: -624, fichasComVolume: 1, fichasSemVolume: 0 },
      ignoradas: [{ dishId: "d2", name: "Strogonoff", motivo: "Usa ficha de produção como ingrediente; confira à mão." }],
    });
  });

  test("mostra o período, o veredito, os cartões e a tabela com o efeito em palavras", async () => {
    renderizar();
    expect(await screen.findByText("BERINJELA")).toBeInTheDocument();
    expect(screen.getByText(/01\/11 a 30\/11/)).toBeInTheDocument();
    expect(screen.getByText(/Mais barato agora: Berinjela/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Caíram de preço/ })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("Caiu −76%")).toBeInTheDocument();
    expect(screen.getByText("Pouca compra no mês")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Radar de preços (3)" })).toBeInTheDocument();
  });

  test("o cartão filtra a lista e clicar de novo volta para todos", async () => {
    renderizar();
    const caiu = await screen.findByRole("button", { name: /Caíram de preço/ });
    fireEvent.click(caiu);
    expect(caiu).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText("ALCATRA")).not.toBeInTheDocument();
    expect(screen.getByText(/de 3 insumos/)).toBeInTheDocument();
    fireEvent.click(caiu);
    expect(await screen.findByText("ALCATRA")).toBeInTheDocument();
  });

  test("'Simular troca' abre o simulador com o insumo; a sugestão calcula sozinha", async () => {
    renderizar();
    await screen.findByText("BERINJELA");
    fireEvent.click(screen.getByRole("button", { name: "Simular troca de ALCATRA" }));
    expect(await screen.findByRole("tab", { name: "Simulador de troca", selected: true })).toBeInTheDocument();
    expect(screen.getByText("46% mais barato")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Usar este: ACEM" }));
    await waitFor(() => expect(getSimulacaoDeTroca).toHaveBeenCalledWith("p1", "p9", 1));
    expect(await screen.findByText("Alcatra acebolada")).toBeInTheDocument();
    expect(screen.getByText(/1 de 1 ficha fica mais barata/)).toBeInTheDocument();
    expect(screen.getByText(/custo médio do estoque/)).toBeInTheDocument();
    expect(screen.getByText("1 ficha ficou fora da conta")).toBeInTheDocument();
  });

  test("a economia por mês aparece em destaque, com as porções vendidas e o período", async () => {
    renderizar("/cardapio/radar-insumos?aba=simulador&de=p1&deNome=ALCATRA&para=p9&paraNome=ACEM");
    const mes = await screen.findByRole("region", { name: "Efeito da troca por mês" });
    expect(within(mes).getByText(/Economia estimada por mês/)).toBeInTheDocument();
    expect(within(mes).getByText(/624/)).toBeInTheDocument();
    expect(within(mes).getByText(/31\/10 a 29\/11/)).toBeInTheDocument();
    const linha = screen.getByText("Alcatra acebolada").closest("tr")!;
    expect(within(linha).getByText("120")).toBeInTheDocument();
    // Duas leituras na mesma linha: por porção e por mês.
    expect(within(linha).getAllByText(/economiza/, { selector: "span" })).toHaveLength(2);
  });

  test("ficha sem venda ligada fica marcada e entra na contagem do aviso, nunca como zero", async () => {
    vi.mocked(getSimulacaoDeTroca).mockResolvedValue({
      de: { id: "p1", name: "ALCATRA", unit: "KG", custo: 56 }, para: { id: "p9", name: "ACEM", unit: "KG", custo: 30 }, fator: 1,
      fonteDoCusto: "ESTOQUE", fichasQueUsam: 2,
      fichas: [
        { dishId: "d1", name: "Alcatra acebolada", menu: "CARDAPIO", custoAntes: 12.2, custoDepois: 7, diferenca: -5.2, porcoesNoMes: 120, efeitoNoMes: -624 },
        { dishId: "d3", name: "Alcatra na chapa", menu: "DELIVERY", custoAntes: 10, custoDepois: 8, diferenca: -2, porcoesNoMes: null, efeitoNoMes: null },
      ],
      volume: { hoje: "2026-11-30", de: "2026-10-31", ate: "2026-11-29", dias: 30, efeitoNoMes: -624, fichasComVolume: 1, fichasSemVolume: 1 },
      ignoradas: [],
    });
    renderizar("/cardapio/radar-insumos?aba=simulador&de=p1&deNome=ALCATRA&para=p9&paraNome=ACEM");
    const mes = await screen.findByRole("region", { name: "Efeito da troca por mês" });
    expect(within(mes).getByText(/1 ficha sem venda ligada fica fora da conta/)).toBeInTheDocument();
    const linha = screen.getByText("Alcatra na chapa").closest("tr")!;
    expect(within(linha).getByText("sem venda")).toBeInTheDocument();
  });

  test("sem nenhuma venda ligada, explica onde ligar em vez de mostrar R$ 0 por mês", async () => {
    vi.mocked(getSimulacaoDeTroca).mockResolvedValue({
      de: { id: "p1", name: "ALCATRA", unit: "KG", custo: 56 }, para: { id: "p9", name: "ACEM", unit: "KG", custo: 30 }, fator: 1,
      fonteDoCusto: "ESTOQUE", fichasQueUsam: 1,
      fichas: [{ dishId: "d1", name: "Alcatra acebolada", menu: "CARDAPIO", custoAntes: 12.2, custoDepois: 7, diferenca: -5.2, porcoesNoMes: null, efeitoNoMes: null }],
      volume: { hoje: "2026-11-30", de: "2026-10-31", ate: "2026-11-29", dias: 30, efeitoNoMes: 0, fichasComVolume: 0, fichasSemVolume: 1 },
      ignoradas: [],
    });
    renderizar("/cardapio/radar-insumos?aba=simulador&de=p1&deNome=ALCATRA&para=p9&paraNome=ACEM");
    expect(await screen.findByText(/Ligue os produtos do PDV aos pratos/)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Efeito da troca por mês" })).not.toBeInTheDocument();
    expect(screen.queryByText("Vendidas em 30 dias")).not.toBeInTheDocument();
  });

  test("só com fichas de delivery, não manda ligar produto do PDV (não há o que ligar)", async () => {
    vi.mocked(getSimulacaoDeTroca).mockResolvedValue({
      de: { id: "p1", name: "ALCATRA", unit: "KG", custo: 56 }, para: { id: "p9", name: "ACEM", unit: "KG", custo: 30 }, fator: 1,
      fonteDoCusto: "ESTOQUE", fichasQueUsam: 1,
      fichas: [{ dishId: "d3", name: "Alcatra na chapa", menu: "DELIVERY", custoAntes: 10, custoDepois: 8, diferenca: -2, porcoesNoMes: null, efeitoNoMes: null }],
      volume: { hoje: "2026-11-30", de: "2026-10-31", ate: "2026-11-29", dias: 30, efeitoNoMes: 0, fichasComVolume: 0, fichasSemVolume: 1 },
      ignoradas: [],
    });
    renderizar("/cardapio/radar-insumos?aba=simulador&de=p1&deNome=ALCATRA&para=p9&paraNome=ACEM");
    expect(await screen.findByText(/o delivery não tem venda por prato/)).toBeInTheDocument();
    expect(screen.queryByText(/Ligue os produtos do PDV/)).not.toBeInTheDocument();
  });

  test("a simulação aberta pelo endereço mostra o resultado", async () => {
    renderizar("/cardapio/radar-insumos?aba=simulador&de=p1&deNome=ALCATRA&para=p9&paraNome=ACEM");
    const resultado = await screen.findByRole("region", { name: "Resultado da simulação" });
    expect(await within(resultado).findByText("Alcatra acebolada")).toBeInTheDocument();
  });

  test("sem permissão de custos, explica o que falta em vez de uma lista vazia", async () => {
    vi.mocked(getRadarDeInsumos).mockRejectedValue(new ApiError("Usuário sem permissão para ver custos do estoque.", 403));
    renderizar();
    expect(await screen.findByText(/permissão “Custos do estoque”/)).toBeInTheDocument();
    expect(screen.queryByText(/Nenhum insumo/)).not.toBeInTheDocument();
  });

  test("outro erro mostra 'Tentar de novo' e recarrega", async () => {
    vi.mocked(getRadarDeInsumos).mockRejectedValueOnce(new Error("Falha de rede"));
    renderizar();
    fireEvent.click(await screen.findByRole("button", { name: /Tentar de novo/ }));
    expect(await screen.findByText("BERINJELA")).toBeInTheDocument();
  });
});
