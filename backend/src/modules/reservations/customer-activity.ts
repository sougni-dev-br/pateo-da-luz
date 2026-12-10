import type { Prisma, ReservationShift } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { porPessoa, somar } from "./reservations.consumption.js";
import { diaDe, totalPrevisto, type Status } from "./reservations.rules.js";

// Histórico e números de um cliente, sempre calculados a partir das reservas.

const NO_HISTORICO = 50;
const VISITAS: Status[] = ["CHEGOU", "CONCLUIDA"];

export type ReservaDoCliente = {
  id: string; code: string; date: Date; shift: ReservationShift; status: Status;
  adults: number; childrenPaid: number; childrenFree: number; actualPeople: number | null;
  type: { name: string }; consumptionItems: Array<{ subtotal: Prisma.Decimal }>;
};

const consumido = (r: ReservaDoCliente) => somar(r.consumptionItems.map((i) => i.subtotal));

export function resumoDoCliente(reservas: ReservaDoCliente[]) {
  const visitas = reservas.filter((r) => VISITAS.includes(r.status));
  const dias = visitas.map((r) => diaDe(r.date)).sort();
  // O ticket por pessoa só considera visitas com consumo: mesa sem lançamento puxaria a média para baixo.
  const comConsumo = visitas.filter((r) => r.consumptionItems.length > 0);
  const total = somar(comConsumo.map(consumido));
  const pessoas = comConsumo.reduce((soma, r) => soma + (r.actualPeople ?? totalPrevisto(r)), 0);
  return {
    reservations: reservas.length,
    visits: visitas.length,
    noShows: reservas.filter((r) => r.status === "NO_SHOW").length,
    firstVisit: dias[0] ?? null,
    lastVisit: dias.at(-1) ?? null,
    totalConsumed: total.toNumber(),
    ticketPerPerson: porPessoa(total, pessoas),
  };
}

const paraHistorico = (r: ReservaDoCliente) => ({
  id: r.id, code: r.code, date: diaDe(r.date), shift: r.shift, status: r.status, typeName: r.type.name,
  people: r.actualPeople ?? totalPrevisto(r),
  total: r.consumptionItems.length ? consumido(r).toNumber() : null,
});

export async function atividadeDoCliente(customerId: string) {
  const reservas = await prisma.reservation.findMany({
    where: { customerId },
    select: {
      id: true, code: true, date: true, shift: true, status: true, adults: true, childrenPaid: true, childrenFree: true, actualPeople: true,
      type: { select: { name: true } }, consumptionItems: { select: { subtotal: true } },
    },
    orderBy: [{ date: "desc" }, { code: "desc" }],
  });
  return { summary: resumoDoCliente(reservas), history: reservas.slice(0, NO_HISTORICO).map(paraHistorico) };
}
