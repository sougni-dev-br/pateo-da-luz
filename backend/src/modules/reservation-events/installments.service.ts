import { Prisma, type ReservationEventInstallment } from "@prisma/client";

import { prisma } from "../../config/database.js";
import type { Autor } from "../customers/customers.service.js";
import { conferirUsados, FORMA, formasDePagamento, recebeDaMesa } from "../reservations/reservations.consumption.service.js";
import { conferirSinalSoNoEvento, sinalComoParcela, sinalParaTela, travarReservaSemSinal } from "../reservations/reservations.deposit.js";
import { ErroDeReserva } from "../reservations/reservations.errors.js";
import { dataDoDia, diaDe, hojeEmSaoPaulo } from "../reservations/reservations.rules.js";
import { auditLog } from "../security/security-utils.js";
import { conferirAberto, conferirVersao, EVENTO_MUDOU, EVENTO_PERDIDO, eventoDaReserva, PARCELA_MUDOU, reservaDoEvento } from "./events.load.js";
import { atrasada, resumoDasParcelas, totaisDoEvento } from "./events.rules.js";
import type { EdicaoDeParcela, NovaParcela, PagamentoDeParcela } from "./events.schema.js";

// Sinal e parcelas são SÓ REGISTRO: nada daqui vira título em Contas a Receber, Caixa ou DRE.

const NAO_ENCONTRADA = "Parcela não encontrada.";

export async function listarParcelas(reservationId: string) {
  const reserva = await reservaDoEvento(reservationId);
  const evento = await eventoDaReserva(reservationId);
  const [parcelas, paymentMethods] = await Promise.all([
    prisma.reservationEventInstallment.findMany({
      where: { eventId: evento.id }, include: { paymentMethod: { select: { name: true } } }, orderBy: { sequence: "asc" },
    }),
    formasDePagamento(),
  ]);
  const hoje = hojeEmSaoPaulo();
  return {
    eventUpdatedAt: evento.updatedAt,
    totals: resumoDasParcelas(totaisDoEvento({ ...evento, reservation: reserva }).total, [...sinalComoParcela(reserva), ...parcelas]),
    /** Sinal anotado na própria reserva: já entra nos totais. */
    reservationDeposit: sinalParaTela(reserva),
    paymentMethods,
    items: parcelas.map((p) => ({
      id: p.id, kind: p.kind, sequence: p.sequence, amount: p.amount.toNumber(), dueDate: diaDe(p.dueDate),
      paidDate: p.paidDate ? diaDe(p.paidDate) : null, status: p.status, overdue: atrasada(p, hoje),
      paymentMethodId: p.paymentMethodId, paymentMethodName: p.paymentMethod?.name ?? null, notes: p.notes, updatedAt: p.updatedAt,
    })),
  };
}

const paraAuditoria = (p: Pick<ReservationEventInstallment, "status" | "amount" | "dueDate" | "paidDate" | "paymentMethodId" | "kind">) => ({
  kind: p.kind, status: p.status, amount: new Prisma.Decimal(p.amount).toFixed(2), dueDate: diaDe(p.dueDate),
  paidDate: p.paidDate ? diaDe(p.paidDate) : null, paymentMethodId: p.paymentMethodId,
});

export async function lancarParcela(reservationId: string, { eventUpdatedAt, dueDate, ...dados }: NovaParcela, autor: Autor) {
  const reserva = await reservaDoEvento(reservationId);
  const evento = await eventoDaReserva(reservationId);
  conferirVersao(evento, eventUpdatedAt);
  conferirAberto(reserva, evento);
  conferirSinalSoNoEvento(reserva, dados.kind);
  try {
    await prisma.$transaction(async (tx) => {
      await travarReservaSemSinal(tx, reservationId, dados.kind);
      const { count } = await tx.reservationEvent.updateMany({
        where: { id: evento.id, updatedAt: new Date(eventUpdatedAt), commercialStatus: { not: "PERDIDO" } },
        data: { updatedAt: new Date() },
      });
      if (count === 0) throw new ErroDeReserva(409, EVENTO_MUDOU);
      const [ultima] = await tx.reservationEventInstallment.findMany({ where: { eventId: evento.id }, orderBy: { sequence: "desc" }, take: 1 });
      const nova = { ...dados, eventId: evento.id, sequence: (ultima?.sequence ?? 0) + 1, dueDate: dataDoDia(dueDate), createdById: autor.userId };
      await tx.reservationEventInstallment.create({ data: nova });
      await auditLog({
        ...autor, action: "CREATE_EVENT_INSTALLMENT", entity: "ReservationEvent", entityId: evento.id,
        newValue: { sequence: nova.sequence, kind: dados.kind, amount: new Prisma.Decimal(dados.amount).toFixed(2), dueDate },
      }, tx);
    });
  } catch (erro) {
    if (erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === "P2002") throw new ErroDeReserva(409, EVENTO_MUDOU);
    throw erro;
  }
  return listarParcelas(reservationId);
}

async function parcelaDoEvento(reservationId: string, installmentId: string, updatedAt: string) {
  const reserva = await reservaDoEvento(reservationId);
  const evento = await eventoDaReserva(reservationId);
  const parcela = await prisma.reservationEventInstallment.findUnique({ where: { id: installmentId } });
  if (!parcela || parcela.eventId !== evento.id) throw new ErroDeReserva(404, NAO_ENCONTRADA);
  // Antes das regras de situação: se outra pessoa mexeu, a saída é recarregar, não a regra.
  if (Date.parse(updatedAt) !== parcela.updatedAt.getTime()) throw new ErroDeReserva(409, PARCELA_MUDOU);
  return { reserva, evento, parcela };
}

