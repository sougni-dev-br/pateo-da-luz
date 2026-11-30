// Descanso semanal pela data. Até 15/12/2026 vale o regime do cadastro (6×1: um repouso por
// semana, CLT art. 67). A EC 141/2026 acaba com a 6×1: a partir de 16/12/2026 todo mundo tem
// dois repousos remunerados por semana (art. 7º, XV), qualquer que seja o regime cadastrado.
//
// Tudo isto alimenta só ALERTAS da Escala: nada trava o salvamento.

export const FIM_DA_6X1 = "2026-12-16";

type Regra = { maxSeguidos: number; folgasPorSemana: number };

const SEIS_POR_UM: Regra = { maxSeguidos: 6, folgasPorSemana: 1 };
const CINCO_POR_DOIS: Regra = { maxSeguidos: 5, folgasPorSemana: 2 };
const REGRA_DO_REGIME: Record<string, Regra> = { SEIS_POR_UM, CINCO_POR_DOIS };

const isoDoDia = (ano: number, mes: number, dia: number): string =>
  new Date(Date.UTC(ano, mes - 1, dia)).toISOString().slice(0, 10);

function regraNoDia(regime: string, iso: string): Regra {
  if (iso >= FIM_DA_6X1) return CINCO_POR_DOIS;
  return REGRA_DO_REGIME[regime] ?? SEIS_POR_UM;
}

/** Máximo de dias trabalhados seguidos para uma sequência que termina em `isoUltimoDia`. */
export function limiteDeDiasSeguidos(regime: string, isoUltimoDia: string): number {
  return regraNoDia(regime, isoUltimoDia).maxSeguidos;
}

/**
 * Folgas previstas no mês: cada semana é aberta por um domingo. A semana que TERMINA (sábado) a
 * partir de 16/12/2026 já pede duas folgas, mesmo que comece antes: na dúvida, erra para o lado
 * do descanso. `filtro` recebe o dia do domingo (semana fora do vínculo ou afastada não conta).
 */
export function folgasPrevistasDoMes(ano: number, mes: number, regime: string, filtro?: (dia: number) => boolean): number {
  const dias = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  let total = 0;
  for (let dia = 1; dia <= dias; dia += 1) {
    if (new Date(Date.UTC(ano, mes - 1, dia)).getUTCDay() !== 0) continue;
    if (filtro && !filtro(dia)) continue;
    total += regraNoDia(regime, isoDoDia(ano, mes, dia + 6)).folgasPorSemana;
  }
  return total;
}

/** O cadastro ainda diz 6×1 num mês que já chega a 16/12/2026. */
export function regimeVencido(regime: string, ano: number, mes: number): boolean {
  if (regime !== "SEIS_POR_UM") return false;
  const ultimoDia = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  return isoDoDia(ano, mes, ultimoDia) >= FIM_DA_6X1;
}
