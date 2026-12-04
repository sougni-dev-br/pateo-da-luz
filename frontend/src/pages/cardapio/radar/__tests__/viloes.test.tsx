import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { InsumoVilao, PratoVilao, DadosDosViloes } from "../../../../api/client";

vi.mock("../../../../api/client", async () => {
  const real = await vi.importActual<typeof import("../../../../api/client")>("../../../../api/client");
  return {
    ApiError: real.ApiError,
    getViloes: vi.fn(),
    getRadarDeInsumos: vi.fn(),
    getSugestoesDeTroca: vi.fn(),
    getSimulacaoDeTroca: vi.fn(),
    searchDishProducts: vi.fn(),
  };
});

import { ApiError, getViloes, getRadarDeInsumos, getSugestoesDeTroca } from "../../../../api/client";
import { HideValuesProvider } from "../../../../design-system";
import { SessionContext, type SessionContextValue } from "../../../../context/SessionContext";
import { RadarInsumos } from "../RadarInsumos";
import {
  FILTRO_INICIAL_DOS_VILOES, aplicarFiltroDosViloesNaUrl, contarPorClasse, filtrarInsumos, filtrarPratos, filtroDosViloesDaUrl,
  resumirInsumos, resumirPratos, rotuloDosPontos,
} from "../regrasDosViloes";

const SESSAO = { user: { id: "u1", role: "ADMIN" }, hasPermission: () => true, canAccessSection: () => true } as unknown as SessionContextValue;
const renderizar = (url = "/cardapio/radar-insumos?aba=viloes") => render(
  <MemoryRouter initialEntries={[url]}>
    <SessionContext.Provider value={SESSAO}><HideValuesProvider><RadarInsumos /></HideValuesProvider></SessionContext.Provider>
  </MemoryRouter>,
);

const insumo = (over: Partial<InsumoVilao>): InsumoVilao => ({
  productId: "carne", name: "CARNE", gastoNoMes: 1200, fichas: 2, maiorPeso: { dishId: "d1", name: "Carne acebolada", pct: 0.8 },
  situacao: "SUBIU", variacao: 0.2, efeitoNoMes: 200, classe: "VILAO", ...over,
});
const prato = (over: Partial<PratoVilao>): PratoVilao => ({
  dishId: "d1", name: "Carne acebolada", precoVenda: 50, custoPorPorcao: 20, cmvPct: 40, porcoesNoMes: 100, receitaNoMes: 5000, custoNoMes: 2000,
  margemNoMes: 3000, acimaDaMediaNoMes: 500, cmvAntesPct: 36, deltaCmvPontos: 4, efeitoDaAltaNoMes: 400,
  principalCausa: { productId: "carne", name: "CARNE", porPorcao: 2 }, ...over,
});
const INSUMOS = [
  insumo({}),
  insumo({ productId: "berinjela", name: "BERINJELA", gastoNoMes: 300, situacao: "CAIU", variacao: -0.5, efeitoNoMes: -150, classe: "HEROI", maiorPeso: { dishId: "d2", name: "Legumes", pct: 0.5 } }),
  insumo({ productId: "salmao", name: "SALMÃO", gastoNoMes: 2000, situacao: "ESTAVEL", variacao: 0, efeitoNoMes: 0, classe: "CARO_ESTAVEL" }),
  insumo({ productId: "sal", name: "SAL", gastoNoMes: 10, situacao: null, variacao: null, efeitoNoMes: null, classe: "NEUTRO" }),
];
const PRATOS = [
  prato({}),
  prato({ dishId: "d2", name: "Legumes", cmvPct: 20, acimaDaMediaNoMes: -300, deltaCmvPontos: -1, margemNoMes: 4000, principalCausa: null, efeitoDaAltaNoMes: 0 }),
];
const DADOS: DadosDosViloes = {
  hoje: "2026-12-02",
  periodoDoVolume: { de: "2026-11-02", ate: "2026-12-01", dias: 30 },
  periodoDoRadar: { recente: { de: "2026-11-03", ate: "2026-12-02" }, base: { de: "2026-08-04", ate: "2026-11-02" } },
  insumos: INSUMOS, pratos: PRATOS, cmvMedioPct: 30,
  cobertura: { fichasDoSalao: 5, analisadas: 2, semVenda: 2, semPreco: 0, custoIncompleto: 1, insumosSemHistorico: 1, gastoTotalNoMes: 3510 },
};

