import { prisma } from "../../config/database.js";
import type { Autor } from "../customers/customers.service.js";
import { ErroDeReserva, MUDOU_NO_CAMINHO } from "../reservations/reservations.errors.js";
import type { Status } from "../reservations/reservations.rules.js";
import { auditLog } from "../security/security-utils.js";
import { moverEvento } from "./events.link.js";
import { ANONIMIZADO, conferirVersao, eventoDaReserva, reservaDoEvento } from "./events.load.js";
import { fichaDoEvento } from "./events.queries.js";
import { erroDeEtapa, ROTULO_DO_MOTIVO } from "./events.rules.js";
import type { MudancaDeEtapa } from "./events.schema.js";
import type { Valores } from "./events.service.js";

const AINDA_NAO_CHEGOU: Status[] = ["PRE_RESERVA", "CONFIRMADA"];

export async function mudarEtapa(
  reservationId: string, { updatedAt, status, lostReason, notes }: MudancaDeEtapa, autor: Autor, valores: Valores, podeEditarReserva: () => Promise<boolean>,
) {
  const reserva = await reservaDoEvento(reservationId);
  const evento = await eventoDaReserva(reservationId);
  if (reserva.customer.anonymizedAt) throw new ErroDeReserva(409, ANONIMIZADO);
  conferirVersao(evento, updatedAt);
  const erro = erroDeEtapa(evento.commercialStatus, status, reserva.status);
  if (erro) throw new ErroDeReserva(409, erro);
  const cancela = status === "PERDIDO" && AINDA_NAO_CHEGOU.includes(reserva.status);
  if (cancela && !(await podeEditarReserva())) throw new ErroDeReserva(403, "Evento perdido cancela a reserva: é preciso poder editar Reservas.");
  const motivo = cancela ? notes || `Evento perdido: ${ROTULO_DO_MOTIVO[lostReason!]}` : null;

  await prisma.$transaction(async (tx) => {
    // A reserva muda de versão em toda troca de etapa: check-in desfeito ou cancelamento simultâneo recebem 409.
    const { count } = await tx.reservation.updateMany({
      where: { id: reservationId, status: reserva.status, updatedAt: reserva.updatedAt, customer: { anonymizedAt: null } },
      data: cancela ? { status: "CANCELADA", cancelReason: motivo } : { updatedAt: new Date() },
    });
    if (count === 0) throw new ErroDeReserva(409, MUDOU_NO_CAMINHO);
    if (cancela) {
      await tx.reservationStatusHistory.create({ data: { reservationId, fromStatus: reserva.status, toStatus: "CANCELADA", reason: motivo, userId: autor.userId } });
      await auditLog({ ...autor, action: "CHANGE_RESERVATION_STATUS", entity: "Reservation", entityId: reservationId, previousValue: { status: reserva.status }, newValue: { status: "CANCELADA" } }, tx);
    }
    const perda = status === "PERDIDO" ? { lostReason: lostReason!, lostNotes: notes } : { lostReason: null, lostNotes: null };
    await moverEvento(tx, evento, status, perda, autor);
  });
  return fichaDoEvento(reservationId, valores.ver);
}
