import type { Prisma } from "@prisma/client";

import { porPessoa, somar } from "./reservations.consumption.js";
import { diaDe, STATUS, totalPrevisto, type Status } from "./reservations.rules.js";

// Contas dos indicadores de reservas. Visita = chegou ou concluída.

const VISITAS: Status[] = ["CHEGOU", "CONCLUIDA"];
const CASAS_DA_TAXA = 10_000;

export const taxa = (parte: number, todo: number) => (todo ? Math.round((parte / todo) * CASAS_DA_TAXA) / CASAS_DA_TAXA : null);

type Referencia = { id: string; name: string } | null;
export type ReservaDosIndicadores = {
  date: Date; status: Status; adults: number; childrenPaid: number; childrenFree: number; actualPeople: number | null;
  channel: string | null; type: { id: string; name: string }; customer: { source: Referencia };
  consumptionItems: Array<{ subtotal: Prisma.Decimal }>;
};

const contagem = (lista: ReservaDosIndicadores[]) => ({
  reservations: lista.length,
  visits: lista.filter((r) => VISITAS.includes(r.status)).length,
  noShows: lista.filter((r) => r.status === "NO_SHOW").length,
  cancelled: lista.filter((r) => r.status === "CANCELADA").length,
});

export function agrupar<T>(lista: T[], chave: (item: T) => string) {
  const grupos = new Map<string, T[]>();
  // O grupo é local: acrescentar nele evita copiar a lista a cada item num período longo.
  for (const item of lista) {
    const grupo = grupos.get(chave(item));
    if (grupo) grupo.push(item);
    else grupos.set(chave(item), [item]);
  }
  return [...grupos.entries()];
}

export const mesDe = (data: Date) => diaDe(data).slice(0, 7);

const maiores = <T extends { reservations: number }>(lista: T[]) => [...lista].sort((a, b) => b.reservations - a.reservations);

const porReferencia = (reservas: ReservaDosIndicadores[], de: (r: ReservaDosIndicadores) => Referencia) =>
  maiores(agrupar(reservas, (r) => de(r)?.id ?? "").map(([, lista]) => {
    const referencia = de(lista[0]);
    return { id: referencia?.id ?? null, name: referencia?.name ?? null, ...contagem(lista) };
  }));

const porStatus = (reservas: ReservaDosIndicadores[]) =>
  Object.fromEntries(STATUS.map((s) => [s, reservas.filter((r) => r.status === s).length]));

const pessoas = (lista: ReservaDosIndicadores[]) => lista.reduce((soma, r) => soma + (r.actualPeople ?? totalPrevisto(r)), 0);

function atendimento(reservas: ReservaDosIndicadores[]) {
  const visitas = reservas.filter((r) => VISITAS.includes(r.status));
  // O ticket por pessoa só considera visitas com consumo: mesa sem lançamento puxaria a média para baixo.
  const comConsumo = visitas.filter((r) => r.consumptionItems.length > 0);
  const total = somar(comConsumo.flatMap((r) => r.consumptionItems.map((i) => i.subtotal)));
  return { peopleServed: pessoas(visitas), visitsWithConsumption: comConsumo.length, totalConsumed: total.toNumber(), ticketPerPerson: porPessoa(total, pessoas(comConsumo)) };
}

export function indicadoresDeReservas(reservas: ReservaDosIndicadores[]) {
  const { visits, noShows, cancelled } = contagem(reservas);
  return {
    reservations: {
      total: reservas.length,
      byStatus: porStatus(reservas),
      byMonth: agrupar(reservas, (r) => mesDe(r.date)).sort(([a], [b]) => a.localeCompare(b)).map(([month, lista]) => ({ month, ...contagem(lista) })),
      byType: porReferencia(reservas, (r) => r.type),
      byChannel: maiores(agrupar(reservas, (r) => r.channel ?? "").map(([canal, lista]) => ({ channel: canal || null, ...contagem(lista) }))),
      bySource: porReferencia(reservas, (r) => r.customer.source),
    },
    // Canceladas ficam fora das taxas: não foram nem comparecimento nem falta.
    attendance: { visits, noShows, cancelled, attendanceRate: taxa(visits, visits + noShows), noShowRate: taxa(noShows, visits + noShows) },
    service: atendimento(reservas),
  };
}
