// Carga dos dados da escala histórica + gravação da fotografia do desligamento.
// As regras de cada dia ficam em escala-historica.ts (puro); aqui só se lê e se grava.
import type { Prisma } from "@prisma/client";
import { prisma } from "../../config/database.js";
import { holidaysForYear } from "./holidays.js";
import { fimDoGozo } from "./schedule-ferias.js";
import { type IntervaloFerias, montarEscalaHistorica } from "./escala-historica.js";

type Db = Pick<typeof prisma, "employeeScheduleDay" | "pontoDia" | "payrollItem" | "feriasProgramacao" | "escalaDesligamentoDia">;

export type VinculoDoFuncionario = { id: string; admissionDate: Date | null; terminationDate: Date | null };

const DIA_MS = 86_400_000;
export const isoDia = (d: Date) => d.toISOString().slice(0, 10);
export const diaDate = (s: string) => new Date(`${s}T00:00:00.000Z`);

export function feriadosDoPeriodo(from: string, to: string): Map<string, string> {
  const out = new Map<string, string>();
  for (let ano = Number(from.slice(0, 4)); ano <= Number(to.slice(0, 4)); ano++) {
    for (const [mmdd, nome] of holidaysForYear(ano)) out.set(`${ano}-${mmdd}`, nome);
  }
  return out;
}

/**
 * Monta a escala histórica de um período. A fotografia do desligamento (quando há) só vale para quem tem data de
 * desligamento: quem foi reativado volta a valer pela escala viva.
 */
export async function carregarEscalaHistorica(db: Db, emp: VinculoDoFuncionario, from: string, to: string, opts: { semFoto?: boolean } = {}) {
  const faixa = { gte: diaDate(from), lte: diaDate(to) };
  const [marcas, ponto, feriasFolha, feriasProg, foto] = await Promise.all([
    db.employeeScheduleDay.findMany({ where: { employeeId: emp.id, date: faixa }, select: { date: true, type: true } }),
    db.pontoDia.findMany({ where: { employeeId: emp.id, date: faixa }, select: { date: true, origem: true, marcacoes: true, abonoMin: true } }),
    db.payrollItem.findMany({
      where: { employeeId: emp.id, type: "FERIAS", deletedAt: null, periodStart: { lte: diaDate(to) }, periodEnd: { gte: diaDate(from) } },
      select: { periodStart: true, periodEnd: true },
    }),
    db.feriasProgramacao.findMany({
      where: { employeeId: emp.id, status: { in: ["PROGRAMADA", "GOZADA"] }, gozoInicio: { gte: new Date(diaDate(from).getTime() - 29 * DIA_MS), lte: diaDate(to) } },
      select: { gozoInicio: true, dias: true },
    }),
    emp.terminationDate && !opts.semFoto
      ? db.escalaDesligamentoDia.findMany({ where: { employeeId: emp.id, date: faixa }, select: { date: true, situacao: true } })
      : Promise.resolve([] as Array<{ date: Date; situacao: string }>),
  ]);

  const ferias: IntervaloFerias[] = [
    ...feriasFolha.flatMap((f) => (f.periodStart && f.periodEnd ? [{ inicio: isoDia(f.periodStart), fim: isoDia(f.periodEnd), origem: "FOLHA" as const }] : [])),
    ...feriasProg.flatMap((g) => (g.gozoInicio ? [{ inicio: isoDia(g.gozoInicio), fim: isoDia(fimDoGozo(g.gozoInicio, g.dias)), origem: "PROGRAMACAO" as const }] : [])),
  ];

  return montarEscalaHistorica({
    from, to,
    admissao: emp.admissionDate ? isoDia(emp.admissionDate) : null,
    desligamento: emp.terminationDate ? isoDia(emp.terminationDate) : null,
    marcas: marcas.map((m) => ({ date: isoDia(m.date), type: m.type })),
    ponto: ponto.map((p) => ({ date: isoDia(p.date), origem: p.origem, marcacoes: p.marcacoes, abonoMin: p.abonoMin })),
    ferias,
    snapshot: foto.map((f) => ({ date: isoDia(f.date), situacao: f.situacao })),
    feriados: feriadosDoPeriodo(from, to),
  });
}

/**
 * Grava a fotografia da escala da admissão até o desligamento. Só INSERE: dia que já tem foto fica como está
 * (a foto é a prova; desligar de novo não a reescreve). Devolve quantos dias entraram.
 */
export async function gravarFotoDoDesligamento(db: Db, emp: VinculoDoFuncionario, userId: string): Promise<number> {
  if (!emp.terminationDate) return 0;
  const fim = isoDia(emp.terminationDate);
  const inicio = emp.admissionDate ? isoDia(emp.admissionDate) : await primeiroDiaComDado(db, emp.id, fim);
  if (!inicio || inicio > fim) return 0;

  const { dias } = await carregarEscalaHistorica(db, emp, inicio, fim, { semFoto: true });
  const doVinculo = dias.filter((d) => d.situacao !== "ANTES_ADMISSAO" && d.situacao !== "APOS_DESLIGAMENTO");
  if (doVinculo.length === 0) return 0;
  const resultado = await db.escalaDesligamentoDia.createMany({
    data: doVinculo.map((d): Prisma.EscalaDesligamentoDiaCreateManyInput => ({
      employeeId: emp.id, date: diaDate(d.date), situacao: d.situacao, origem: d.origem, snapshotById: userId,
    })),
    skipDuplicates: true,
  });
  return resultado.count;
}

/** Sem data de admissão no cadastro, a foto começa no primeiro dia em que a escala ou o ponto tem registro. */
async function primeiroDiaComDado(db: Db, employeeId: string, ate: string): Promise<string | null> {
  const [escala, ponto] = await Promise.all([
    db.employeeScheduleDay.findFirst({ where: { employeeId, date: { lte: diaDate(ate) } }, orderBy: { date: "asc" }, select: { date: true } }),
    db.pontoDia.findFirst({ where: { employeeId, date: { lte: diaDate(ate) } }, orderBy: { date: "asc" }, select: { date: true } }),
  ]);
  const datas = [escala?.date, ponto?.date].filter((d): d is Date => !!d).map(isoDia).sort();
  return datas[0] ?? null;
}
