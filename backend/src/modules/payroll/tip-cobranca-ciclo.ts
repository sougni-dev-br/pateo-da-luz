// Cobrança errada no fechamento e na reabertura do período da gorjeta. Roda dentro da
// transação do tip-ciclo: as parcelas, a mudança de situação da cobrança e o registro de
// auditoria entram juntos ou não entram.
import crypto from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../../config/database.js";
import { round2 } from "./vt-calc.js";
import { rotuloDaParcela, saldoDaCobranca } from "./tip-cobranca.js";
import type { TipComputation } from "./tip-commission.types.js";

export type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
type Usuario = { id: string; name: string };
type Auditoria = { action: string; entityId: string; previousValue: Prisma.InputJsonValue; newValue: Prisma.InputJsonValue };

const ENTIDADE = "TipCobrancaErrada";

async function auditar(tx: Tx, usuario: Usuario, linhas: Auditoria[]) {
  if (linhas.length === 0) return;
  await tx.auditLog.createMany({
    data: linhas.map((l) => ({ id: crypto.randomUUID(), userId: usuario.id, entity: ENTIDADE, ...l })),
  });
}

// A parcela calculada vira vale gravado; zerou o saldo (ou a pessoa saiu e o resto foi
// perdoado), a cobrança fica quitada por este período. As cobranças ficam travadas
// (FOR UPDATE) e o saldo é conferido de novo: corrigida ou cancelada no meio, o fechamento para.
export async function gravarParcelasDeCobranca(tx: Tx, comp: TipComputation, usuario: Usuario) {
  // Só refaz as parcelas de cobrança em aberto; a de cancelada/perdoada que ficou na reabertura continua.
  await tx.tipVale.deleteMany({ where: { cobranca: { status: "ABERTA" }, participant: { periodId: comp.periodId! } } });
  const ids = [...new Set(comp.parcelasCobranca.map((pc) => pc.cobrancaId))];
  if (ids.length === 0) return;
  await tx.$queryRaw`SELECT "id" FROM "TipCobrancaErrada" WHERE "id" IN (${Prisma.join(ids)}) FOR UPDATE`;
  const atuais = await tx.tipCobrancaErrada.findMany({
    where: { id: { in: ids } },
    include: { parcelas: { where: { canceledAt: null, participant: { periodId: { not: comp.periodId! } } }, select: { amount: true } } },
  });
  const participanteDe = new Map(comp.participants.map((p) => [p.employeeId, p.participantId]));
  const auditoria: Auditoria[] = [];
  for (const pc of comp.parcelasCobranca) {
    const c = atuais.find((x) => x.id === pc.cobrancaId);
    const saldo = c ? saldoDaCobranca({
      valorTotal: Number(c.valorTotal), perdoado: Number(c.perdoadoValor),
      jaDescontado: round2(c.parcelas.reduce((a, v) => a + Number(v.amount), 0)),
    }) : 0;
    if (!c || c.status !== "ABERTA" || Math.abs(saldo - pc.saldoAntes) > 0.005) {
      throw new Error("Uma cobrança errada mudou enquanto o período fechava. Recarregue a apuração e feche de novo.");
    }
    const participantId = participanteDe.get(pc.employeeId);
    if (!participantId) continue;
    if (pc.valor > 0) {
      await tx.tipVale.create({
        data: {
          id: crypto.randomUUID(), participantId, type: "COBRANCA_ERRADA", amount: pc.valor, date: new Date(comp.periodEnd),
          notes: rotuloDaParcela(pc), cobrancaId: pc.cobrancaId, createdById: usuario.id, createdByName: usuario.name,
        },
      });
    }
    if (pc.saldoDepois > 0) continue;
    const perdoadoAntes = Number(c.perdoadoValor);
    await tx.tipCobrancaErrada.update({
      where: { id: pc.cobrancaId },
      data: { status: "QUITADA", perdoadoValor: round2(perdoadoAntes + pc.perdoar), encerradaPeriodId: comp.periodId!, updatedById: usuario.id, updatedAt: new Date() },
    });
    auditoria.push({
      action: pc.perdoar > 0 ? "PERDOAR_TIP_COBRANCA" : "QUITAR_TIP_COBRANCA",
      entityId: pc.cobrancaId,
      previousValue: { status: "ABERTA", saldo: pc.saldoAntes, perdoado: perdoadoAntes },
      newValue: {
        status: "QUITADA", periodId: comp.periodId!, fimDoPeriodo: comp.periodEnd.slice(0, 10), employeeId: pc.employeeId,
        ultimaParcela: pc.valor, perdoado: round2(perdoadoAntes + pc.perdoar),
        origem: pc.perdoar > 0 ? "Fechamento da gorjeta: saída, o resto que não coube foi perdoado" : "Fechamento da gorjeta",
      },
    });
  }
  await auditar(tx, usuario, auditoria);
}

