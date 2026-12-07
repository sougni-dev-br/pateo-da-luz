import { prisma } from "../../config/database.js";
import { indicadoresDeEventos, type ReservaComEvento } from "../reservation-events/events.indicators.js";
import { indicadoresDeReservas, type ReservaDosIndicadores } from "./indicators.js";
import { dataDoDia, diaDe, hojeEmSaoPaulo } from "./reservations.rules.js";
import type { Periodo } from "./reservations.schema.js";

function mesCorrente() {
  const [ano, mes] = hojeEmSaoPaulo().split("-").map(Number);
  // Dia 0 do mês seguinte é o último dia deste.
  return { from: diaDe(new Date(Date.UTC(ano, mes - 1, 1))), to: diaDe(new Date(Date.UTC(ano, mes, 0))) };
}

export type Alcance = { eventos: boolean; valores: boolean };

const PRECOS = { pricePerPerson: true, discountAmount: true, minGuests: true, finalGuests: true, items: { select: { quantity: true, unitPrice: true } } } as const;

/** O que a pessoa não pode ver nem é lido do banco. */
const campos = ({ eventos, valores }: Alcance) => ({
  date: true, status: true, adults: true, childrenPaid: true, childrenFree: true, courtesyPeople: true, actualPeople: true, channel: true,
  type: { select: { id: true, name: true } },
  customer: { select: { source: { select: { id: true, name: true } } } },
  consumptionItems: { select: { subtotal: true } },
  ...(eventos ? { event: { select: { commercialStatus: true, lostReason: true, refundDate: true, ...(valores ? PRECOS : {}) } } } : {}),
});

export async function indicadores({ from, to }: Periodo, alcance: Alcance) {
  const periodo = from && to ? { from, to } : mesCorrente();
  const reservas = await prisma.reservation.findMany({
    where: { date: { gte: dataDoDia(periodo.from), lte: dataDoDia(periodo.to) } },
    select: campos(alcance),
  });
  return {
    ...periodo,
    canSeeEvents: alcance.eventos,
    canSeeValues: alcance.valores,
    ...indicadoresDeReservas(reservas as unknown as ReservaDosIndicadores[]),
    events: alcance.eventos ? indicadoresDeEventos(reservas as unknown as ReservaComEvento[], alcance.valores) : null,
  };
}
