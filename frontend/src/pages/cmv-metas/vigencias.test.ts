import { describe, expect, test } from "vitest";
import type { MetaCmv } from "../../api/client";
import { agruparVigencias, descreverPeriodo } from "./vigencias";

const meta = (id: string, inicio: string, fim: string | null, extra: Partial<MetaCmv> = {}): MetaCmv => ({
  id, escopo: "GERAL", divisao: null, divisaoNome: null, alvoPercentual: 45, alertaPercentual: 40,
  vigenciaInicio: `${inicio}-01T00:00:00.000Z`, vigenciaFim: fim ? `${fim}T00:00:00.000Z` : null, observacao: null, ...extra,
});

describe("agruparVigencias", () => {
  test("meses colados com a mesma meta viram uma faixa só, com todos os ids", () => {
    const [geral] = agruparVigencias([
      meta("a", "2026-07", "2026-07-31"), meta("b", "2026-08", "2026-08-31"), meta("c", "2026-09", null),
    ], "2026-11");
    expect(geral.faixas).toHaveLength(1);
    expect(geral.faixas[0]).toMatchObject({ ids: ["a", "b", "c"], inicio: "2026-07", fim: null, situacao: "VALENDO" });
    expect(descreverPeriodo(geral.faixas[0])).toBe("desde 07/2026");
  });

  test("valor diferente ou buraco entre os meses separa as faixas, mais recente primeiro", () => {
    const [geral] = agruparVigencias([
      meta("a", "2026-05", "2026-05-31"),
      meta("b", "2026-07", "2026-07-31"), // buraco em junho
      meta("c", "2026-08", null, { alvoPercentual: 40, alertaPercentual: 37 }),
    ], "2026-11");
    expect(geral.faixas.map((f) => f.ids)).toEqual([["c"], ["b"], ["a"]]);
    expect(geral.faixas.map((f) => f.situacao)).toEqual(["VALENDO", "ENCERRADA", "ENCERRADA"]);
    expect(descreverPeriodo(geral.faixas[1])).toBe("só 07/2026");
  });

  test("mês futuro com a mesma meta não entra na faixa valendo: fica agendado, sozinho", () => {
    const [geral] = agruparVigencias([meta("nov", "2026-11", "2026-11-30"), meta("dez", "2026-12", "2026-12-31"), meta("jan", "2027-01", null)], "2026-11");
    expect(geral.faixas.map((f) => [f.ids, f.situacao])).toEqual([[["jan"], "AGENDADA"], [["dez"], "AGENDADA"], [["nov"], "VALENDO"]]);
  });

  test("observação diferente não junta", () => {
    const [geral] = agruparVigencias([meta("a", "2026-07", "2026-07-31"), meta("b", "2026-08", null, { observacao: "nova" })], "2026-08");
    expect(geral.faixas).toHaveLength(2);
  });

  test("meta de mês futuro aparece como agendada", () => {
    const [geral] = agruparVigencias([meta("a", "2026-10", "2026-11-30"), meta("b", "2026-12", null, { alvoPercentual: 38 })], "2026-11");
    expect(geral.faixas[0]).toMatchObject({ ids: ["b"], situacao: "AGENDADA" });
    expect(descreverPeriodo(geral.faixas[0])).toBe("a partir de 12/2026");
    expect(geral.faixas[1]).toMatchObject({ situacao: "VALENDO", fim: "2026-11" });
    expect(descreverPeriodo(geral.faixas[1])).toBe("10/2026 a 11/2026");
  });

  test("Geral primeiro, depois as divisões na ordem da loja", () => {
    const grupos = agruparVigencias([
      meta("bar", "2026-01", null, { escopo: "DIVISAO", divisao: "BAR", divisaoNome: "Bar" }),
      meta("g", "2026-01", null),
      meta("buf", "2026-01", null, { escopo: "DIVISAO", divisao: "BUFFET", divisaoNome: "Buffet" }),
    ], "2026-11");
    expect(grupos.map((g) => g.nome)).toEqual(["Geral", "Buffet", "Bar"]);
  });
});