type Troca = {
  atual: ReservationEventInstallment; updatedAt: string; action: string;
  data: Prisma.ReservationEventInstallmentUncheckedUpdateManyInput;
  /** Pagar e alterar não valem num evento perdido; estornar e cancelar valem. */
  exigeEventoAberto?: boolean;
  /** Conferência que trava a reserva antes do evento, na ordem das demais gravações. */
  antes?: (tx: Prisma.TransactionClient) => Promise<void>;
};

/** Só muda a parcela que ainda está como a tela leu: o segundo toque recebe 409. */
async function trocar({ atual, updatedAt, action, data, exigeEventoAberto, antes }: Troca, autor: Autor) {
  await prisma.$transaction(async (tx) => {
    await antes?.(tx);
    if (exigeEventoAberto) {
      // Escrever na linha do evento a trava: uma perda simultânea espera, e depois encontra a versão trocada.
      const evento = await tx.reservationEvent.updateMany({
        where: { id: atual.eventId, commercialStatus: { not: "PERDIDO" } }, data: { updatedAt: new Date() },
      });
      if (evento.count === 0) throw new ErroDeReserva(409, EVENTO_PERDIDO);
    }
    const { count } = await tx.reservationEventInstallment.updateMany({
      where: { id: atual.id, status: atual.status, updatedAt: new Date(updatedAt) }, data,
    });
    if (count === 0) throw new ErroDeReserva(409, PARCELA_MUDOU);
    await auditLog({
      ...autor, action, entity: "ReservationEventInstallment", entityId: atual.id,
      previousValue: paraAuditoria(atual), newValue: paraAuditoria({ ...atual, ...(data as Partial<ReservationEventInstallment>) }),
    }, tx);
  });
}

function exigirStatus(parcela: { status: string }, status: "PENDENTE" | "PAGO", mensagem: string) {
  if (parcela.status !== status) throw new ErroDeReserva(409, mensagem);
}

const SO_PENDENTE = "Só parcela pendente pode ser alterada. Se foi paga, estorne antes.";

export async function alterarParcela(reservationId: string, installmentId: string, { updatedAt, dueDate, ...dados }: EdicaoDeParcela, autor: Autor) {
  const { reserva, evento, parcela } = await parcelaDoEvento(reservationId, installmentId, updatedAt);
  conferirAberto(reserva, evento);
  exigirStatus(parcela, "PENDENTE", SO_PENDENTE);
  const viraSinal = parcela.kind !== "SINAL" && dados.kind === "SINAL";
  if (viraSinal) conferirSinalSoNoEvento(reserva, dados.kind);
  const data = { ...dados, dueDate: dataDoDia(dueDate) };
  const antes = viraSinal ? (tx: Prisma.TransactionClient) => travarReservaSemSinal(tx, reservationId, dados.kind) : undefined;
  await trocar({ atual: parcela, updatedAt, action: "UPDATE_EVENT_INSTALLMENT", data, exigeEventoAberto: true, antes }, autor);
  return listarParcelas(reservationId);
}

export async function pagarParcela(reservationId: string, installmentId: string, { updatedAt, paidDate, paymentMethodId }: PagamentoDeParcela, autor: Autor) {
  const { evento, parcela } = await parcelaDoEvento(reservationId, installmentId, updatedAt);
  if (evento.commercialStatus === "PERDIDO") throw new ErroDeReserva(409, EVENTO_PERDIDO);
  exigirStatus(parcela, "PENDENTE", "Esta parcela não está pendente.");
  if (paidDate > hojeEmSaoPaulo()) throw new ErroDeReserva(400, "A data do pagamento não pode ser futura.");
  if (paymentMethodId) {
    const formas = await prisma.paymentMethod.findMany({ where: { id: { in: [paymentMethodId] } }, select: FORMA });
    conferirUsados([paymentMethodId], formas, [], recebeDaMesa, "Forma de pagamento");
  }
  const data = { status: "PAGO" as const, paidDate: dataDoDia(paidDate), paymentMethodId };
  await trocar({ atual: parcela, updatedAt, action: "PAY_EVENT_INSTALLMENT", data, exigeEventoAberto: true }, autor);
  return listarParcelas(reservationId);
}

/** Estorno e cancelamento valem mesmo com o evento perdido: é a hora de acertar o que foi devolvido. */
export async function estornarParcela(reservationId: string, installmentId: string, updatedAt: string, autor: Autor) {
  const { parcela } = await parcelaDoEvento(reservationId, installmentId, updatedAt);
  exigirStatus(parcela, "PAGO", "Só parcela paga pode ser estornada.");
  const data = { status: "PENDENTE" as const, paidDate: null, paymentMethodId: null };
  await trocar({ atual: parcela, updatedAt, action: "REVERSE_EVENT_INSTALLMENT", data }, autor);
  return listarParcelas(reservationId);
}

export async function cancelarParcela(reservationId: string, installmentId: string, updatedAt: string, autor: Autor) {
  const { parcela } = await parcelaDoEvento(reservationId, installmentId, updatedAt);
  exigirStatus(parcela, "PENDENTE", "Só parcela pendente pode ser cancelada. Se foi paga, estorne antes.");
  // Parcela não é apagada: fica registrada como cancelada.
  await trocar({ atual: parcela, updatedAt, action: "CANCEL_EVENT_INSTALLMENT", data: { status: "CANCELADO" } }, autor);
  return listarParcelas(reservationId);
}