describe("regras dos vilões", () => {
  test("filtra por classe e nome sem acento e ordena pelo efeito, com sem histórico por último", () => {
    expect(filtrarInsumos(INSUMOS, { ...FILTRO_INICIAL_DOS_VILOES, classe: "HEROI" }).map((i) => i.name)).toEqual(["BERINJELA"]);
    expect(filtrarInsumos(INSUMOS, { ...FILTRO_INICIAL_DOS_VILOES, busca: "salmao" }).map((i) => i.name)).toEqual(["SALMÃO"]);
    expect(filtrarInsumos(INSUMOS, FILTRO_INICIAL_DOS_VILOES).map((i) => i.name)).toEqual(["CARNE", "SALMÃO", "BERINJELA", "SAL"]);
    expect(filtrarInsumos(INSUMOS, { ...FILTRO_INICIAL_DOS_VILOES, ordemInsumos: "gasto" })[0]!.name).toBe("SALMÃO");
    expect(filtrarInsumos(INSUMOS, { ...FILTRO_INICIAL_DOS_VILOES, ordemInsumos: "nome" })[0]!.name).toBe("BERINJELA");
  });
  test("ordena os pratos pelas opções", () => {
    expect(filtrarPratos(PRATOS, FILTRO_INICIAL_DOS_VILOES)[0]!.name).toBe("Carne acebolada");
    expect(filtrarPratos(PRATOS, { ...FILTRO_INICIAL_DOS_VILOES, ordemPratos: "margem" })[0]!.name).toBe("Legumes");
    expect(filtrarPratos(PRATOS, { ...FILTRO_INICIAL_DOS_VILOES, busca: "LEGUM" })).toHaveLength(1);
  });
  test("resume classes e custo das altas", () => {
    expect(contarPorClasse(INSUMOS)).toMatchObject({ TODOS: 4, VILAO: 1, HEROI: 1, CARO_ESTAVEL: 1, NEUTRO: 1 });
    expect(resumirInsumos(INSUMOS)).toMatchObject({ custoDosViloes: 200, ganhoDosHerois: 150, custoDeTodasAsAltas: 200, gastoDosCarosEstaveis: 2000 });
    expect(resumirPratos(PRATOS)).toMatchObject({ acimaDaMedia: 1, custoAcimaDaMedia: 500, comCmvEmAlta: 1, efeitoDasAltas: 400 });
  });
  test("pontos do CMV: inteiros, com sinal, e estável quando arredonda a zero", () => {
    expect(rotuloDosPontos(4.2)).toBe("+4 pts");
    expect(rotuloDosPontos(-1)).toBe("−1 pt");
    expect(rotuloDosPontos(0.3)).toBe("estável");
    expect(rotuloDosPontos(null)).toBeNull();
  });
  test("o filtro vai e volta pelo endereço, sem gravar o padrão", () => {
    const filtro = { canal: "delivery" as const, visao: "pratos" as const, classe: "VILAO" as const, busca: "carne", ordemInsumos: "gasto" as const, ordemPratos: "cmv" as const };
    const params = aplicarFiltroDosViloesNaUrl(new URLSearchParams("aba=viloes"), filtro);
    expect(filtroDosViloesDaUrl(params)).toEqual(filtro);
    expect(aplicarFiltroDosViloesNaUrl(params, FILTRO_INICIAL_DOS_VILOES).toString()).toBe("aba=viloes");
    expect(filtroDosViloesDaUrl(new URLSearchParams("visao=x&classe=y&ordemInsumos=z"))).toEqual(FILTRO_INICIAL_DOS_VILOES);
  });
});

describe("aba Vilões", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getViloes).mockResolvedValue(DADOS);
    vi.mocked(getRadarDeInsumos).mockResolvedValue({ hoje: "2026-12-02", periodo: DADOS.periodoDoRadar, linhas: [] });
    vi.mocked(getSugestoesDeTroca).mockResolvedValue({ original: { id: "carne", name: "CARNE" }, fonteDoCusto: "CUSTO_MEDIO", sugestoes: [] } as never);
  });

  test("mostra veredito, cartões, tabela de insumos e a cobertura", async () => {
    renderizar();
    expect(await screen.findByText(/Estimativa: a alta de preços custou cerca de/)).toBeInTheDocument();
    expect(screen.getByText("CARNE")).toBeInTheDocument();
    for (const titulo of ["Vilões", "Heróis", "Caros e estáveis"]) expect(screen.getByRole("button", { name: new RegExp(`^${titulo}`) })).toBeInTheDocument();
    expect(screen.getByText(/Analisadas 2 de 5 fichas do salão/)).toBeInTheDocument();
    expect(screen.getByText(/2 sem venda ligada ao PDV/)).toBeInTheDocument();
    expect(screen.getByText(/1 insumo ainda não tem histórico de preço/)).toBeInTheDocument();
    expect(screen.getByText(/CMV médio do salão no período/)).toBeInTheDocument();
  });

  test("clicar no cartão filtra pela classe e clicar de novo volta a todos", async () => {
    renderizar();
    await screen.findByText("CARNE");
    const herois = screen.getByRole("button", { name: /Heróis/ });
    fireEvent.click(herois);
    expect(herois).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText("CARNE")).not.toBeInTheDocument();
    expect(screen.getByText("BERINJELA")).toBeInTheDocument();
    fireEvent.click(herois);
    expect(screen.getByText("CARNE")).toBeInTheDocument();
  });

  test("a visão Pratos mostra CMV, causa principal e permite simular a troca", async () => {
    renderizar();
    await screen.findByText("CARNE");
    fireEvent.click(screen.getByRole("button", { name: /Pratos \(2\)/ }));
    const tabela = screen.getByRole("table", { name: /Pratos do salão/ });
    expect(within(tabela).getByText("Carne acebolada")).toBeInTheDocument();
    expect(within(tabela).getByText("+4 pts")).toBeInTheDocument();
    fireEvent.click(within(tabela).getByRole("button", { name: "Simular troca de CARNE" }));
    await waitFor(() => expect(getSugestoesDeTroca).toHaveBeenCalledWith("carne"));
  });

  test("sem pratos analisáveis explica o motivo", async () => {
    vi.mocked(getViloes).mockResolvedValue({ ...DADOS, insumos: [], pratos: [], cobertura: { ...DADOS.cobertura, analisadas: 0 } });
    renderizar();
    expect(await screen.findByText("Ainda não há pratos para analisar")).toBeInTheDocument();
    expect(screen.getByText(/Analisadas 0 de 5 fichas do salão/)).toBeInTheDocument();
  });

  test("erro oferece tentar de novo; 403 mostra o bloqueio de permissão", async () => {
    vi.mocked(getViloes).mockRejectedValueOnce(new Error("falhou"));
    renderizar();
    expect(await screen.findByText("Não foi possível carregar os vilões.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Tentar de novo/ }));
    expect(await screen.findByText("CARNE")).toBeInTheDocument();

    vi.mocked(getViloes).mockRejectedValueOnce(new ApiError("sem permissão", 403));
    renderizar();
    await waitFor(() => expect(screen.getAllByText("Esta tela mostra preços de compra.").length).toBeGreaterThan(0));
  });
});

