import { describe, expect, it } from "vitest";
import type { RevenueEntry } from "../../api/client";
import {
  calcularTotais,
  diasDaOpcao,
  diasDoAgile,
  diasSemDado,
  filtrarPorDias,
  andarCompetencia,
  intervaloDaCompetencia,
  intervaloDoMesAnterior,
  intervaloDoPreset,
  variacao,
  visaoDoTurno,
  type Filtro
} from "../faturamento-salao/logica";

function dia(date: string, extra: Partial<RevenueEntry> = {}): RevenueEntry {
  return {
    id: date,
    date: `${date}T12:00:00.000Z`,
    sourcePlatform: "AGILE_PDV",
    status: "ACTIVE",
    grossAmount: 1100,
    netAmount: 1000,
    serviceAmount: 100,
    tickets: 10,
    peopleServed: 20,
    salesFirstShift: 600,
    salesSecondShift: 500,
    shift1Service: 55,
    shift2Service: 45,
    ticketsFirstShift: 6,
    ticketsSecondShift: 4,
    peopleFirstShift: 12,
    peopleSecondShift: 8,
    ...extra
  } as RevenueEntry;
}

const filtroBase: Filtro = { competencia: "2026-11", preset: "custom", dateStart: "2026-11-01", dateEnd: "2026-11-05", dias: "todos", turno: "all", comparar: false };

describe("mês do cabeçalho", () => {
  const now = new Date(2026, 11, 1, 15, 0); // 01/12/2026

  it("mês em andamento vai do dia 1 até hoje", () => {
    expect(intervaloDaCompetencia("2026-12", now)).toEqual({ dateStart: "2026-12-01", dateEnd: "2026-12-01" });
  });

  it("mês encerrado cobre o mês inteiro", () => {
    expect(intervaloDaCompetencia("2026-02", now)).toEqual({ dateStart: "2026-02-01", dateEnd: "2026-02-28" });
  });

  it("as setas atravessam a virada de ano", () => {
    expect(andarCompetencia("2026-12", 1)).toBe("2027-01");
    expect(andarCompetencia("2026-01", -1)).toBe("2025-12");
  });
});

describe("intervaloDoPreset", () => {
  const now = new Date(2026, 11, 1, 15, 0); // 01/12/2026

  it("mês do cabeçalho usa a competência escolhida", () => {
    expect(intervaloDoPreset("month", now, { ...filtroBase, competencia: "2026-10" })).toEqual({ dateStart: "2026-10-01", dateEnd: "2026-10-31" });
  });

  it("últimos 7 dias incluem hoje", () => {
    expect(intervaloDoPreset("last7", now, filtroBase)).toEqual({ dateStart: "2026-11-25", dateEnd: "2026-12-01" });
  });

  it("personalizado devolve só as datas atuais, mesmo recebendo o filtro inteiro", () => {
    const filtro: Filtro = { ...filtroBase, preset: "month" };
    expect(intervaloDoPreset("custom", now, filtro)).toEqual({ dateStart: filtroBase.dateStart, dateEnd: filtroBase.dateEnd });
  });
});

describe("intervaloDoMesAnterior", () => {
  it("volta um mês mantendo os dias", () => {
    expect(intervaloDoMesAnterior({ dateStart: "2026-07-01", dateEnd: "2026-07-08" })).toEqual({ dateStart: "2026-06-01", dateEnd: "2026-06-08" });
  });
});

describe("filtros de dia", () => {
  it("fim de semana fica com sex, sáb e dom (pela data civil, sem fuso)", () => {
    // 2026-11-27 é sexta; 30 é segunda.
    const entradas = ["2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30"].map((d) => dia(d));
    expect(filtrarPorDias(entradas, diasDaOpcao("fds")).map((e) => e.id)).toEqual(["2026-11-27", "2026-11-28", "2026-11-29"]);
  });

  it("todos os dias não filtra", () => {
    const entradas = [dia("2026-11-30")];
    expect(filtrarPorDias(entradas, diasDaOpcao("todos"))).toBe(entradas);
  });

  it("só considera lançamentos ativos do Agile, em ordem de data", () => {
    const entradas = [dia("2026-11-02"), dia("2026-11-01"), dia("2026-11-03", { status: "CANCELLED" }), dia("2026-11-04", { sourcePlatform: "MANUAL" })];
    expect(diasDoAgile(entradas).map((e) => e.id)).toEqual(["2026-11-01", "2026-11-02"]);
  });
});

describe("totais e turno", () => {
  it("soma os dias e separa por turno", () => {
    const totais = calcularTotais([dia("2026-11-01"), dia("2026-11-02")]);
    expect(totais.bruto).toBe(2200);
    expect(visaoDoTurno(totais, "PRIMEIRO")).toEqual({ bruto: 1200, servico: 110, liquido: 1090, mesas: 12, pessoas: 24 });
  });

  it("omite pessoas quando algum dia veio sem o dado", () => {
    const totais = calcularTotais([dia("2026-11-01"), dia("2026-11-02", { peopleServed: null, peopleSecondShift: null })]);
    expect(visaoDoTurno(totais, "all").pessoas).toBeNull();
    expect(visaoDoTurno(totais, "SEGUNDO").pessoas).toBeNull();
    expect(visaoDoTurno(totais, "PRIMEIRO").pessoas).toBe(24);
  });
});

describe("variacao", () => {
  it("sem comparação não mostra nada", () => {
    expect(variacao(110, 100, false)).toBeNull();
  });

  it("calcula a variação e a direção", () => {
    expect(variacao(110, 100, true)).toEqual({ text: "+10,0% vs. mês anterior", direction: "up" });
  });

  it("base zero fica neutra", () => {
    expect(variacao(50, 0, true)).toEqual({ text: "sem base no mês anterior", direction: "flat" });
  });
});

describe("diasSemDado", () => {
  const now = new Date(2026, 10, 5, 10, 0); // 05/11/2026: hoje não conta

  it("lista os dias sem lançamento até ontem", () => {
    const entradas = [dia("2026-11-01"), dia("2026-11-03")];
    expect(diasSemDado(entradas, filtroBase, now)).toEqual(["2026-11-02", "2026-11-04"]);
  });

  it("não avisa com filtro de dia ou turno", () => {
    const entradas = [dia("2026-11-01")];
    expect(diasSemDado(entradas, { ...filtroBase, dias: "fds" }, now)).toEqual([]);
    expect(diasSemDado(entradas, { ...filtroBase, turno: "SEGUNDO" }, now)).toEqual([]);
  });
});
