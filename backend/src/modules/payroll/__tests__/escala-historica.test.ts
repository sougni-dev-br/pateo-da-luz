import { describe, expect, test } from "vitest";
import {
  escalaHistoricaCsv, intervaloDeDias, montarEscalaHistorica, situacaoDoTipo, type EntradaEscalaHistorica,
} from "../escala-historica.js";

const base = (over: Partial<EntradaEscalaHistorica> = {}): EntradaEscalaHistorica => ({
  from: "2026-08-01", to: "2026-08-07", admissao: "2025-01-01", desligamento: null, marcas: [], ponto: [], ferias: [], ...over,
});
const dia = (r: ReturnType<typeof montarEscalaHistorica>, iso: string) => r.dias.find((d) => d.date === iso)!;

describe("montarEscalaHistorica", () => {
  test("gera um dia por data do período, inclusive as pontas", () => {
    expect(intervaloDeDias("2026-08-30", "2026-09-02")).toEqual(["2026-08-30", "2026-08-31", "2026-09-01", "2026-09-02"]);
    expect(montarEscalaHistorica(base()).dias).toHaveLength(7);
  });

  test("mês sem nenhuma marca é 'sem registro', nunca 'trabalhou'", () => {
    const r = montarEscalaHistorica(base());
    expect(r.dias.every((d) => d.situacao === "SEM_REGISTRO" && d.origem === "NENHUMA")).toBe(true);
  });

  test("dia sem marca em mês com escala é trabalho presumido; a marca vence com origem ESCALA", () => {
    const r = montarEscalaHistorica(base({ marcas: [{ date: "2026-08-03", type: "FOLGA" }, { date: "2026-08-04", type: "ATESTADO" }, { date: "2026-08-05", type: "FALTA" }] }));
    expect(dia(r, "2026-08-03")).toMatchObject({ situacao: "FOLGA", origem: "ESCALA" });
    expect(dia(r, "2026-08-04")).toMatchObject({ situacao: "ATESTADO", origem: "ESCALA" });
    expect(dia(r, "2026-08-05")).toMatchObject({ situacao: "FALTA" });
    expect(dia(r, "2026-08-06")).toMatchObject({ situacao: "TRABALHOU", origem: "PRESUMIDO" });
    expect(r.resumo).toMatchObject({ FOLGA: 1, ATESTADO: 1, FALTA: 1, TRABALHOU: 4, total: 7 });
  });

  test("TURNO e EVENTO contam como trabalhado; tipo desconhecido é ignorado", () => {
    expect(situacaoDoTipo("TURNO")).toBe("TRABALHOU");
    expect(situacaoDoTipo("EVENTO")).toBe("TRABALHOU");
    expect(situacaoDoTipo("XYZ")).toBeNull();
    const r = montarEscalaHistorica(base({ marcas: [{ date: "2026-08-02", type: "XYZ" }, { date: "2026-08-03", type: "EVENTO" }] }));
    expect(dia(r, "2026-08-03")).toMatchObject({ situacao: "TRABALHOU", origem: "ESCALA" });
    expect(dia(r, "2026-08-02").origem).toBe("PRESUMIDO");
  });

  test("antes da admissão e depois do desligamento ficam fora do vínculo; o dia do desligamento é marcado", () => {
    const r = montarEscalaHistorica(base({ admissao: "2026-08-02", desligamento: "2026-08-05", marcas: [{ date: "2026-08-03", type: "FOLGA" }] }));
    expect(dia(r, "2026-08-01").situacao).toBe("ANTES_ADMISSAO");
    expect(dia(r, "2026-08-06").situacao).toBe("APOS_DESLIGAMENTO");
    expect(dia(r, "2026-08-05")).toMatchObject({ diaDoDesligamento: true, situacao: "TRABALHOU" });
    expect(dia(r, "2026-08-04").diaDoDesligamento).toBe(false);
  });

  test("férias: a folha vence a programação; a marca da escala vence as duas", () => {
    const r = montarEscalaHistorica(base({
      marcas: [{ date: "2026-08-02", type: "FOLGA" }],
      ferias: [{ inicio: "2026-08-01", fim: "2026-08-03", origem: "PROGRAMACAO" }, { inicio: "2026-08-03", fim: "2026-08-04", origem: "FOLHA" }],
    }));
    expect(dia(r, "2026-08-01")).toMatchObject({ situacao: "FERIAS", origem: "FERIAS_PROGRAMACAO" });
    expect(dia(r, "2026-08-02")).toMatchObject({ situacao: "FOLGA", origem: "ESCALA" });
    expect(dia(r, "2026-08-03")).toMatchObject({ situacao: "FERIAS", origem: "FERIAS_FOLHA" });
  });

  test("ponto com batidas prova o trabalho, com a origem relógio ou papel, mesmo em mês sem escala", () => {
    const r = montarEscalaHistorica(base({
      ponto: [
        { date: "2026-08-03", origem: "RELOGIO", marcacoes: ["10:00", "18:00"], abonoMin: 0 },
        { date: "2026-08-04", origem: "PAPEL", marcacoes: ["10:00", "18:00"], abonoMin: 0 },
      ],
    }));
    expect(dia(r, "2026-08-03")).toMatchObject({ situacao: "TRABALHOU", origem: "PONTO_RELOGIO" });
    expect(dia(r, "2026-08-04")).toMatchObject({ situacao: "TRABALHOU", origem: "PONTO_PAPEL" });
    expect(dia(r, "2026-08-05")).toMatchObject({ situacao: "TRABALHOU", origem: "PRESUMIDO" });
  });

  test("abono sem batidas vira ABONO", () => {
    const r = montarEscalaHistorica(base({ ponto: [{ date: "2026-08-03", origem: "RELOGIO", marcacoes: [], abonoMin: 120 }] }));
    expect(dia(r, "2026-08-03")).toMatchObject({ situacao: "ABONO", origem: "PONTO_RELOGIO" });
  });

  test("batida num dia que a escala marca como folga fica sinalizada como divergência", () => {
    const r = montarEscalaHistorica(base({
      marcas: [{ date: "2026-08-03", type: "FOLGA" }],
      ponto: [{ date: "2026-08-03", origem: "RELOGIO", marcacoes: ["10:00", "18:00"], abonoMin: 0 }],
    }));
    expect(dia(r, "2026-08-03").situacao).toBe("FOLGA");
    expect(dia(r, "2026-08-03").divergencia).toMatch(/ponto tem batidas/);
    expect(dia(r, "2026-08-04").divergencia).toBeNull();
  });

  test("snapshot do desligamento vence as fontes vivas", () => {
    const r = montarEscalaHistorica(base({
      marcas: [{ date: "2026-08-03", type: "TURNO" }],
      snapshot: [{ date: "2026-08-03", situacao: "FOLGA" }, { date: "2026-08-04", situacao: "INEXISTENTE" }],
    }));
    expect(dia(r, "2026-08-03")).toMatchObject({ situacao: "FOLGA", origem: "SNAPSHOT" });
    expect(dia(r, "2026-08-04")).toMatchObject({ situacao: "SEM_REGISTRO", origem: "SNAPSHOT" });
  });

  test("feriado é anexado ao dia", () => {
    const r = montarEscalaHistorica(base({ feriados: new Map([["2026-08-03", "Feriado teste"]]) }));
    expect(dia(r, "2026-08-03").feriado).toBe("Feriado teste");
  });
});

describe("escalaHistoricaCsv", () => {
  test("traz BOM, cabeçalho, data em dd/mm/aaaa, origem legível e escapa aspas", () => {
    const r = montarEscalaHistorica(base({ to: "2026-08-02", marcas: [{ date: "2026-08-01", type: "ATESTADO" }], desligamento: "2026-08-02" }));
    const csv = escalaHistoricaCsv('Ana "A" Souza', r.dias);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const linhas = csv.trim().split("\r\n");
    expect(linhas[0]).toContain('"Situação"');
    expect(linhas[1]).toContain('"Ana ""A"" Souza"');
    expect(linhas[1]).toContain('"01/08/2026"');
    expect(linhas[1]).toContain('"Atestado"');
    expect(linhas[1]).toContain('"Escala do ERP"');
    expect(linhas[2]).toContain("Dia do desligamento");
  });
});
