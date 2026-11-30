import { describe, expect, test } from "vitest";
import { CAMPOS_HISTORICO, ROTULO_CAMPO, alteracoes, type LinhaHistorico } from "../cadastro-historico.js";
import { turnoNoDia } from "../ponto-jornada.js";
import { apurarMesPessoa, type MesPessoaParams } from "../ponto-mes.js";
import { turnoDe8h } from "../turnos-5x2-lote.js";

// Turnos da 5×2 (01/12/2026): 8h de trabalho por dia. O turno passa a ter histórico com vigência, e o
// Ponto apura cada dia com o turno que valia naquela data (novembro em 7h20, dezembro em 8h).
const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const linha = (campo: string, de: string, para: string, vigente: string): LinhaHistorico =>
  ({ campo, valorAnterior: de, valorNovo: para, vigenteDesde: d(vigente), createdAt: new Date("2026-11-30T15:00:00Z") });

describe("turno no histórico do cadastro", () => {
  test("entrada e saída do turno são campos rastreados", () => {
    expect(CAMPOS_HISTORICO).toEqual(expect.arrayContaining(["shiftStart", "shiftEnd"]));
    expect(ROTULO_CAMPO.shiftStart).toBe("Turno — entrada");
    expect(ROTULO_CAMPO.shiftEnd).toBe("Turno — saída");
    expect(alteracoes({ shiftStart: "08:00", shiftEnd: "16:20" }, { shiftStart: "08:00", shiftEnd: "17:00" }))
      .toEqual([{ campo: "shiftEnd", valorAnterior: "16:20", valorNovo: "17:00" }]);
  });
});

describe("turno vigente no dia", () => {
  const pessoa = { shiftStart: "08:00", shiftEnd: "17:00", jornadaInicio: null, jornadaFim: null, intervaloInicio: null, intervaloFim: null };
  const historico = [linha("shiftEnd", "16:20", "17:00", "2026-12-01")];
  test("antes da vigência vale o turno antigo; a partir dela, o novo", () => {
    expect(turnoNoDia(pessoa, historico, "2026-11-30")).toMatchObject({ shiftStart: "08:00", shiftEnd: "16:20" });
    expect(turnoNoDia(pessoa, historico, "2026-12-01")).toMatchObject({ shiftStart: "08:00", shiftEnd: "17:00" });
  });
  test("sem histórico, o turno do cadastro", () => {
    expect(turnoNoDia(pessoa, [], "2026-11-30")).toMatchObject({ shiftStart: "08:00", shiftEnd: "17:00" });
  });
});

describe("Ponto com o turno de cada dia", () => {
  const j720 = { jornadaInicio: "08:00", jornadaFim: "16:20", intervaloInicio: null, intervaloFim: null };
  const j800 = { jornadaInicio: "08:00", jornadaFim: "17:00", intervaloInicio: null, intervaloFim: null };
  const base = (extra: Partial<MesPessoaParams>): MesPessoaParams => ({
    year: 2026, month: 12, jornada: j800, batidasPorDia: new Map(), escalaPorDia: new Map(), feriados: new Set(),
    admissao: null, desligamento: null, saldoInicialMin: 0, naEscala: false, ...extra,
  });
  test("o mesmo dia de 8h trabalhadas dá 40 min de extra no turno de 7h20 e zero no de 8h", () => {
    const oitoHoras = ["08:00", "12:00", "13:00", "17:00"];
    const r = apurarMesPessoa(base({
      batidasPorDia: new Map([["2026-12-01", oitoHoras], ["2026-12-02", oitoHoras]]),
      escalaPorDia: new Map([["2026-12-01", "TURNO"], ["2026-12-02", "TURNO"]]),
      jornadaDoDia: (data) => (data < "2026-12-02" ? j720 : j800),
    }));
    expect(r.periodo.dias.find((x) => x.data === "2026-12-01")?.extraMin).toBe(40);
    expect(r.periodo.dias.find((x) => x.data === "2026-12-02")?.extraMin).toBe(0);
  });
  test("7h20 trabalhadas no turno de 8h: 40 min de atraso", () => {
    const r = apurarMesPessoa(base({
      batidasPorDia: new Map([["2026-12-02", ["08:00", "12:00", "13:00", "16:20"]]]),
      escalaPorDia: new Map([["2026-12-02", "TURNO"]]),
      jornadaDoDia: () => j800,
    }));
    expect(r.periodo.dias.find((x) => x.data === "2026-12-02")?.atrasoMin).toBe(40);
  });
});

describe("turno novo de 8h (+40 min)", () => {
  test("turno que termina à tarde sai 40 min depois", () => {
    expect(turnoDe8h("08:00", "16:20")).toEqual({ shiftStart: "08:00", shiftEnd: "17:00" });
    expect(turnoDe8h("07:00", "15:20")).toEqual({ shiftStart: "07:00", shiftEnd: "16:00" });
    expect(turnoDe8h("09:00", "17:20")).toEqual({ shiftStart: "09:00", shiftEnd: "18:00" });
    expect(turnoDe8h("12:00", "20:20")).toEqual({ shiftStart: "12:00", shiftEnd: "21:00" });
  });
  test("quem, saindo 40 min depois, passaria das 22h entra 40 min antes (não cria trabalho noturno)", () => {
    expect(turnoDe8h("14:00", "22:20")).toEqual({ shiftStart: "13:20", shiftEnd: "22:20" });
    expect(turnoDe8h("13:20", "21:40")).toEqual({ shiftStart: "12:40", shiftEnd: "21:40" });
    expect(turnoDe8h("13:00", "21:20")).toEqual({ shiftStart: "13:00", shiftEnd: "22:00" });
  });
  test("só mexe em quem tem 7h20; quem já tem 8h, 6h ou turno ilegível fica como está", () => {
    expect(turnoDe8h("08:00", "17:00")).toBeNull();
    expect(turnoDe8h("16:00", "22:00")).toBeNull();
    expect(turnoDe8h(null, "16:20")).toBeNull();
    expect(turnoDe8h("8h", "16:20")).toBeNull();
  });
});

describe("dias sem turno no meio do mês", () => {
  test("o mês não vira 'sem jornada' se algum dia tem turno; os avisos ficam no dia certo", () => {
    const j800 = { jornadaInicio: "08:00", jornadaFim: "17:00", intervaloInicio: null, intervaloFim: null };
    const semTurno = { jornadaInicio: null, jornadaFim: null, intervaloInicio: null, intervaloFim: null };
    const r = apurarMesPessoa({
      year: 2026, month: 12, jornada: semTurno, batidasPorDia: new Map([["2026-12-10", ["08:00", "12:00", "13:00", "17:00"]]]),
      escalaPorDia: new Map([["2026-12-10", "FOLGA"]]), feriados: new Set(), admissao: null, desligamento: null, saldoInicialMin: 0,
      naEscala: false, ate: "2026-12-10",
      jornadaDoDia: (data) => (data >= "2026-12-05" ? j800 : semTurno),
    });
    expect(r.semJornada).toBe(false);
    const aviso = r.avisosDia.find((a) => a.avisos.some((x) => x.includes("Trabalhou em dia de")));
    expect(aviso?.data).toBe("2026-12-10");
  });
});
