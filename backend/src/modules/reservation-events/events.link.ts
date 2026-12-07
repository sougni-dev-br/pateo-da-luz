import type { Prisma, ReservationEvent } from "@prisma/client";

import { prisma } from "../../config/database.js";
import type { Autor } from "../customers/customers.service.js";
import { ErroDeReserva } from "../reservations/reservations.errors.js";
import type { Status } from "../reservations/reservations.rules.js";
import { auditLog } from "../security/security-utils.js";
import { EVENTO_MUDOU } from "./events.load.js";
import { ROTULO_DO_MOTIVO, type Etapa, type MotivoDePerda } from "./events.rules.js";

// O que a reserva e o evento fazem um com o outro, sempre na mesma transação.

export type Junto = (tx: Prisma.TransactionClient) => Promise<void>;
type Perda = { lostReason: MotivoDePerda; lostNotes: string | null } | { lostReason: null; lostNotes: null };

export async function moverEvento(tx: Prisma.TransactionClient, evento: ReservationEvent, para: Etapa, perda: Perda, autor: Autor) {
  const { id, commercialStatus: de, updatedAt } = evento;
  const { count } = await tx.reservationEvent.updateMany({
    where: { id, commercialStatus: de, updatedAt },
    data: { commercialStatus: para, ...perda, updatedAt: new Date() },
  });
  if (count === 0) throw new ErroDeReserva(409, EVENTO_MUDOU);
  // O motivo da perda fica no histórico: reabrir o evento limpa os campos atuais, não o que aconteceu.
  const reason = perda.lostReason ? [ROTULO_DO_MOTIVO[perda.lostReason], perda.lostNotes].filter(Boolean).join(": ") : null;
  await tx.reservationEventStatusHistory.create({ data: { eventId: id, fromStatus: de, toStatus: para, reason, userId: autor.userId } });
  await auditLog({
    ...autor, action: "CHANGE_EVENT_STATUS", entity: "ReservationEvent", entityId: id,
    previousValue: { status: de }, newValue: { status: para, lostReason: perda.lostReason },
  }, tx);
}

/** Cancelar a reserva de um evento em aberto é perder o evento: pede o motivo e a permissão de eventos. */
export async function perdaAoCancelar(
  reservationId: string, lostReason: MotivoDePerda | undefined, notes: string | null, autor: Autor, podeEditarEvento: () => Promise<boolean>,
): Promise<Junto | undefined> {
  const evento = await prisma.reservationEvent.findUnique({ where: { reservationId } });
  if (!evento || evento.commercialStatus === "PERDIDO") return undefined;
  if (!lostReason) throw new ErroDeReserva(400, "Esta reserva tem um evento: informe o motivo da perda.");
  if (!(await podeEditarEvento())) throw new ErroDeReserva(403, "Cancelar esta reserva dá o evento como perdido: é preciso poder editar Eventos.");
  return (tx) => moverEvento(tx, evento, "PERDIDO", { lostReason, lostNotes: notes }, autor);
}

/**
 * Desfazer o não comparecimento trava a linha do evento na mesma transação: uma devolução gravada
 * entre a leitura e a gravação da reserva faz o desfazer falhar, em vez de deixar devolução em reserva ativa.
 */
const semDevolucaoNaGravacao = (id: string, updatedAt: Date): Junto => async (tx) => {
  const { count } = await tx.reservationEvent.updateMany({ where: { id, updatedAt, refundDate: null }, data: { updatedAt: new Date() } });
  if (count === 0) throw new ErroDeReserva(409, EVENTO_MUDOU);
};

/** A etapa que o desfazer na reserva invalida. */
const INVALIDADA: Partial<Record<Status, Etapa>> = { CANCELADA: "PERDIDO", NO_SHOW: "PERDIDO", CHEGOU: "REALIZADO" };

/** Desfazer cancelamento, não comparecimento ou chegada devolve o evento à etapa em que estava. */
export async function reaberturaAoDesfazer(reservationId: string, de: Status, autor: Autor, podeEditarEvento: () => Promise<boolean>): Promise<Junto | undefined> {
  const invalidada = INVALIDADA[de];
  if (!invalidada) return undefined;
  const evento = await prisma.reservationEvent.findUnique({ where: { reservationId } });
  // Quem veio não recebe devolução: a devolução registrada sai antes, pela ficha do evento.
  if (de === "NO_SHOW" && evento?.refundDate) {
    throw new ErroDeReserva(409, "Este evento tem devolução registrada: remova a devolução na ficha do evento antes de desfazer o não comparecimento.");
  }
  const trava = de === "NO_SHOW" && evento ? semDevolucaoNaGravacao(evento.id, evento.updatedAt) : undefined;
  // Na troca de etapa, moverEvento já confere a versão do evento: a devolução a teria mudado.
  if (!evento || evento.commercialStatus !== invalidada) return trava;
  if (!(await podeEditarEvento())) throw new ErroDeReserva(403, "Desfazer aqui muda a etapa do evento: é preciso poder editar Eventos.");
  const [ultima] = await prisma.reservationEventStatusHistory.findMany({
    where: { eventId: evento.id, toStatus: invalidada }, orderBy: { createdAt: "desc" }, take: 1,
  });
  return (tx) => moverEvento(tx, evento, ultima?.fromStatus ?? "ORCAMENTO", { lostReason: null, lostNotes: null }, autor);
}
