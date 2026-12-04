// Troca em lote do regime de escala 6×1 → 5×2 pelo fim da 6×1 (EC 141/2026). Cada pessoa ganha a
// linha no histórico do cadastro, vigente desde 01/12/2026 (início da 5×2 no Pateo): a Escala de antes disso continua lendo
// o 6×1. Sem `gravar`, só lista quem mudaria.
import crypto from "node:crypto";
import type { PrismaClient } from "@prisma/client";

export const VIGENCIA_5X2 = new Date(Date.UTC(2026, 11, 1));
export const MOTIVO_FIM_DA_6X1 = "Escala 5×2 adotada pelo Pateo a partir de 01/12/2026 (a EC 141/2026 exige a partir de 16/12/2026).";
const AUTOR = "Ajuste em lote (pedido do Eli)";

type Db = Pick<PrismaClient, "employee" | "$transaction">;
export type Trocado = { id: string; nome: string };

export async function trocarRegimePara5x2(db: Db, { gravar }: { gravar: boolean }): Promise<Trocado[]> {
  const pessoas = await db.employee.findMany({
    where: { deletedAt: null, isActive: true, scheduleRegime: "SEIS_POR_UM" },
    select: { id: true, firstName: true, lastName: true },
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
  });
  const lista = pessoas.map((p) => ({ id: p.id, nome: `${p.firstName} ${p.lastName}`.trim() }));
  if (!gravar || lista.length === 0) return lista;
  const trocados: Trocado[] = [];
  await db.$transaction(async (tx) => {
    // Só quem AINDA está em 6×1 agora: se alguém mudou o regime pela ficha desde a leitura, fica de fora.
    for (const p of lista) {
      const r = await tx.employee.updateMany({ where: { id: p.id, scheduleRegime: "SEIS_POR_UM" }, data: { scheduleRegime: "CINCO_POR_DOIS" } });
      if (r.count === 1) trocados.push(p);
    }
    if (trocados.length === 0) return;
    await tx.employeeHistorico.createMany({
      data: trocados.map((p) => ({
        id: crypto.randomUUID(), employeeId: p.id, campo: "scheduleRegime",
        valorAnterior: "SEIS_POR_UM", valorNovo: "CINCO_POR_DOIS", vigenteDesde: VIGENCIA_5X2,
        motivo: MOTIVO_FIM_DA_6X1, origem: "AJUSTE_EM_LOTE", criadoPorId: null, criadoPorNome: AUTOR,
      })),
    });
    // Ação própria (fora das que o backfill do histórico relê: não duplica a linha acima).
    await tx.auditLog.createMany({
      data: trocados.map((p) => ({
        id: crypto.randomUUID(), userId: null, action: "AJUSTE_REGIME_EM_LOTE", entity: "Employee", entityId: p.id,
        previousValue: { scheduleRegime: "SEIS_POR_UM" },
        newValue: { scheduleRegime: "CINCO_POR_DOIS", vigenteDesde: "2026-12-01", motivo: MOTIVO_FIM_DA_6X1, autor: AUTOR },
      })),
    });
    // O banco fica nos EUA: ~20 idas e voltas não cabem com folga nos 5s padrão do Prisma.
  }, { timeout: 60_000, maxWait: 15_000 });
  return trocados;
}
