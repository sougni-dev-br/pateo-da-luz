import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { EventSearchResult } from "../../../../api/client";

// Pesquisa do Painel de eventos. Eventos e valores fictícios (repositório público).
vi.mock("../../../../api/client", () => ({ searchEvents: vi.fn(), setEventCoalition: vi.fn(async () => ({ ok: true })) }));

import { searchEvents, setEventCoalition } from "../../../../api/client";
import { nomeDaEdicao, opcoesDeAno } from "../formato";
import { PesquisaEventos } from "../PesquisaEventos";

const feira: EventSearchResult = {
  editionId: "e1", seriesId: "s1", seriesName: "Feira de Exemplo", origin: "CENTRO_CONVENCOES", title: "3ª Feira de Exemplo",
  startDate: "2025-10-01", endDate: "2025-10-03", totalDias: 3, announcedAudience: 1500, notes: null, coligados: [], diasComMovimento: 2,
  almoco: { pessoas: 240, mediaPorDia: 120, valor: 20000, ticket: 83.33, parcial: false },
  jantar: { pessoas: 30, mediaPorDia: 15, valor: 1400, ticket: 46.67, parcial: false },
  juntos: [{ seriesId: "s2", editionId: "e2", seriesName: "Jornada Fictícia", diasJuntos: 2, totalDias: 2 }],
  days: [{ date: "2025-10-01", dia: 1, totalDias: 3, startTime: null, endTime: null, realizado: { fonte: "PDV", almocos: 100, valorAlmoco: 8000, jantares: 10, valorJantar: 500 }, outrosEventos: [], notes: "Faltou sobremesa", serviceMode: null, buffetPrice: null, buffetCobrado: null, modalidadePdv: null }],
};

beforeEach(() => vi.clearAllMocks());

describe("pesquisa de eventos", () => {
  test("sem 2 letras nem ano, não chama o servidor", () => {
    render(<PesquisaEventos podeEditar termo="f" ano="" onAbrir={vi.fn()} />);
    expect(screen.getByText("Pesquise um evento")).toBeInTheDocument();
    expect(searchEvents).not.toHaveBeenCalled();
  });

  test("responde quando foi, quantos dias, almoço, jantar e quem estava junto", async () => {
    vi.mocked(searchEvents).mockResolvedValue({ total: 1, resultados: [feira] });
    const onAbrir = vi.fn();
    render(<PesquisaEventos podeEditar termo="feira" ano="2025" onAbrir={onAbrir} />);
    const cartao = await screen.findByRole("article");
    expect(searchEvents).toHaveBeenCalledWith("feira", 2025);
    expect(cartao).toHaveTextContent("qua 01/10/2025 a sex 03/10/2025");
    expect(cartao).toHaveTextContent("3 dias");
    expect(within(cartao).getByRole("region", { name: "Almoço" })).toHaveTextContent(/240 pessoas · 120 por dia.*20\.000.*83,33/);
    expect(within(cartao).getByRole("region", { name: "Jantar" })).toHaveTextContent(/30 pessoas · 15 por dia.*1\.400.*46,67/);
    expect(cartao).toHaveTextContent("Só 2 de 3 dias têm faturamento registrado.");
    expect(cartao).toHaveTextContent("2 dias em comum");
    // Resultado único já abre o dia a dia.
    expect(within(cartao).getByText("Faltou sobremesa")).toBeInTheDocument();
    fireEvent.click(within(cartao).getByRole("button", { name: "Jornada Fictícia" }));
    expect(onAbrir).toHaveBeenCalledWith("s2");
  });

  test("com vários resultados o dia a dia começa fechado", async () => {
    vi.mocked(searchEvents).mockResolvedValue({ total: 2, resultados: [feira, { ...feira, editionId: "e9", seriesId: "s9" }] });
    render(<PesquisaEventos podeEditar termo="feira" ano="" onAbrir={vi.fn()} />);
    const botoes = await screen.findAllByRole("button", { name: "Ver dia a dia" });
    expect(screen.queryByText("Faltou sobremesa")).toBeNull();
    fireEvent.click(botoes[0]);
    expect(screen.getByText("Faltou sobremesa")).toBeInTheDocument();
  });

  test("edições do mesmo evento viram um comparativo, com a variação e o detalhe da escolhida", async () => {
    const anterior = { ...feira, editionId: "e0", title: "2ª Feira de Exemplo", startDate: "2024-10-02", endDate: "2024-10-04", almoco: { ...feira.almoco, mediaPorDia: 100 } };
    vi.mocked(searchEvents).mockResolvedValue({ total: 2, resultados: [feira, anterior] });
    render(<PesquisaEventos podeEditar termo="feira" ano="" onAbrir={vi.fn()} />);
    const grupo = await screen.findByRole("region", { name: "Edições de Feira de Exemplo" });
    expect(grupo).toHaveTextContent("+20%");
    expect(within(grupo).getByRole("article")).toHaveAccessibleName(/3ª Feira de Exemplo/);
    fireEvent.click(within(grupo).getByRole("button", { name: "2ª edição" }));
    expect(within(grupo).getByRole("article")).toHaveAccessibleName(/2ª Feira de Exemplo/);
  });

  test("marcar como coligação grava os escolhidos e pesquisa de novo", async () => {
    vi.mocked(searchEvents).mockResolvedValue({ total: 1, resultados: [feira] });
    render(<PesquisaEventos podeEditar termo="feira" ano="" onAbrir={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Marcar como coligação" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Jornada Fictícia" }));
    fireEvent.click(screen.getByRole("button", { name: "Salvar coligação" }));
    await waitFor(() => expect(setEventCoalition).toHaveBeenCalledWith("e1", ["e2"]));
    await waitFor(() => expect(searchEvents).toHaveBeenCalledTimes(2));
  });

  test("nome da edição sai do número no título; sem número, vale o ano", () => {
    expect(nomeDaEdicao("107ª Bijuterias de Exemplo", "2025-11-03")).toBe("107ª edição");
    expect(nomeDaEdicao("Fórum de Exemplo 22 ª edição", "2025-01-01")).toBe("22ª edição");
    expect(nomeDaEdicao("Feira de Exemplo 2024", "2024-02-26")).toBe("Edição de 2024");
  });

  test("erro do servidor aparece na tela", async () => {
    vi.mocked(searchEvents).mockRejectedValue(new Error("Sem conexão."));
    render(<PesquisaEventos podeEditar termo="feira" ano="" onAbrir={vi.fn()} />);
    expect(await screen.findByText("Sem conexão.")).toBeInTheDocument();
  });

  test("anos do histórico até o ano que vem", () => {
    expect(opcoesDeAno("2026-10-06")).toEqual(["2027", "2026", "2025", "2024"]);
  });
});
