// Período do DRE por competência: um mês, um trimestre, um semestre ou o ano. Todos são um intervalo de
// competências, para que as MESMAS consultas atendam qualquer tamanho (o mês é o intervalo de 1 mês).

import { Prisma } from "@prisma/client";

export type Competencia = { year: number; month: number; fim?: { year: number; month: number } };

export type PeriodoFiltro = "q1" | "q2" | "q3" | "q4" | "s1" | "s2" | "y";

const FAIXAS: Record<PeriodoFiltro, [number, number]> = {
  q1: [1, 3], q2: [4, 6], q3: [7, 9], q4: [10, 12], s1: [1, 6], s2: [7, 12], y: [1, 12],
};

export function ehPeriodoFiltro(v: string): v is PeriodoFiltro {
  return Object.prototype.hasOwnProperty.call(FAIXAS, v);
}

export function competenciaDoPeriodo(year: number, periodo: PeriodoFiltro): Competencia {
  const [ini, fim] = FAIXAS[periodo];
  return { year, month: ini, fim: { year, month: fim } };
}

// Índice contínuo de mês (ano*12 + mês0), para somar e comparar competências sem virada de ano.
const indice = (year: number, month: number) => year * 12 + (month - 1);
const deIndice = (i: number) => ({ year: Math.floor(i / 12), month: (i % 12) + 1 });

export function totalDeMeses(c: Competencia): number {
  return c.fim ? indice(c.fim.year, c.fim.month) - indice(c.year, c.month) + 1 : 1;
}

export function mesesDaCompetencia(c: Competencia): Array<{ year: number; month: number }> {
  return Array.from({ length: totalDeMeses(c) }, (_, k) => deIndice(indice(c.year, c.month) + k));
}

export function deslocarCompetencia(c: Competencia, meses: number): Competencia {
  const inicio = deIndice(indice(c.year, c.month) + meses);
  if (!c.fim) return inicio;
  return { ...inicio, fim: deIndice(indice(c.fim.year, c.fim.month) + meses) };
}

/** Datas do primeiro ao último instante da competência (no fuso do processo, travado em UTC). */
export function datasDaCompetencia(c: Competencia): { from: Date; to: Date } {
  const fim = c.fim ?? c;
  return { from: new Date(c.year, c.month - 1, 1), to: new Date(fim.year, fim.month, 0, 23, 59, 59, 999) };
}

/** Condição SQL sobre `<alias>."competenceYear"/"competenceMonth"`. O alias é literal do código, nunca do usuário. */
export function competenciaSql(alias: "p" | "pit", c: Competencia) {
  const fim = c.fim ?? c;
  const col = Prisma.raw(`(${alias}."competenceYear" * 12 + ${alias}."competenceMonth")`);
  return Prisma.sql`${col} BETWEEN ${c.year * 12 + c.month} AND ${fim.year * 12 + fim.month}`;
}
