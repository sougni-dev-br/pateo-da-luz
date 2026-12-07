import { prisma } from "../../config/database.js";
import { ANONIMIZADA, ErroDeReserva, NAO_ENCONTRADA } from "../reservations/reservations.errors.js";

export const SEM_EVENTO = "Esta reserva ainda não tem orçamento de evento.";
export const EVENTO_MUDOU = "Este evento foi alterado por outra pessoa. Atualize a tela e tente de novo.";
export const EVENTO_PERDIDO = "Evento perdido não é alterado. Para reabrir, desfaça o cancelamento da reserva.";
export const ANONIMIZADO = ANONIMIZADA;
export const PARCELA_MUDOU = "Esta parcela foi alterada por outra pessoa. Atualize a tela e tente de novo.";

export async function reservaDoEvento(reservationId: string) {
  const reserva = await prisma.reservation.findUnique({ where: { id: reservationId }, include: { type: true, customer: true, area: true } });
  if (!reserva) throw new ErroDeReserva(404, NAO_ENCONTRADA);
  return reserva;
}

export async function eventoDaReserva(reservationId: string) {
  const evento = await prisma.reservationEvent.findUnique({
    where: { reservationId },
    include: {
      items: { orderBy: { sortOrder: "asc" } },
      schedule: { orderBy: { sortOrder: "asc" } },
      statusHistory: { orderBy: { createdAt: "desc" } },
    },
  });
  if (!evento) throw new ErroDeReserva(404, SEM_EVENTO);
  return evento;
}

export function conferirAberto(reserva: { customer: { anonymizedAt: Date | null } }, evento: { commercialStatus: string }) {
  if (reserva.customer.anonymizedAt) throw new ErroDeReserva(409, ANONIMIZADO);
  if (evento.commercialStatus === "PERDIDO") throw new ErroDeReserva(409, EVENTO_PERDIDO);
}

export function conferirVersao(evento: { updatedAt: Date }, updatedAt: string | null) {
  if (updatedAt === null || Date.parse(updatedAt) !== evento.updatedAt.getTime()) throw new ErroDeReserva(409, EVENTO_MUDOU);
}
