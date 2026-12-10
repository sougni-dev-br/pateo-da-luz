import type { Indicadores } from "../../../../api/reservationIndicators";

export const indicadores = (o: Partial<Indicadores> = {}): Indicadores => ({
  from: "2026-12-01", to: "2026-12-31", canSeeEvents: true, canSeeValues: true,
  reservations: {
    total: 9,
    byStatus: { PRE_RESERVA: 0, CONFIRMADA: 3, CHEGOU: 1, CONCLUIDA: 2, CANCELADA: 2, NO_SHOW: 1 },
    byMonth: [{ month: "2026-12", reservations: 9, visits: 3, noShows: 1, cancelled: 2 }],
    byType: [{ id: "t2", name: "Confraternização", reservations: 5, visits: 1, noShows: 0, cancelled: 1 }],
    byChannel: [{ channel: null, reservations: 8, visits: 2, noShows: 1, cancelled: 2 }, { channel: "WHATSAPP", reservations: 1, visits: 1, noShows: 0, cancelled: 0 }],
    bySource: [{ id: null, name: null, reservations: 8, visits: 2, noShows: 1, cancelled: 2 }, { id: "s1", name: "Instagram", reservations: 1, visits: 1, noShows: 0, cancelled: 0 }],
  },
  attendance: { visits: 3, noShows: 1, cancelled: 2, attendanceRate: 0.75, noShowRate: 0.25 },
  service: { peopleServed: 18, visitsWithConsumption: 2, totalConsumed: 1000, ticketPerPerson: 66.67 },
  events: {
    byStatus: { ORCAMENTO: 0, ORCAMENTO_ENVIADO: 1, APROVADO: 1, CONTRATO_ASSINADO: 1, REALIZADO: 1, PERDIDO: 1 },
    conversion: { approvedOrBeyond: 3, lost: 1, open: 1, rate: 0.75 },
    lostByReason: [{ reason: "PRECO", events: 1 }],
    contractedByMonth: [{ month: "2026-11", events: 2, revenue: 3250, withoutValue: 1 }],
  },
  ...o,
});

export const semNada = (): Indicadores => indicadores({
  reservations: { total: 0, byStatus: { PRE_RESERVA: 0, CONFIRMADA: 0, CHEGOU: 0, CONCLUIDA: 0, CANCELADA: 0, NO_SHOW: 0 }, byMonth: [], byType: [], byChannel: [], bySource: [] },
});
