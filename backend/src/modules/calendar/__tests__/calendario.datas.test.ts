import { afterEach, describe, expect, test, vi } from "vitest";

import {
  datasDoPeriodo, diaDe, dataDoDia, hojeEmSaoPaulo, ocorrencias, somarDias, type Anotacao, type RegraDeData,
} from "../calendario.datas.js";

const anotacao = (campos: Partial<Anotacao>): Anotacao => ({
  startDate: "2026-12-07", endDate: "2026-12-07", recurrence: "NENHUMA", weekdays: [], recurrenceUntil: null, ...campos,
});
const inicios = (a: Anotacao, de: string, ate: string) => ocorrencias(a, de, ate).map((o) => o.inicio);

const regra = (campos: Partial<RegraDeData>): RegraDeData => ({
  id: "r1", name: "Data de exemplo", scope: "COMEMORATIVA", rule: "FIXA", month: null, day: null, weekday: null, nth: null,
  offsetDays: 0, date: null, isHoliday: false, highDemand: false, ...campos,
});

afterEach(() => vi.useRealTimers());

describe("fuso: o dia é o do restaurante", () => {
  test.each([
    ["2026-12-31T23:59:59-03:00", "2026-12-31"],
    ["2026-12-31T21:00:00-03:00", "2026-12-31"],
    ["2026-12-31T23:30:00-03:00", "2026-12-31"],
    ["2027-01-01T00:00:00-03:00", "2027-01-01"],
    ["2027-01-01T02:30:00Z", "2026-12-31"],
  ])("%s é o dia %s", (instante, dia) => {
    expect(hojeEmSaoPaulo(new Date(instante))).toBe(dia);
  });

  test("data de banco (@db.Date) volta com o mesmo dia", () => {
    expect(diaDe(dataDoDia("2026-12-31"))).toBe("2026-12-31");
    expect(dataDoDia("2026-12-31").toISOString()).toBe("2026-12-31T00:00:00.000Z");
  });

  test("soma de dias atravessa mês e ano", () => {
    expect(somarDias("2026-12-31", 1)).toBe("2027-01-01");
    expect(somarDias("2028-02-28", 1)).toBe("2028-02-29");
    expect(somarDias("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("ocorrências de anotações", () => {
  test("sem recorrência: aparece uma vez, se tocar o período", () => {
    const a = anotacao({ startDate: "2026-12-07", endDate: "2026-12-09" });
    expect(ocorrencias(a, "2026-12-09", "2026-12-31")).toEqual([{ inicio: "2026-12-07", fim: "2026-12-09" }]);
    expect(ocorrencias(a, "2026-12-10", "2026-12-31")).toEqual([]);
    expect(ocorrencias(a, "2026-11-01", "2026-12-06")).toEqual([]);
  });

  test("semanal nos dias escolhidos, nunca antes do início", () => {
    // 07/12/2026 é segunda.
    const a = anotacao({ recurrence: "SEMANAL", weekdays: [1, 4] });
    expect(inicios(a, "2026-12-01", "2026-12-20")).toEqual(["2026-12-07", "2026-12-10", "2026-12-14", "2026-12-17"]);
  });

  test("semanal sem dias marcados repete o dia da semana do início", () => {
    expect(inicios(anotacao({ recurrence: "SEMANAL" }), "2026-12-01", "2026-12-21")).toEqual(["2026-12-07", "2026-12-14", "2026-12-21"]);
  });

  test("respeita a data final, inclusive nela", () => {
    const a = anotacao({ recurrence: "SEMANAL", recurrenceUntil: "2026-12-14" });
    expect(inicios(a, "2026-12-01", "2026-12-31")).toEqual(["2026-12-07", "2026-12-14"]);
  });

  test("mensal no dia 31 cai no último dia dos meses curtos", () => {
    const a = anotacao({ startDate: "2027-01-31", endDate: "2027-01-31", recurrence: "MENSAL" });
    expect(inicios(a, "2027-02-01", "2027-04-30")).toEqual(["2027-02-28", "2027-03-31", "2027-04-30"]);
  });

  test("anual em 29/02 cai em 28/02 nos anos comuns", () => {
    const a = anotacao({ startDate: "2028-02-29", endDate: "2028-02-29", recurrence: "ANUAL" });
    expect(inicios(a, "2029-02-01", "2029-03-31")).toEqual(["2029-02-28"]);
    expect(inicios(a, "2032-02-01", "2032-03-31")).toEqual(["2032-02-29"]);
  });

  test("ocorrência de vários dias que começou antes do período ainda aparece", () => {
    const a = anotacao({ startDate: "2026-12-05", endDate: "2026-12-06", recurrence: "SEMANAL" });
    expect(ocorrencias(a, "2026-12-13", "2026-12-13")).toEqual([{ inicio: "2026-12-12", fim: "2026-12-13" }]);
  });

  test("série antiga consultada anos depois", () => {
    const a = anotacao({ startDate: "2020-01-06", endDate: "2020-01-06", recurrence: "SEMANAL" });
    expect(inicios(a, "2026-12-07", "2026-12-07")).toEqual(["2026-12-07"]);
  });
});

describe("feriados e datas comemorativas", () => {
  const nomes = (de: string, ate: string, regras: RegraDeData[] = []) => datasDoPeriodo(regras, de, ate).map((d) => `${d.data} ${d.nome}`);

  test.each([
    ["2026", ["2026-02-16", "2026-02-17"], "2026-04-03", "2026-06-04"],
    ["2027", ["2027-02-08", "2027-02-09"], "2027-03-26", "2027-05-27"],
  ])("feriados móveis de %s", (ano, carnaval, sextaSanta, corpus) => {
    const lista = datasDoPeriodo([], `${ano}-01-01`, `${ano}-12-31`);
    const dos = (nome: string) => lista.filter((d) => d.nome === nome).map((d) => d.data);
    expect(dos("Carnaval")).toEqual(carnaval);
    expect(dos("Sexta-feira Santa")).toEqual([sextaSanta]);
    expect(dos("Corpus Christi")).toEqual([corpus]);
    expect(lista.every((d) => d.feriado && d.origem === "lei")).toBe(true);
  });

  test.each([
    ["Páscoa", regra({ rule: "PASCOA" }), "2026-04-05", "2027-03-28"],
    ["2º domingo de maio", regra({ rule: "DIA_DA_SEMANA_NO_MES", month: 5, weekday: 0, nth: 2 }), "2026-05-10", "2027-05-09"],
    ["2º domingo de agosto", regra({ rule: "DIA_DA_SEMANA_NO_MES", month: 8, weekday: 0, nth: 2 }), "2026-08-09", "2027-08-08"],
    ["Black Friday", regra({ rule: "DIA_DA_SEMANA_NO_MES", month: 11, weekday: 4, nth: 4, offsetDays: 1 }), "2026-11-27", "2027-11-26"],
    ["fixa", regra({ rule: "FIXA", month: 6, day: 12 }), "2026-06-12", "2027-06-12"],
  ])("%s em 2026 e 2027", (_nome, r, em2026, em2027) => {
    const doCadastro = datasDoPeriodo([r], "2026-01-01", "2027-12-31").filter((d) => d.origem === "cadastro");
    expect(doCadastro.map((d) => d.data)).toEqual([em2026, em2027]);
  });

  test("data única só no seu dia", () => {
    const r = regra({ rule: "UNICA", date: "2026-12-18", scope: "INTERNA" });
    expect(nomes("2026-12-01", "2027-12-31", [r]).filter((n) => n.endsWith("exemplo"))).toEqual(["2026-12-18 Data de exemplo"]);
  });

  test("comemorativa com o mesmo nome de um feriado vira uma entrada só", () => {
    const natal = regra({ name: "Natal", rule: "FIXA", month: 12, day: 25, highDemand: true });
    expect(datasDoPeriodo([natal], "2026-12-25", "2026-12-25")).toEqual([
      { data: "2026-12-25", nome: "Natal", escopo: null, feriado: true, altaDemanda: true, origem: "lei", regraId: "r1" },
    ]);
  });

  test("deslocamento que atravessa o ano entra no período certo", () => {
    const r = regra({ rule: "DIA_DA_SEMANA_NO_MES", month: 12, weekday: 4, nth: 4, offsetDays: 10 });
    // 4ª quinta de dezembro de 2026 é 24/12; mais 10 dias = 03/01/2027.
    expect(nomes("2027-01-01", "2027-01-05", [r])).toContain("2027-01-03 Data de exemplo");
  });

  test("em ordem de data", () => {
    const datas = datasDoPeriodo([regra({ rule: "FIXA", month: 12, day: 1 })], "2026-11-01", "2026-12-31").map((d) => d.data);
    expect(datas).toEqual([...datas].sort());
  });
});
