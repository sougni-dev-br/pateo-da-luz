// Cobranças erradas no banco: as abertas de um período e o que já foi descontado delas.
import { prisma } from "../../config/database.js";
import { round2 } from "./vt-calc.js";
import type { CobrancaAberta } from "./tip-cobranca.js";

// Abertas que este período desconta, com o descontado em OUTROS períodos (o deste é recalculado).
// Uma cobrança conta só no período aberto mais antigo que termina depois da ocorrência: com
// dois períodos abertos ao mesmo tempo, o mesmo saldo não é descontado duas vezes.
export async function cobrancasAbertas(
  employeeIds: string[], periodo: { id: string; periodStart: Date; periodEnd: Date },
): Promise<CobrancaAberta[]> {
  if (employeeIds.length === 0) return [];
  const [lista, anterioresAbertos] = await Promise.all([prisma.tipCobrancaErrada.findMany({
    where: { employeeId: { in: employeeIds }, status: "ABERTA", ocorrenciaEm: { lte: periodo.periodEnd } },
    include: {
      parcelas: {
        where: { canceledAt: null, participant: { periodId: { not: periodo.id } } },
        select: { amount: true },
      },
    },
  }), prisma.tipPeriod.findMany({
    where: { status: "OPEN", id: { not: periodo.id }, periodStart: { lt: periodo.periodStart } },
    select: { periodEnd: true },
  })]);
  return lista.filter((c) => !anterioresAbertos.some((p) => p.periodEnd >= c.ocorrenciaEm)).map((c) => ({
    id: c.id, employeeId: c.employeeId, ocorrenciaEm: c.ocorrenciaEm, referencia: c.referencia, descricao: c.descricao,
    valorTotal: Number(c.valorTotal),
    jaDescontado: round2(c.parcelas.reduce((a, p) => a + Number(p.amount), 0)),
    perdoado: Number(c.perdoadoValor),
  }));
}
