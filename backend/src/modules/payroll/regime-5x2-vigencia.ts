// O Pateo começou a escala 5×2 em 01/12/2026 (decisão do Eli, 30/11/2026), antes da data da lei (16/12/2026).
// Corrige a vigência das linhas do histórico gravadas pelo lote (origem AJUSTE_EM_LOTE, vigentes desde
// 16/12/2026) para 01/12/2026, com registro na Auditoria. Sem `gravar`, só lista.
import crypto from "node:crypto";
import type { PrismaClient } from "@prisma/client";

export const VIGENCIA_ANTIGA = new Date(Date.UTC(2026, 11, 16));
export const VIGENCIA_PATEO = new Date(Date.UTC(2026, 11, 1));
export const MOTIVO_INICIO_PATEO = "Escala 5×2 adotada pelo Pateo a partir de 01/12/2026 (a EC 141/2026 exige a partir de 16/12/2026).";

type Db = Pick<PrismaClient, "employeeHistorico" | "$transaction">;

export async function corrigirVigencia5x2(db: Db, { gravar }: { gravar: boolean }): Promise<number> {
  const filtro = { campo: "scheduleRegime", origem: "AJUSTE_EM_LOTE", valorNovo: "CINCO_POR_DOIS", vigenteDesde: VIGENCIA_ANTIGA };
  const linhas = await db.employeeHistorico.findMany({ where: filtro, select: { id: true, employeeId: true } });
  if (!gravar || linhas.length === 0) return linhas.length;
  await db.$transaction(async (tx) => {
    const r = await tx.employeeHistorico.updateMany({ where: { ...filtro, id: { in: linhas.map((l) => l.id) } }, data: { vigenteDesde: VIGENCIA_PATEO, motivo: MOTIVO_INICIO_PATEO } });
    if (r.count !== linhas.length) throw new Error(`Esperava ${linhas.length} linha(s), alterou ${r.count}: nada gravado.`);
    await tx.auditLog.createMany({
      data: linhas.map((l) => ({
        id: crypto.randomUUID(), userId: null, action: "AJUSTE_VIGENCIA_REGIME_EM_LOTE", entity: "Employee", entityId: l.employeeId,
        previousValue: { campo: "scheduleRegime", vigenteDesde: "2026-12-16" },
        newValue: { campo: "scheduleRegime", vigenteDesde: "2026-12-01", motivo: MOTIVO_INICIO_PATEO, autor: "Ajuste em lote (pedido do Eli)" },
      })),
    });
  }, { timeout: 60_000, maxWait: 15_000 });
  return linhas.length;
}
