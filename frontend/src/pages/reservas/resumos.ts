// Contas e textos que a agenda deriva das reservas e da lotação.
import type { LotacaoDoTurno, NivelDeLotacao, ReservaDaAgenda, SinalDaReserva, StatusDaReserva } from "../../api/reservations";
import { diaBr } from "./formato";

export const NIVEL: Record<NivelDeLotacao, string> = { OK: "Há lugares", WARNING: "Quase cheio", FULL: "Lotado" };
const PESO: Record<NivelDeLotacao, number> = { OK: 1, WARNING: 2, FULL: 3 };
const NAO_OCUPAM: StatusDaReserva[] = ["CANCELADA", "NO_SHOW"];

export const pessoasDa = (r: ReservaDaAgenda) => r.actualPeople ?? r.expectedPeople;

export const textoDeReservas = (n: number) => (n === 0 ? "sem reservas" : `${n} ${n === 1 ? "reserva" : "reservas"}`);

/** Sem o valor: ele aparece na coluna de pagamento, que respeita o "ocultar valores". */
const textoDoSinal = (s: SinalDaReserva) =>
  [`Sinal pago em ${diaBr(s.date)}`, s.methodLabel, s.notes].filter(Boolean).join(" · ");

export function observacoesDa(r: ReservaDaAgenda): string[] {
  return [
    r.occasion ? `Ocasião: ${r.occasion}` : "",
    r.deposit ? textoDoSinal(r.deposit) : "",
    r.courtesyNotes ? `Cortesia: ${r.courtesyNotes}` : "",
    r.tables ? `Mesas: ${r.tables}` : "",
    r.dietaryRestrictions ? `Restrição alimentar: ${r.dietaryRestrictions}` : "",
    [r.needsHighChair && "cadeirão", r.needsAccessibility && "acessibilidade", r.bringsCake && "leva bolo", r.needsDecoration && "decoração"]
      .filter(Boolean).join(", "),
    r.notes ?? "",
  ].filter(Boolean);
}

/**
 * Resumo de um dia no calendário. Sem filtro de situação, canceladas e faltas não contam; o nível
 * vem da lotação do turno inteiro, que os filtros não alteram.
 */
export function resumoDoDia(dia: string, reservas: ReservaDaAgenda[], lotacao: LotacaoDoTurno[], filtros: { status: string; turno: string }) {
  const doDia = reservas.filter((r) => r.date === dia && (filtros.status !== "" || !NAO_OCUPAM.includes(r.status)));
  const nivel = lotacao
    .filter((l) => l.date === dia && (!filtros.turno || l.shift === filtros.turno))
    .reduce<NivelDeLotacao | null>((pior, l) => (l.level && (!pior || PESO[l.level] > PESO[pior]) ? l.level : pior), null);
  return { reservas: doDia.length, pessoas: doDia.reduce((soma, r) => soma + pessoasDa(r), 0), nivel };
}
