import type { Prisma, Reservation } from "@prisma/client";

import { prisma } from "../../config/database.js";
import type { Autor } from "../customers/customers.service.js";
import { perdaAoCancelar, reaberturaAoDesfazer, type Junto } from "../reservation-events/events.link.js";
import { auditLog } from "../security/security-utils.js";
import { ANONIMIZADA, ErroDeReserva, MUDOU_NO_CAMINHO, NAO_ENCONTRADA } from "./reservations.errors.js";
import { fichaDaReserva } from "./reservations.queries.js";
import { DESFAZER, diaDe, erroDeTransicao, hojeEmSaoPaulo, totalPrevisto, type Status } from "./reservations.rules.js";
import type { CheckIn, Desfazer, MudancaDeStatus } from "./reservations.schema.js";

/** Relógio do celular pode estar um pouco adiantado. */
const FOLGA_DO_RELOGIO_MS = 5 * 60_000;

async function buscar(id: string) {
  const reserva = await prisma.reservation.findUnique({ where: { id }, include: { customer: { select: { anonymizedAt: true } } } });
  if (!reserva) throw new ErroDeReserva(404, NAO_ENCONTRADA);
  // Motivo de status é texto livre: depois de anonimizada, a reserva não recebe mais nada.
  if (reserva.customer.anonymizedAt) throw new ErroDeReserva(409, ANONIMIZADA);
  return reserva;
}

function conferirTransicao(reserva: Reservation, para: Status) {
  const erro = erroDeTransicao(reserva.status, para, diaDe(reserva.date), hojeEmSaoPaulo());
  if (erro) throw new ErroDeReserva(409, erro);
}

type Mudanca = { data: Prisma.ReservationUncheckedUpdateManyInput & { status: Status }; reason?: string | null; action: string; junto?: Junto };

/** Status e histórico mudam juntos, e só se a reserva ainda for a que foi conferida (status, data, pessoas). */
async function aplicar(reserva: Reservation, { data, reason = null, action, junto }: Mudanca, autor: Autor) {
  const { id, status: de, updatedAt } = reserva;
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.reservation.updateMany({ where: { id, status: de, updatedAt, customer: { anonymizedAt: null } }, data });
    if (count === 0) throw new ErroDeReserva(409, MUDOU_NO_CAMINHO);
    await tx.reservationStatusHistory.create({ data: { reservationId: id, fromStatus: de, toStatus: data.status, reason, userId: autor.userId } });
    // O motivo é texto livre: fica no histórico da reserva, não na auditoria.
    await auditLog({ ...autor, action, entity: "Reservation", entityId: id, previousValue: { status: de }, newValue: { status: data.status } }, tx);
    await junto?.(tx);
  });
  return fichaDaReserva(id);
}

export async function mudarStatus(id: string, { status, reason, lostReason }: MudancaDeStatus, autor: Autor, podeEditarEvento: () => Promise<boolean>) {
  const reserva = await buscar(id);
  conferirTransicao(reserva, status);
  const junto = status === "CANCELADA" ? await perdaAoCancelar(id, lostReason, reason || null, autor, podeEditarEvento) : undefined;
  const data = {
    status,
    ...(status === "CONFIRMADA" ? { confirmedById: autor.userId, confirmedAt: new Date() } : {}),
    ...(status === "CANCELADA" ? { cancelReason: reason } : {}),
  };
  return aplicar(reserva, { data, reason: reason || null, action: "CHANGE_RESERVATION_STATUS", junto }, autor);
}

export async function fazerCheckIn(id: string, pedido: CheckIn, autor: Autor) {
  const reserva = await buscar(id);
  conferirTransicao(reserva, "CHEGOU");
  const agora = new Date();
  const chegada = pedido.arrivedAt ? new Date(pedido.arrivedAt) : agora;
  if (chegada.getTime() > agora.getTime() + FOLGA_DO_RELOGIO_MS || hojeEmSaoPaulo(chegada) < diaDe(reserva.date)) {
    throw new ErroDeReserva(400, "A hora de chegada precisa estar entre o dia da reserva e agora.");
  }
  const data = { status: "CHEGOU" as const, arrivedAt: chegada, actualPeople: pedido.actualPeople ?? totalPrevisto(reserva) };
  return aplicar(reserva, { data, action: "CHECK_IN_RESERVATION" }, autor);
}

function dadosAoDesfazer(reserva: Reservation, para: Status, autor: Autor) {
  if (reserva.status === "CANCELADA") return { status: para, cancelReason: null, confirmedById: null, confirmedAt: null };
  // Quem volta para "confirmada" sem nunca ter passado por ela fica com quem corrigiu como confirmador.
  const confirmacao = para === "CONFIRMADA" && !reserva.confirmedAt ? { confirmedById: autor.userId, confirmedAt: new Date() } : {};
  const chegada = reserva.status === "CHEGOU" ? { arrivedAt: null, actualPeople: null } : {};
  return { status: para, ...chegada, ...confirmacao };
}

/** Desfazer a chegada deixaria consumo (ou a referência do PDV) numa reserva que "não chegou". */
async function conferirSemConsumo({ id: reservationId, pdvSaleRef }: Reservation) {
  const [itens, pagamentos] = await Promise.all([
    prisma.reservationConsumptionItem.count({ where: { reservationId } }),
    prisma.reservationPayment.count({ where: { reservationId } }),
  ]);
  if (itens + pagamentos > 0 || pdvSaleRef) throw new ErroDeReserva(409, "Apague o consumo lançado antes de desfazer a chegada.");
}

export async function desfazerStatus(id: string, { from, reason }: Desfazer, autor: Autor, podeEditarEvento: () => Promise<boolean>) {
  const reserva = await buscar(id);
  // `from` é o status que a tela mostrava: um segundo toque não volta dois passos.
  if (reserva.status !== from) throw new ErroDeReserva(409, MUDOU_NO_CAMINHO);
  const para = DESFAZER[from];
  if (!para) throw new ErroDeReserva(409, "Não há o que desfazer nesta reserva.");
  if (from === "CHEGOU") await conferirSemConsumo(reserva);
  const junto = await reaberturaAoDesfazer(id, from, autor, podeEditarEvento);
  return aplicar(reserva, { data: dadosAoDesfazer(reserva, para, autor), reason, action: "UNDO_RESERVATION_STATUS", junto }, autor);
}
