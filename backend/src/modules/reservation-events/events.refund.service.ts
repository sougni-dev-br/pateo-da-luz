import { Prisma } from "@prisma/client";

import { prisma } from "../../config/database.js";
import type { Autor } from "../customers/customers.service.js";
import { ErroDeReserva } from "../reservations/reservations.errors.js";
import { dataDoDia, hojeEmSaoPaulo } from "../reservations/reservations.rules.js";
import { auditLog } from "../security/security-utils.js";
import { ANONIMIZADO, conferirVersao, EVENTO_MUDOU, reservaDoEvento, SEM_EVENTO } from "./events.load.js";
import { fichaDoEvento } from "./events.queries.js";
import type { Devolucao } from "./events.schema.js";

export const SO_SEM_COMPARECIMENTO = "Devolução só vale para evento em que o cliente não compareceu.";
const SEM_DEVOLUCAO = "Este evento não tem devolução registrada.";
const DATA_FUTURA = "A data da devolução não pode estar no futuro.";
export const ANTES_DO_EVENTO = "A data da devolução não pode ser anterior ao dia do evento.";

const emTexto = (v: Prisma.Decimal | number | null | undefined) => (v == null ? null : new Prisma.Decimal(v).toFixed(2));

/**
 * Devolução ao cliente que não compareceu. Registrada, o evento sai da receita contratada.
 * É só um registro: nada vai ao Caixa nem ao DRE. A observação é texto livre e fica fora da auditoria.
 */
export async function registrarDevolucao(reservationId: string, { updatedAt, refund }: Devolucao, autor: Autor) {
  const reserva = await reservaDoEvento(reservationId);
  const evento = await prisma.reservationEvent.findUnique({ where: { reservationId } });
  if (!evento) throw new ErroDeReserva(404, SEM_EVENTO);
  conferirVersao(evento, updatedAt);
  if (reserva.customer.anonymizedAt) throw new ErroDeReserva(409, ANONIMIZADO);
  if (reserva.status !== "NO_SHOW") throw new ErroDeReserva(409, SO_SEM_COMPARECIMENTO);
  if (refund && refund.date > hojeEmSaoPaulo()) throw new ErroDeReserva(400, DATA_FUTURA);
  if (refund && dataDoDia(refund.date) < reserva.date) throw new ErroDeReserva(400, ANTES_DO_EVENTO);
  if (!refund && !evento.refundDate) throw new ErroDeReserva(409, SEM_DEVOLUCAO);

  const campos = refund
    ? { refundDate: dataDoDia(refund.date), refundAmount: refund.amount, refundNotes: refund.notes }
    : { refundDate: null, refundAmount: null, refundNotes: null };
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.reservationEvent.updateMany({
      where: { id: evento.id, updatedAt: evento.updatedAt, reservation: { status: "NO_SHOW", customer: { anonymizedAt: null } } },
      data: { ...campos, updatedAt: new Date() },
    });
    if (count === 0) throw new ErroDeReserva(409, EVENTO_MUDOU);
    await auditLog({
      ...autor, action: refund ? "SET_EVENT_REFUND" : "REMOVE_EVENT_REFUND", entity: "ReservationEvent", entityId: evento.id,
      previousValue: { refundAmount: emTexto(evento.refundAmount) }, newValue: { refundAmount: emTexto(refund?.amount) },
    }, tx);
  });
  return fichaDoEvento(reservationId, true);
}
