// Turnos da 5×2 no Pateo (01/12/2026): 8h de trabalho por dia em vez das 7h20 da 6×1. O que vale no Ponto é a
// duração (trabalhado × previsto, com tolerância); entrada e saída são referência. Os 40 minutos entram no fim
// do turno, menos para quem termina às 22h ou depois, que entra 40 minutos antes (não aumenta o trabalho
// noturno). Cada troca vira linha no histórico do cadastro, vigente desde 01/12/2026, e registro na
// Auditoria. Sem `gravar`, só lista.
import crypto from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { jornadaDiariaMin } from "./ponto-jornada.js";

export const VIGENCIA_TURNOS_5X2 = new Date(Date.UTC(2026, 11, 1));
export const MOTIVO_TURNOS_5X2 = "Escala 5×2 no Pateo desde 01/12/2026: jornada de 8h por dia (antes 7h20 na 6×1).";
const AUTOR = "Ajuste em lote (pedido do Eli)";
const JORNADA_6X1_MIN = 7 * 60 + 20;
const ACRESCIMO_MIN = 40;
const FIM_NOTURNO_MIN = 22 * 60;

const paraMin = (hhmm: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  return m && Number(m[1]) <= 23 && Number(m[2]) <= 59 ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const paraHhmm = (min: number) => {
  const m = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

/** O turno de 8h de quem hoje tem 7h20; null para quem já tem outra jornada (ou turno ilegível). */
export function turnoDe8h(inicio: string | null, fim: string | null): { shiftStart: string; shiftEnd: string } | null {
  if (!inicio || !fim) return null;
  const atual = jornadaDiariaMin({ jornadaInicio: inicio, jornadaFim: fim, intervaloInicio: null, intervaloFim: null });
  if (atual !== JORNADA_6X1_MIN) return null;
  const entrada = paraMin(inicio);
  const saida = paraMin(fim);
  if (entrada == null || saida == null) return null;
  // Saindo 40 min depois passaria das 22h (ou o turno vira a meia-noite): entra 40 min antes.
  const terminaANoite = saida + ACRESCIMO_MIN > FIM_NOTURNO_MIN || saida < entrada;
  return terminaANoite
    ? { shiftStart: paraHhmm(entrada - ACRESCIMO_MIN), shiftEnd: fim }
    : { shiftStart: inicio, shiftEnd: paraHhmm(saida + ACRESCIMO_MIN) };
}

type Db = Pick<PrismaClient, "employee" | "$transaction">;
export type TrocaDeTurno = { id: string; nome: string; de: string; para: string; antes: { shiftStart: string; shiftEnd: string }; depois: { shiftStart: string; shiftEnd: string } };

export async function trocarTurnosPara8h(db: Db, { gravar }: { gravar: boolean }): Promise<TrocaDeTurno[]> {
  const pessoas = await db.employee.findMany({
    where: { deletedAt: null, isActive: true, includeInSchedule: true },
    select: { id: true, firstName: true, lastName: true, shiftStart: true, shiftEnd: true },
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
  });
  const lista: TrocaDeTurno[] = [];
  for (const p of pessoas) {
    const novo = turnoDe8h(p.shiftStart, p.shiftEnd);
    if (!novo) continue;
    lista.push({
      id: p.id, nome: `${p.firstName} ${p.lastName}`.trim(),
      de: `${p.shiftStart}–${p.shiftEnd}`, para: `${novo.shiftStart}–${novo.shiftEnd}`,
      antes: { shiftStart: p.shiftStart as string, shiftEnd: p.shiftEnd as string }, depois: novo,
    });
  }
  if (!gravar || lista.length === 0) return lista;

  const trocados: TrocaDeTurno[] = [];
  await db.$transaction(async (tx) => {
    for (const t of lista) {
      // Só troca quem AINDA está com o turno lido: se alguém mudou pela ficha no meio do caminho, fica de fora.
      const r = await tx.employee.updateMany({ where: { id: t.id, shiftStart: t.antes.shiftStart, shiftEnd: t.antes.shiftEnd }, data: t.depois });
      if (r.count === 1) trocados.push(t);
    }
    if (trocados.length === 0) return;
    const historico = trocados.flatMap((t) => (["shiftStart", "shiftEnd"] as const)
      .filter((campo) => t.antes[campo] !== t.depois[campo])
      .map((campo) => ({
        id: crypto.randomUUID(), employeeId: t.id, campo, valorAnterior: t.antes[campo], valorNovo: t.depois[campo],
        vigenteDesde: VIGENCIA_TURNOS_5X2, motivo: MOTIVO_TURNOS_5X2, origem: "AJUSTE_EM_LOTE", criadoPorId: null, criadoPorNome: AUTOR,
      })));
    await tx.employeeHistorico.createMany({ data: historico });
    // Ação própria (fora das que o backfill do histórico relê).
    await tx.auditLog.createMany({
      data: trocados.map((t) => ({
        id: crypto.randomUUID(), userId: null, action: "AJUSTE_TURNO_EM_LOTE", entity: "Employee", entityId: t.id,
        previousValue: t.antes, newValue: { ...t.depois, vigenteDesde: "2026-12-01", motivo: MOTIVO_TURNOS_5X2, autor: AUTOR },
      })),
    });
  }, { timeout: 60_000, maxWait: 15_000 });
  return trocados;
}
