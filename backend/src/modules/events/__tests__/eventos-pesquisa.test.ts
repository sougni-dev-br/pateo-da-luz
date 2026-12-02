import { describe, expect, test, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { LIMITE_DA_PESQUISA, pesquisarEventos } from "../eventos.service.js";

// Pesquisa da operação. Nomes e valores fictícios: o repositório é público.
const dia = (d: string) => ({ date: new Date(`${d}T00:00:00Z`), startTime: null, endTime: null });
const edicao = (id: string, seriesId: string, name: string, datas: string[], serie: Record<string, unknown> = {}) => ({
  id, seriesId, title: `${name} ${datas[0].slice(0, 4)}`, startDate: new Date(`${datas[0]}T00:00:00Z`),
  endDate: new Date(`${datas[datas.length - 1]}T00:00:00Z`), announcedAudience: null, notes: null,
  series: { id: seriesId, name, origin: "CENTRO_CONVENCOES", organizer: null, aliasKeys: [], ...serie },
  days: datas.map(dia),
});
const pdv = (d: string, almocos: number, valor: number, jantares: number, valorJantar: number) => ({
  date: new Date(`${d}T12:00:00Z`), peopleFirstShift: almocos, salesFirstShift: valor * 1.1, shift1Service: valor * 0.1,
  peopleSecondShift: jantares, salesSecondShift: valorJantar * 1.1, shift2Service: valorJantar * 0.1,
});

function bancoCom(edicoes: unknown[], vendas: unknown[] = []) {
  const eventEdition = { findMany: vi.fn().mockResolvedValue(edicoes) };
  const db = {
    eventEdition,
    revenueEntry: { findMany: vi.fn().mockResolvedValue(vendas) },
    operationDay: { findMany: vi.fn().mockResolvedValue([]) },
    agileSaleItem: { findMany: vi.fn().mockResolvedValue([]) },
  };
  return { db: db as unknown as PrismaClient, eventEdition };
}

const feira = edicao("e1", "s1", "Feira de Exemplo", ["2025-10-01", "2025-10-02", "2025-10-03"], { organizer: "Associação Modelo", aliasKeys: ["MOSTRA ANTIGA"] });
const jornada = edicao("e2", "s2", "Jornada Fictícia", ["2025-10-02", "2025-10-03"]);

describe("pesquisa de eventos", () => {
  test("soma almoço e jantar dos dias e diz quem dividiu as datas", async () => {
    const { db } = bancoCom([feira, jornada], [pdv("2025-10-01", 100, 8000, 10, 500), pdv("2025-10-02", 140, 12000, 20, 900)]);
    const { total, resultados } = await pesquisarEventos(db, { termo: "feira" });
    expect(total).toBe(1);
    const r = resultados[0];
    expect(r.totalDias).toBe(3);
    expect(r.diasComMovimento).toBe(2);
    expect(r.almoco).toEqual({ pessoas: 240, mediaPorDia: 120, valor: 20000, ticket: 83.33, parcial: false });
    expect(r.coligados).toEqual([]);
    expect(r.jantar).toEqual({ pessoas: 30, mediaPorDia: 15, valor: 1400, ticket: 46.67, parcial: false });
    expect(r.juntos).toEqual([{ seriesId: "s2", editionId: "e2", seriesName: "Jornada Fictícia", diasJuntos: 2, totalDias: 2 }]);
  });

  test.each(["ficticia", "JORNADA 2025"])("acha sem acento e sem ligar para maiúsculas: %s", async (termo) => {
    const { db } = bancoCom([feira, jornada]);
    expect((await pesquisarEventos(db, { termo })).resultados.map((r) => r.editionId)).toEqual(["e2"]);
  });

  test.each(["associacao", "mostra antiga"])("acha pelo organizador ou pelo nome antigo: %s", async (termo) => {
    const { db } = bancoCom([feira, jornada]);
    expect((await pesquisarEventos(db, { termo })).resultados.map((r) => r.editionId)).toEqual(["e1"]);
  });

  test("evento sem faturamento não vira zero", async () => {
    const { db } = bancoCom([feira]);
    const r = (await pesquisarEventos(db, { termo: "feira" })).resultados[0];
    expect(r.almoco).toEqual({ pessoas: null, mediaPorDia: null, valor: null, ticket: null, parcial: false });
    expect(r.diasComMovimento).toBe(0);
  });

  test("duas edições do mesmo evento nos dias: conta cada data uma vez e não inventa a duração", async () => {
    const outras = [edicao("e3", "s2", "Jornada Fictícia", ["2025-10-01"]), edicao("e4", "s2", "Jornada Fictícia", ["2025-10-02"]), edicao("e5", "s2", "Jornada Fictícia", ["2025-10-02", "2025-10-03"])];
    const { db } = bancoCom([feira, ...outras]);
    const r = (await pesquisarEventos(db, { termo: "feira" })).resultados[0];
    expect(r.juntos).toMatchObject([{ seriesId: "s2", diasJuntos: 3, totalDias: null }]);
    expect(r.days[1].outrosEventos).toHaveLength(1);
  });

  test("coligados viram um resultado só, com os dias de todos e o movimento contado uma vez", async () => {
    const a = { ...edicao("c1", "s1", "Feira de Exemplo", ["2025-10-01", "2025-10-02"]), coalitionId: "col" };
    const b = { ...edicao("c2", "s2", "Mostra Parceira de Exemplo", ["2025-10-02", "2025-10-03"]), coalitionId: "col" };
    const { db } = bancoCom([a, b], [pdv("2025-10-01", 10, 800, 1, 50), pdv("2025-10-02", 20, 1600, 2, 100), pdv("2025-10-03", 30, 2400, 3, 150)]);
    const { total, resultados } = await pesquisarEventos(db, { termo: "exemplo" });
    expect(total).toBe(1);
    expect(resultados[0].totalDias).toBe(3);
    expect(resultados[0].endDate).toBe("2025-10-03");
    expect(resultados[0].almoco.pessoas).toBe(60);
    expect(resultados[0].coligados.map((c) => c.editionId)).toEqual(["c2"]);
    expect(resultados[0].juntos).toEqual([]);
  });

  test("número da edição: 104ª se acha por 104, e 21 não acha 2021", async () => {
    const e = { ...edicao("n1", "s9", "Mostra Modelo", ["2021-05-10"]), title: "104ª Mostra Modelo" };
    const { db } = bancoCom([e]);
    for (const termo of ["104", "104ª", "104a mostra"]) {
      expect((await pesquisarEventos(db, { termo })).total, termo).toBe(termo === "104a mostra" ? 0 : 1);
    }
    expect((await pesquisarEventos(db, { termo: "21" })).total).toBe(0);
  });

  test("o ano pega edição que toca o ano, e a coligação vem inteira na virada", async () => {
    const a = { ...edicao("v1", "s1", "Feira de Virada", ["2025-12-31"]), coalitionId: "col" };
    const b = { ...edicao("v2", "s2", "Mostra de Virada", ["2025-12-31", "2026-01-01"]), coalitionId: "col" };
    const { db } = bancoCom([b, a, feira]);
    const { resultados } = await pesquisarEventos(db, { termo: "", ano: 2026 });
    expect(resultados.map((r) => r.editionId)).toEqual(["v2"]);
    expect(resultados[0].coligados.map((c) => c.editionId)).toEqual(["v1"]);
  });

  test("na coligação, o mesmo evento dá o nome ao resultado todos os anos", async () => {
    const par = (ano: string, col: string) => [
      { ...edicao(`b${ano}`, "s2", "Mostra Par", [`${ano}-05-02`]), coalitionId: col },
      { ...edicao(`a${ano}`, "s1", "Feira Par", [`${ano}-05-01`, `${ano}-05-02`]), coalitionId: col },
    ];
    const { db } = bancoCom([...par("2025", "c25"), ...par("2024", "c24")]);
    expect((await pesquisarEventos(db, { termo: "par" })).resultados.map((r) => r.seriesId)).toEqual(["s1", "s1"]);
  });

  test("devolve no máximo o limite, mas conta todas", async () => {
    const muitas = Array.from({ length: LIMITE_DA_PESQUISA + 5 }, (_, i) => edicao(`x${i}`, `s${i}`, "Encontro Modelo", ["2025-01-10"]));
    const { db } = bancoCom(muitas);
    const r = await pesquisarEventos(db, { termo: "encontro" });
    expect(r.total).toBe(LIMITE_DA_PESQUISA + 5);
    expect(r.resultados).toHaveLength(LIMITE_DA_PESQUISA);
  });
});
