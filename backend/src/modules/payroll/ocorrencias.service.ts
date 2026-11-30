// Ocorrências de funcionários × gorjeta: cada ocorrência não cancelada desconta seus pontos
// do rateio do ciclo (26→25) que contém a data. Ver ocorrencias.routes.ts.
import { prisma } from "../../config/database.js";

/** Pontos de ocorrências (não canceladas) por funcionário entre start e end, inclusive. */
export async function pontosDeOcorrencias(employeeIds: string[], start: Date, end: Date): Promise<Map<string, number>> {
  if (employeeIds.length === 0) return new Map();
  const grupos = await prisma.ocorrencia.groupBy({
    by: ["employeeId"],
    where: { employeeId: { in: employeeIds }, canceledAt: null, data: { gte: start, lte: end } },
    _sum: { pontos: true },
  });
  return new Map(grupos.map((g) => [g.employeeId, Math.round(Number(g._sum.pontos ?? 0) * 100) / 100]));
}

/** Ciclo da gorjeta fechado que contém a data, se houver: ocorrência nele mudaria a gorjeta já fechada. */
export async function cicloFechadoDaData(data: Date) {
  return prisma.tipPeriod.findFirst({
    where: { status: "CLOSED", periodStart: { lte: data }, periodEnd: { gte: data } },
    select: { competenceYear: true, competenceMonth: true },
  });
}
