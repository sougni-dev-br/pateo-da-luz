// Cobranças erradas no banco: as abertas de um período e o que já foi descontado delas.
import { prisma } from "../../config/database.js";
import { round2 } from "./vt-calc.js";
import type { CobrancaAberta } from "./tip-cobranca.js";

// Abertas até o fim do período, com o descontado em OUTROS períodos (o deste é recalculado).
export async function cobrancasAbertas(employeeIds: string[], ate: Date, periodId: string | null): Promise<CobrancaAberta[]> {
  if (employeeIds.length === 0) return [];
  const lista = await prisma.tipCobrancaErrada.findMany({
    where: { employeeId: { in: employeeIds }, status: "ABERTA", ocorrenciaEm: { lte: ate } },
    include: {
      parcelas: {
        where: { canceledAt: null, ...(periodId ? { participant: { periodId: { not: periodId } } } : {}) },
        select: { amount: true },
      },
    },
  });
  return lista.map((c) => ({
    id: c.id, employeeId: c.employeeId, ocorrenciaEm: c.ocorrenciaEm, referencia: c.referencia, descricao: c.descricao,
    valorTotal: Number(c.valorTotal),
    jaDescontado: round2(c.parcelas.reduce((a, p) => a + Number(p.amount), 0)),
    perdoado: Number(c.perdoadoValor),
  }));
}
