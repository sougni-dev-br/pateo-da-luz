import { describe, expect, test } from "vitest";

import type { CalendarAlert, CalendarView } from "../../../api/client";
import { alertasEmAberto, buscar, diasComConteudo, gravarVista, lerVista, periodoDa, somarDias, tituloDaSemana } from "../visoes";

describe("período de cada visão", () => {
  test("mês: a grade completa", () => {
    expect(periodoDa("mes", "2026-12", "2026-12-04")).toMatchObject({ inicio: "2026-11-29", fim: "2027-01-02" });
  });

  test("semana: de domingo a sábado, mesmo atravessando o ano", () => {
    expect(periodoDa("semana", "2026-12", "2026-12-31").dias).toEqual([
      "2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02",
    ]);
  });

  test("dia: um só; agenda: só os dias do mês", () => {
    expect(periodoDa("dia", "2026-12", "2026-12-04")).toMatchObject({ inicio: "2026-12-04", fim: "2026-12-04" });
    const agenda = periodoDa("agenda", "2027-02", "2027-02-10");
    expect([agenda.inicio, agenda.fim, agenda.dias.length]).toEqual(["2027-02-01", "2027-02-28", 28]);
  });

  test("somar dias vira mês e ano sem trocar de dia", () => {
    expect(somarDias("2026-12-31", 1)).toBe("2027-01-01");
    expect(somarDias("2026-03-01", -1)).toBe("2026-02-28");
  });

  test("título da semana", () => {
    expect(tituloDaSemana(periodoDa("semana", "2026-12", "2026-12-10").dias)).toBe("6 a 12 de dezembro de 2026");
    expect(tituloDaSemana(periodoDa("semana", "2026-12", "2026-12-01").dias)).toBe("29 de nov. a 5 de dez. de 2026");
    expect(tituloDaSemana(periodoDa("semana", "2026-12", "2026-12-31").dias)).toBe("27 de dez. de 2026 a 2 de jan. de 2027");
  });
});

describe("visão lembrada", () => {
  test("guarda por usuário e ignora o que não conhece", () => {
    localStorage.clear();
    expect(lerVista("u1")).toBeNull();
    gravarVista("u1", "semana");
    expect(lerVista("u1")).toBe("semana");
    expect(lerVista("u2")).toBeNull();
    localStorage.setItem("calendario:vista:u1", "ano");
    expect(lerVista("u1")).toBeNull();
  });
});

const item = (id: string, titulo: string, inicio: string, extra = {}) => ({
  id, titulo, inicio, fim: inicio.slice(0, 10), origem: "anotacoes" as const, tipo: "anotacao" as const, diaInteiro: true,
  turno: "DIA_TODO" as const, ambiente: null, pessoas: null, status: null, cor: "#000000", prioridade: "NORMAL" as const,
  linkOrigem: null, sensivel: false, ...extra,
});
const alerta = (data: string, gravidade: CalendarAlert["gravidade"], mensagem: string): CalendarAlert => ({ data, gravidade, mensagem, tipo: "x", itens: [] });
const visao: CalendarView = {
  inicio: "2026-12-01", fim: "2026-12-31", hoje: "2026-12-04", fontes: [], previsao: [{ data: "2026-12-20", almoco: 90, tamanho: "PEQUENO", poucaBase: false }],
  porte: [{ data: "2026-12-12", tamanho: "GRANDE" }],
  itens: [
    item("a", "Manutenção da coifa", "2026-12-10"),
    item("b", "Entrega", "2026-12-02", { ambiente: "a1", ambienteNome: "Salão de Eventos" }),
    item("c", "Feira Exemplo", "2026-12-11", { origem: "eventos" as const }),
  ],
  alertas: [alerta("2026-12-02", "conflito", "já passou"), alerta("2026-12-20", "info", "aviso"), alerta("2026-12-30", "conflito", "grave"), alerta("2026-12-10", "atencao", "meio")],
};

describe("agenda, busca e atenção", () => {
  const dias = periodoDa("agenda", "2026-12", "2026-12-04").dias;

  test("agenda: só dias com algo marcado; previsão sozinha não conta", () => {
    expect(diasComConteudo(visao, dias, []).map((d) => d.data)).toEqual(["2026-12-02", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-20", "2026-12-30"]);
    expect(diasComConteudo({ ...visao, alertas: [] }, dias, ["eventos"]).map((d) => d.data)).toEqual(["2026-12-02", "2026-12-10", "2026-12-12"]);
  });

  test("busca por título ou ambiente, sem ligar para acento e maiúscula, respeitando camadas escondidas", () => {
    expect(buscar(visao, dias, [], "MANUTENCAO").map((d) => [d.data, d.itens.map((i) => i.id)])).toEqual([["2026-12-10", ["a"]]]);
    expect(buscar(visao, dias, [], "salao").map((d) => d.data)).toEqual(["2026-12-02"]);
    expect(buscar(visao, dias, ["eventos"], "feira")).toEqual([]);
  });

  test("atenção: de hoje em diante, o mais grave primeiro", () => {
    expect(alertasEmAberto(visao).map((a) => a.mensagem)).toEqual(["grave", "meio", "aviso"]);
  });
});
