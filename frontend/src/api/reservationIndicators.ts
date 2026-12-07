// Reservas & Eventos: indicadores de um período (pela data da reserva).
import { request } from "./client";
import type { Canal, EtapaDoEvento, MotivoDePerda, StatusDaReserva } from "./reservations";

export type Contagem = { reservations: number; visits: number; noShows: number; cancelled: number };
export type PorReferencia = Contagem & { id: string | null; name: string | null };

export type IndicadoresDeEventos = {
  byStatus: Record<EtapaDoEvento, number>;
  conversion: { approvedOrBeyond: number; lost: number; open: number; rate: number | null };
  lostByReason: Array<{ reason: MotivoDePerda; events: number }>;
  /** Sem a permissão de valores, `revenue` e `withoutValue` não vêm. */
  contractedByMonth: Array<{ month: string; events: number; revenue?: number; withoutValue?: number }>;
};

export type Indicadores = {
  from: string; to: string; canSeeEvents: boolean; canSeeValues: boolean;
  reservations: {
    total: number;
    byStatus: Record<StatusDaReserva, number>;
    byMonth: Array<Contagem & { month: string }>;
    byType: PorReferencia[];
    byChannel: Array<Contagem & { channel: Canal | null }>;
    bySource: PorReferencia[];
  };
  /** Taxas de 0 a 1; `null` quando não há visita nem falta para comparar. */
  attendance: { visits: number; noShows: number; cancelled: number; attendanceRate: number | null; noShowRate: number | null };
  service: { peopleServed: number; visitsWithConsumption: number; totalConsumed: number; ticketPerPerson: number | null };
  events: IndicadoresDeEventos | null;
};

export const getIndicadores = (periodo: { from: string; to: string }, signal?: AbortSignal) =>
  request<Indicadores>(`/reservations/indicators?${new URLSearchParams(periodo)}`, { signal });