describe("Vilões do delivery", () => {
  const RESUMO = {
    pedidosNoPeriodo: 300, pedidosComItens: 300, unidadesVendidas: 500, unidadesSemPrato: 7, unidadesSemFicha: 2, unidadesComPrecoDoCardapio: 0,
    itensSemPrato: [{ name: "Suco", quantity: 7 }], razaoLiquida: 0.62,
  };
  const DELIVERY: DadosDosViloes = { ...DADOS, canal: "delivery", delivery: RESUMO };
  const URL_DELIVERY = "/cardapio/radar-insumos?aba=viloes&vcanal=delivery";

  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getViloes).mockImplementation(async (canal) => (canal === "delivery" ? DELIVERY : DADOS));
    vi.mocked(getRadarDeInsumos).mockResolvedValue({ hoje: "2026-12-02", periodo: DADOS.periodoDoRadar, linhas: [] });
  });

  test("o seletor troca de canal e busca os dados do delivery", async () => {
    renderizar();
    expect(await screen.findByText(/CMV médio do salão no período/)).toBeInTheDocument();
    expect(getViloes).toHaveBeenLastCalledWith("salao");
    fireEvent.click(screen.getByRole("button", { name: "Delivery (99)" }));
    expect(await screen.findByText(/CMV médio do delivery no período/)).toBeInTheDocument();
    expect(getViloes).toHaveBeenLastCalledWith("delivery");
    expect(screen.getByRole("button", { name: "Delivery (99)" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/em média, 62% chega/)).toBeInTheDocument();
    expect(screen.getByText(/iFood e Keeta não informam os itens/)).toBeInTheDocument();
  });

  test("mostra o que ficou sem prato ou sem ficha e a cobertura com os textos do delivery", async () => {
    renderizar(URL_DELIVERY);
    expect(await screen.findByText(/Analisadas 2 de 5 fichas do delivery/)).toBeInTheDocument();
    expect(screen.getByText(/2 sem venda na 99/)).toBeInTheDocument();
    expect(screen.getByText(/7 unidades vendidas sem prato ligado no ERP \(mais vendidos: Suco × 7\)/)).toBeInTheDocument();
    expect(screen.getByText(/2 unidades vendidas de pratos sem ficha no cardápio do delivery/)).toBeInTheDocument();
    expect(screen.queryByText(/já têm os itens importados/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Pratos \(2\)/ }));
    const tabela = screen.getByRole("table", { name: /Pratos do delivery/ });
    expect(within(tabela).getAllByText(/Recebe/).length).toBeGreaterThan(0);
  });

  test("com a importação pela metade avisa que o número está menor que o real", async () => {
    vi.mocked(getViloes).mockResolvedValue({ ...DELIVERY, delivery: { ...RESUMO, pedidosComItens: 120 } });
    renderizar(URL_DELIVERY);
    expect(await screen.findByRole("note")).toHaveTextContent("Só 120 de 300 pedidos da 99");
  });

  test("antes da primeira importação explica que os itens ainda vão chegar", async () => {
    vi.mocked(getViloes).mockResolvedValue({ ...DELIVERY, insumos: [], pratos: [], delivery: { ...RESUMO, pedidosComItens: 0, unidadesSemPrato: 0, unidadesSemFicha: 0, unidadesComPrecoDoCardapio: 0, itensSemPrato: [] } });
    renderizar(URL_DELIVERY);
    expect(await screen.findByText("Os itens dos pedidos ainda não foram importados")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Salão" })).toBeInTheDocument();
  });
});
