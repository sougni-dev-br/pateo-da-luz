// Fechar e reabrir o período da gorjeta.

import crypto from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../../config/database.js";
import { round2 } from "./vt-calc.js";
import { motivoParaNaoRetirar, saldoReserva, travarFundo } from "./tip-historico.service.js";
import { registrarFechamento, registrarReabertura } from "./tip-fechamento.service.js";
import { parseHoras } from "./hora-extra.js";
import { computeTipCommission } from "./tip-commission.service.js";
import { rotuloDaParcela, saldoDaCobranca } from "./tip-cobranca.js";
import type { TipComputation } from "./tip-commission.types.js";

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

// Cobrança errada: a parcela calculada vira vale gravado; zerou o saldo (ou a pessoa saiu e
// o resto foi perdoado), a cobrança fica quitada por este período. As cobranças ficam travadas
// (FOR UPDATE) e o saldo é conferido de novo: corrigida ou cancelada no meio, o fechamento para.
async function gravarParcelasDeCobranca(tx: Tx, comp: TipComputation, usuario: { id: string; name: string }) {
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
  for (const pc of comp.parcelasCobranca) {
    const c = atuais.find((x) => x.id === pc.cobrancaId);
    const saldo = c ? saldoDaCobranca({
      valorTotal: Number(c.valorTotal), perdoado: Number(c.perdoadoValor),
      jaDescontado: round2(c.parcelas.reduce((a, v) => a + Number(v.amount), 0)),
    }) : 0;
    if (c?.status !== "ABERTA" || Math.abs(saldo - pc.saldoAntes) > 0.005) {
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
    if (pc.saldoDepois <= 0) {
      await tx.tipCobrancaErrada.update({
        where: { id: pc.cobrancaId },
        data: { status: "QUITADA", perdoadoValor: round2(Number(c.perdoadoValor) + pc.perdoar), encerradaPeriodId: comp.periodId!, updatedById: usuario.id, updatedAt: new Date() },
      });
    }
  }
}

// Reabrir: as parcelas deste período deixam de existir e o que ele quitou volta a ficar aberto.
// Quitada por um período posterior também volta (a parcela desfeita vira saldo a cobrar). A
// parcela de cobrança cancelada ou perdoada na saída depois fica gravada: o desconto já
// aconteceu, e apagá-la devolveria o dinheiro sem registro (para devolver, lança-se um crédito).
async function desfazerParcelasDeCobranca(tx: Tx, periodId: string) {
  const parcelas = await tx.tipVale.findMany({
    where: { cobrancaId: { not: null }, participant: { periodId } },
    select: { id: true, cobranca: { select: { id: true, status: true, perdoadoValor: true, encerradaPeriodId: true } } },
  });
  const fica = (c: { status: string; perdoadoValor: unknown; encerradaPeriodId: string | null }) => c.encerradaPeriodId !== periodId
    && (c.status === "CANCELADA" || (c.status === "QUITADA" && Number(c.perdoadoValor) > 0));
  const apagar = parcelas.filter((p) => p.cobranca && !fica(p.cobranca));
  if (apagar.length) await tx.tipVale.deleteMany({ where: { id: { in: apagar.map((p) => p.id) } } });
  await tx.tipCobrancaErrada.updateMany({
    where: { encerradaPeriodId: periodId, status: "QUITADA" },
    data: { status: "ABERTA", perdoadoValor: 0, encerradaPeriodId: null },
  });
  const quitadasDepois = [...new Set(apagar
    .filter((p) => p.cobranca!.status === "QUITADA" && p.cobranca!.encerradaPeriodId !== periodId)
    .map((p) => p.cobranca!.id))];
  if (quitadasDepois.length) {
    await tx.tipCobrancaErrada.updateMany({ where: { id: { in: quitadasDepois } }, data: { status: "ABERTA", encerradaPeriodId: null } });
  }
}

// ─── Fechar: recalcula, grava os valores e trava ─────────────────────────────
// Grava também as ocorrências e o serviço da rescisão que vieram da Escala e do
// faturamento, para o período fechado não mudar se essas fontes mudarem depois.
export async function closeTipPeriod(year: number, month: number, usuario: { id: string; name: string }) {
  const userId = usuario.id;
  // Com os dados pessoais: o retrato do fechamento guarda o adiantamento salarial.
  // Nada deste cálculo volta ao navegador (a resposta é recalculada no fim).
  const comp = await computeTipCommission(year, month, { incluirDadosPessoais: true });
  if (!comp.periodId) throw new Error("Período não encontrado.");
  // Fechar de novo um período fechado apagaria as parcelas gravadas (o cálculo fechado não as refaz).
  if (comp.status === "CLOSED") throw new Error("O período já está fechado. Recarregue a tela.");
  if (!comp.check.ok) {
    throw new Error(comp.pendencias[0] ?? "As cotas fixas passam do líquido do período.");
  }

  await prisma.$transaction(async (tx) => {
    for (const p of comp.participants) {
      if (!p.participantId) continue;
      await tx.tipParticipant.update({
        where: { id: p.participantId },
        data: {
          points: p.kind === "PONTOS" ? p.points : null,
          rateioAmount: p.rateioAmount,
          valesTotal: p.valesTotal,
          netCommission: p.netCommission,
          salarioProporcional: p.salarioProporcional,
          totalAPagar: p.totalAPagar,
          faltas: p.faltas,
          atestados: p.atestados,
          ferias: p.ferias,
          // As horas que vieram do Ponto (nada digitado) ficam gravadas: o fechado mostra de onde saiu o valor.
          ...(p.horaExtra == null && p.horaExtraPonto && parseHoras(p.horaExtraPonto)! > 0 ? { horaExtra: p.horaExtraPonto } : {}),
          ...(p.adicionalNoturno == null && p.adicionalNoturnoPonto && parseHoras(p.adicionalNoturnoPonto)! > 0 ? { adicionalNoturno: p.adicionalNoturnoPonto } : {}),
          rescisaoServicoBruto: p.rescisaoServicoBruto,
          functionName: p.functionName,
        },
      });
    }
    await gravarParcelasDeCobranca(tx, comp, usuario);
    // Fundo de reserva: o que o fechamento guarda. Refazer um fechamento troca os lançamentos dele.
    await travarFundo(tx);
    const anteriores = await tx.tipReserveMovement.findMany({
      where: { periodId: comp.periodId!, type: { in: ["FECHAMENTO_RESERVA", "FECHAMENTO_SALDO"] } }, select: { amount: true },
    });
    // Só o destino FUNDO manda o saldo para o fundo; LIVRE o deixa no período.
    const saldoAoFundo = comp.saldoAoFundo;
    const retirada = round2(anteriores.reduce((a, m) => a + Number(m.amount), 0) - comp.composicao.reserva.valor - saldoAoFundo);
    const bloqueio = motivoParaNaoRetirar(await saldoReserva(tx), retirada, `${String(month).padStart(2, "0")}/${year}`);
    if (bloqueio) throw new Error(bloqueio);
    await tx.tipReserveMovement.deleteMany({ where: { periodId: comp.periodId!, type: { in: ["FECHAMENTO_RESERVA", "FECHAMENTO_SALDO"] } } });
    const dataFechamento = new Date(comp.periodEnd);
    const rotulo = `${String(month).padStart(2, "0")}/${year}`;
    if (comp.composicao.reserva.valor > 0) {
      await tx.tipReserveMovement.create({
        data: {
          id: crypto.randomUUID(), date: dataFechamento, type: "FECHAMENTO_RESERVA", amount: comp.composicao.reserva.valor,
          periodId: comp.periodId!, notes: `Reserva de ${rotulo}: ${comp.reservaPontos} pontos × ${comp.pointValue.toFixed(2)}`, createdById: userId,
        },
      });
    }
    if (saldoAoFundo > 0.005) {
      await tx.tipReserveMovement.create({
        data: {
          id: crypto.randomUUID(), date: dataFechamento, type: "FECHAMENTO_SALDO", amount: comp.saldo,
          periodId: comp.periodId!, notes: `Saldo não distribuído de ${rotulo}`, createdById: userId,
        },
      });
    }
    await tx.tipPeriod.update({
      where: { id: comp.periodId! },
      data: {
        netPool: comp.netPool, pointValue: comp.pointValue, saldoRetido: Math.max(0, comp.saldo),
        status: "CLOSED", closedAt: new Date(), updatedById: userId,
      },
    });
    // Registro permanente deste fechamento (retrato + hash), na mesma transação.
    const lancadas = await tx.tipReserveMovement.findMany({
      where: { periodId: comp.periodId!, type: { in: ["FECHAMENTO_RESERVA", "FECHAMENTO_SALDO"] } },
      select: { type: true, amount: true, notes: true },
    });
    await registrarFechamento(tx, comp, usuario, await saldoReserva(tx),
      lancadas.map((l) => ({ type: l.type, amount: Number(l.amount), notes: l.notes })));
  });

  return computeTipCommission(year, month);
}

// ─── Reabrir: destrava um período fechado para correções ─────────────────────
export async function reopenTipPeriod(year: number, month: number, usuario: { id: string; name: string }, motivo: string) {
  const userId = usuario.id;
  const texto = motivo.trim();
  if (texto.length < 10) throw new Error("Informe o motivo da reabertura (pelo menos 10 caracteres). Ele fica gravado no registro do fechamento.");
  const period = await prisma.tipPeriod.findUnique({
    where: { competenceYear_competenceMonth: { competenceYear: year, competenceMonth: month } },
  });
  if (!period) throw new Error("Período não encontrado.");
  if (period.status !== "CLOSED") throw new Error("O período não está fechado.");
  // Reabrir desmarca o envio e o OK (abaixo). Com títulos da folha ainda em aberto é permitido
  // (decisão do dono, 08/10/2026: corrigir a apuração depois de liberar acontece): ao fechar de
  // novo, os acertos são relançados e o total dos títulos acompanha. Com título já PAGO, não:
  // mudaria salário já pago — estorne a baixa antes.
  const pagos = await prisma.folhaLote.count({ where: { competenceYear: year, competenceMonth: month, status: "PAGO" } });
  if (pagos > 0) {
    throw new Error("Há título da folha desta competência já pago: reabrir mudaria salário já pago. Estorne a baixa no Contas a Pagar antes de reabrir (ou use 'Trocar extrato' se só o extrato mudou).");
  }

  await prisma.$transaction(async (tx) => {
    await travarFundo(tx);
    const guardado = await tx.tipReserveMovement.findMany({
      where: { periodId: period.id, type: { in: ["FECHAMENTO_RESERVA", "FECHAMENTO_SALDO"] } }, select: { amount: true },
    });
    const retirada = round2(guardado.reduce((a, m) => a + Number(m.amount), 0));
    const bloqueio = motivoParaNaoRetirar(await saldoReserva(tx), retirada, `${String(month).padStart(2, "0")}/${year}`);
    if (bloqueio) throw new Error(bloqueio);
    await tx.tipReserveMovement.deleteMany({ where: { periodId: period.id, type: { in: ["FECHAMENTO_RESERVA", "FECHAMENTO_SALDO"] } } });
    await registrarReabertura(tx, period.id, usuario, texto);
    await desfazerParcelasDeCobranca(tx, period.id);
    // Reabrir pode mudar valores já enviados: as etapas marcadas (envio, OK, folha
    // paga) são desmarcadas e a conferência tem de ser refeita.
    const etapas = await tx.tipPeriodEtapa.findMany({ where: { periodId: period.id }, orderBy: { em: "asc" } });
    const ultima = new Map<string, string>();
    for (const e of etapas) ultima.set(e.etapa, e.acao);
    for (const [etapa, acao] of ultima) {
      if (acao !== "MARCOU") continue;
      await tx.tipPeriodEtapa.create({
        data: {
          id: crypto.randomUUID(), periodId: period.id, etapa, acao: "DESMARCOU",
          obs: `Período reaberto: ${texto}`.slice(0, 300), porId: usuario.id, por: usuario.name,
        },
      });
    }
    await tx.tipPeriod.update({
      where: { competenceYear_competenceMonth: { competenceYear: year, competenceMonth: month } },
      data: { status: "OPEN", closedAt: null, updatedById: userId },
    });
  });

  return computeTipCommission(year, month);
}

