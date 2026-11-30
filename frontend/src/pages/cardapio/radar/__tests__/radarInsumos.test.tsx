import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { LinhaDoRadar } from "../../../../api/client";

vi.mock("../../../../api/client", () => ({
  getRadarDeInsumos: vi.fn(),
  getSugestoesDeTroca: vi.fn(),
  getSimulacaoDeTroca: vi.fn(),
  searchDishProducts: vi.fn(),
}));

import { getRadarDeInsumos, getSimulacaoDeTroca, getSugestoesDeTroca } from "../../../../api/client";
import { HideValuesProvider } from "../../../../design-system";
import { SessionContext, type SessionContextValue } from "../../../../context/SessionContext";
import { RadarInsumos } from "../RadarInsumos";

const SESSAO = { user: { id: "u1", role: "ADMIN" } } as unknown as SessionContextValue;
const renderizar = () => render(
  <SessionContext.Provider value={SESSAO}><HideValuesProvider><RadarInsumos /></HideValuesProvider></SessionContext.Provider>
);
import { categoriasDoRadar, filtrarRadar, lerFator, resumirRadar, FILTRO_INICIAL } from "../regrasDoRadar";

const linha = (over: Partial<LinhaDoRadar>): LinhaDoRadar => ({
  productId: "p1", name: "ALCATRA", category: "CARNES E AVES", unit: "KG", precoRecente: 60, precoBase: 50, variacao: 0.2,
  situacao: "SUBIU", gastoRecente: 1200, impacto: 200, comprasBase: 3, comprasRecentes: 2, ultimaCompra: "2026-11-20", ...over,
});
const LINHAS = [
  linha({}),
  linha({ productId: "p2", name: "BERINJELA", category: "FLV", precoBase: 5.85, precoRecente: 1.43, variacao: -0.76, situacao: "CAIU", impacto: -2168 }),
];

describe("regras do radar", () => {
  test("filtra por situação, categoria e nome sem acento", () => {
    expect(filtrarRadar(LINHAS, { ...FILTRO_INICIAL, situacao: "CAIU" }).map((l) => l.name)).toEqual(["BERINJELA"]);
    expect(filtrarRadar(LINHAS, { ...FILTRO_INICIAL, categoria: "CARNES E AVES" })).toHaveLength(1);
    expect(filtrarRadar([linha({ name: "SALMÃO" })], { ...FILTRO_INICIAL, busca: "salmao" })).toHaveLength(1);
  });
  test("resume quanto a alta custou e quanto a queda poupou", () => {
    expect(resumirRadar(LINHAS)).toEqual({ subiram: 1, cairam: 1, custoDaAlta: 200, ganhoDaQueda: 2168 });
  });
  test("categorias sem repetir e em ordem", () => {
    expect(categoriasDoRadar([...LINHAS, linha({ productId: "p3" })])).toEqual(["CARNES E AVES", "FLV"]);
  });
  test("lê o fator com vírgula e recusa fora da faixa", () => {
    expect(lerFator("1,2")).toBe(1.2);
    expect(lerFator("0,1")).toBeNull();
    expect(lerFator("abc")).toBeNull();
  });
});

describe("tela do radar", () => {
  beforeEach(() => {
    vi.mocked(getRadarDeInsumos).mockResolvedValue({ hoje: "2026-11-26", linhas: LINHAS });
    vi.mocked(getSugestoesDeTroca).mockResolvedValue({
      original: { id: "p1", name: "ALCATRA", unit: "KG", averageCost: 56 },
      sugestoes: [{ produto: { id: "p9", name: "ACEM", unit: "KG", averageCost: 30 }, nota: "Cozido ou desfiado.", economia: 0.46 }],
    });
    vi.mocked(getSimulacaoDeTroca).mockResolvedValue({
      de: { id: "p1", name: "ALCATRA" }, para: { id: "p9", name: "ACEM" }, fator: 1,
      fichas: [{ dishId: "d1", name: "Alcatra acebolada", menu: "CARDAPIO", custoAntes: 12.2, custoDepois: 7, diferenca: -5.2 }],
      ignoradas: [{ dishId: "d2", name: "Strogonoff", motivo: "Usa outra ficha como ingrediente; confira à mão." }],
    });
  });

  test("lista os insumos e mostra o resumo do mês", async () => {
    renderizar();
    expect(await screen.findByText("BERINJELA")).toBeInTheDocument();
    expect(screen.getByText(/insumos subiram/)).toBeInTheDocument();
    expect(screen.getByText("Caiu -76%")).toBeInTheDocument();
  });

  test("'Simular troca' leva ao simulador com sugestões e simula pela sugestão", async () => {
    renderizar();
    const botoes = await screen.findAllByRole("button", { name: "Simular troca" });
    fireEvent.click(botoes[0]!);
    expect(await screen.findByText("ACEM")).toBeInTheDocument();
    expect(screen.getByText(/46% mais barato/)).toBeInTheDocument();
    // O botão principal "Simular" fica desligado até escolher o substituto; o da sugestão é o último.
    fireEvent.click(screen.getAllByRole("button", { name: "Simular" }).slice(-1)[0]!);
    await waitFor(() => expect(getSimulacaoDeTroca).toHaveBeenCalledWith("p1", "p9", 1));
    expect(await screen.findByText("Alcatra acebolada")).toBeInTheDocument();
    expect(screen.getByText("1 ficha(s) fora da conta")).toBeInTheDocument();
  });

  test("mostra o erro do servidor (sem permissão de custos)", async () => {
    vi.mocked(getRadarDeInsumos).mockRejectedValue(new Error("Usuário sem permissão para ver custos do estoque."));
    renderizar();
    expect(await screen.findByText(/sem permissão para ver custos/)).toBeInTheDocument();
  });
});
