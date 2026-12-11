import { describe, expect, test } from "vitest";
import type { PreviaDoPdv } from "../../api/client";
import { resumoDaPrevia } from "./previaPdv";

const dia = (status: PreviaDoPdv["dias"][number]["status"]) => ({
  data: "2026-12-01", status, achados: [], turnos: [], proposta: null, agile: null, salaoDepois: null
});
const previa = (dias: PreviaDoPdv["dias"], contaDesde: string | null = null): PreviaDoPdv => ({ inicio: "2026-12-01", fim: "2026-12-07", contaDesde, dias });

describe("resumoDaPrevia", () => {
  test("sem resposta ou sem venda do PDV no período: o painel não aparece", () => {
    expect(resumoDaPrevia(null)).toBeNull();
    expect(resumoDaPrevia(previa([]))).toBeNull();
  });

  test("conta os dias por situação, no singular e no plural", () => {
    expect(resumoDaPrevia(previa([dia("PRONTO"), dia("PRONTO"), dia("IMPEDIDO"), dia("ATENCAO")]))?.titulo)
      .toBe("2 dias prontos · 1 dia para conferir · 1 dia impedido");
  });

  test("diz a partir de quando o PDV conta, ou que o dia ainda não foi definido", () => {
    expect(resumoDaPrevia(previa([dia("PRONTO")], "2026-12-05"))?.inicio).toBe("O PDV conta como faturamento a partir de 05/12/2026.");
    expect(resumoDaPrevia(previa([dia("PRONTO")]))?.inicio).toMatch(/ainda não foi definido/);
  });
});