// Reabrir: as parcelas deste período deixam de existir e o que ele quitou volta a ficar aberto.
// Quitada por um período posterior também volta (a parcela desfeita vira saldo a cobrar). A
// parcela de cobrança cancelada ou perdoada na saída depois fica gravada: o desconto já
// aconteceu, e apagá-la devolveria o dinheiro sem registro (para devolver, lança-se um crédito).
export async function desfazerParcelasDeCobranca(tx: Tx, periodId: string, usuario: Usuario, motivo: string) {
  const parcelas = await tx.tipVale.findMany({
    where: { cobrancaId: { not: null }, participant: { periodId } },
    select: { id: true, amount: true, cobranca: { select: { id: true, status: true, perdoadoValor: true, encerradaPeriodId: true } } },
  });
  const fica = (c: { status: string; perdoadoValor: unknown; encerradaPeriodId: string | null }) => c.encerradaPeriodId !== periodId
    && (c.status === "CANCELADA" || (c.status === "QUITADA" && Number(c.perdoadoValor) > 0));
  const apagar = parcelas.filter((p) => p.cobranca && !fica(p.cobranca));
  if (apagar.length) await tx.tipVale.deleteMany({ where: { id: { in: apagar.map((p) => p.id) } } });
  const apagadoDe = new Map<string, number>();
  for (const p of apagar) apagadoDe.set(p.cobranca!.id, round2((apagadoDe.get(p.cobranca!.id) ?? 0) + Number(p.amount)));

  const encerradasAqui = await tx.tipCobrancaErrada.findMany({
    where: { encerradaPeriodId: periodId, status: "QUITADA" }, select: { id: true, perdoadoValor: true },
  });
  if (encerradasAqui.length) {
    await tx.tipCobrancaErrada.updateMany({
      where: { id: { in: encerradasAqui.map((c) => c.id) } },
      data: { status: "ABERTA", perdoadoValor: 0, encerradaPeriodId: null },
    });
  }
  const quitadasDepois = [...new Map(apagar
    .filter((p) => p.cobranca!.status === "QUITADA" && p.cobranca!.encerradaPeriodId !== periodId)
    .map((p) => [p.cobranca!.id, p.cobranca!] as const)).values()];
  if (quitadasDepois.length) {
    await tx.tipCobrancaErrada.updateMany({ where: { id: { in: quitadasDepois.map((c) => c.id) } }, data: { status: "ABERTA", encerradaPeriodId: null } });
  }

  const porque = `Período da gorjeta reaberto: ${motivo}`.slice(0, 300);
  await auditar(tx, usuario, [
    ...encerradasAqui.map((c) => ({
      action: "REABRIR_TIP_COBRANCA", entityId: c.id,
      previousValue: { status: "QUITADA", perdoado: Number(c.perdoadoValor), encerradaPeriodId: periodId },
      newValue: { status: "ABERTA", perdoado: 0, parcelaApagada: apagadoDe.get(c.id) ?? 0, periodId, motivo: porque },
    })),
    ...quitadasDepois.map((c) => ({
      action: "REABRIR_TIP_COBRANCA", entityId: c.id,
      previousValue: { status: "QUITADA", perdoado: Number(c.perdoadoValor), encerradaPeriodId: c.encerradaPeriodId },
      newValue: { status: "ABERTA", parcelaApagada: apagadoDe.get(c.id) ?? 0, periodId, motivo: porque },
    })),
  ]);
}
