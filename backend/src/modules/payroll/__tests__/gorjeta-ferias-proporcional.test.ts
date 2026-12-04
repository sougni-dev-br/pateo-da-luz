import { describe, expect, test } from "vitest";
import { calcularParticipante, type ParticipanteEntrada, type RegrasPeriodo } from "../tip-rateio.js";

// Férias entram na gorjeta em dias CORRIDOS (o período da Folha e a escala); a base é de dias de TRABALHO
// (26 na 6×1, 22 na 5×2). Como o afastamento, as férias são convertidas na proporção antes de descontar:
// 15 de 31 corridos é metade do ciclo, não 15 dias de trabalho.
const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const regras = (diasPadrao: number): RegrasPeriodo => ({
  start: d("2026-08-26"), end: d("2026-09-25"), diasPadrao, // 31 dias corridos
  descontaFalta: true, descontaAtestado: true, descontaFerias: true, descontaOutros: false, proporcionalEntrada: true,
  pointsTotal: 100, deductionPercent: 20, netPool: 16000,
});
const pessoa = (over: Partial<ParticipanteEntrada> = {}): ParticipanteEntrada => ({
  kind: "PONTOS", basePoints: 2, ajuste: 0, fixedAmount: null, admissao: d("2025-01-01"), desligamento: null,
  faltas: 0, atestados: 0, ferias: 0, outrosDias: 0, diasPrevistosOverride: null,
  regras: { descontaFalta: null, descontaAtestado: null, descontaFerias: null, descontaOutros: null, proporcionalEntrada: null },
  rescisaoServicoBruto: null, rescisaoValorFixo: null,
  semRegistro: false, salarioBase: 2200, diasSalarioOverride: null, rescisaoLancada: false, gorjetaReal: null, vales: [], ...over,
});

describe("férias na gorjeta: dias corridos convertidos para dias de trabalho", () => {
  test("15 de 31 dias de férias no mês de 26 dias: desconta 13 (≈ metade), não 15", () => {
    const r = calcularParticipante(regras(26), pessoa({ ferias: 15 }), 100);
    expect(r.diasComputados).toBe(13);
    expect(r.fatorPresenca).toBeCloseTo(0.5, 2);
  });
  test("na 5×2 (22 dias), 15 de 31 corridos descontam 11 — metade, não 15", () => {
    const r = calcularParticipante(regras(22), pessoa({ ferias: 15 }), 100);
    expect(r.diasComputados).toBe(11);
    expect(r.fatorPresenca).toBeCloseTo(0.5, 2);
  });
  test("mês inteiro de férias zera a presença; sem descontar férias, nada muda", () => {
    expect(calcularParticipante(regras(22), pessoa({ ferias: 31 }), 100).diasComputados).toBe(0);
    const semDesconto = calcularParticipante(regras(22), pessoa({ ferias: 15, regras: { descontaFalta: null, descontaAtestado: null, descontaFerias: false, descontaOutros: null, proporcionalEntrada: null } }), 100);
    expect(semDesconto.diasComputados).toBe(22);
  });
  test("faltas continuam em dias de trabalho (cada falta tira 1 dia)", () => {
    expect(calcularParticipante(regras(22), pessoa({ faltas: 2 }), 100).diasComputados).toBe(20);
  });
});
