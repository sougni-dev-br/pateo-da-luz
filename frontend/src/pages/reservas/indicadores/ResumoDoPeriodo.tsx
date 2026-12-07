import type { Indicadores } from "../../../api/reservationIndicators";
import { KpiCard, Percent } from "../../../design-system";

export const emPercentual = (taxa: number | null) => <Percent value={taxa === null ? null : taxa * 100} />;
export const quantos = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

export function ResumoDoPeriodo({ dados }: { dados: Indicadores }) {
  const { reservations, attendance, service } = dados;
  return (
    <section className="in-kpis" aria-label="Resumo do período">
      <KpiCard label="Reservas" value={reservations.total} sub={quantos(attendance.cancelled, "cancelada", "canceladas")} />
      <KpiCard label="Comparecimento" value={emPercentual(attendance.attendanceRate)} sub={quantos(attendance.visits, "visita", "visitas")} />
      <KpiCard label="Não comparecimento" value={emPercentual(attendance.noShowRate)} sub={quantos(attendance.noShows, "falta", "faltas")} />
      <KpiCard label="Pessoas atendidas" value={service.peopleServed} sub="nas visitas" />
      <KpiCard label="Consumo das mesas" moneyValue={service.totalConsumed} sub={quantos(service.visitsWithConsumption, "visita com consumo", "visitas com consumo")} />
      <KpiCard label="Ticket por pessoa" moneyValue={service.ticketPerPerson} sub="só visitas com consumo" />
    </section>
  );
}
