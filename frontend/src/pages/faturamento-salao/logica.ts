import type { RevenueEntry } from "../../api/client";
import type { KpiDelta } from "../../design-system";
import { formatDate } from "../../utils/format";
import { deltaDirection, formatDeltaText } from "../revenueView";

export const AGILE_PLATFORM = "AGILE_PDV";

// O mês é escolhido no cabeçalho (setas e seletor, como no Dashboard); "Mês do cabeçalho" é esse mês.
// Os demais são intervalos livres, e aí o cabeçalho mostra o intervalo no lugar do mês.
export type Preset = "month" | "last30" | "last7" | "yesterday" | "today" | "custom";

export const PRESETS: Array<{ value: Preset; label: string }> = [
  { value: "month", label: "Mês do cabeçalho" },
  { value: "last30", label: "Últimos 30 dias" },
  { value: "last7", label: "Últimos 7 dias" },
  { value: "yesterday", label: "Ontem" },
  { value: "today", label: "Hoje" },
  { value: "custom", label: "Personalizado" }
];

export type Turno = "all" | "PRIMEIRO" | "SEGUNDO";

export const TURNOS: Array<{ value: Turno; label: string }> = [
  { value: "all", label: "Almoço e jantar" },
  { value: "PRIMEIRO", label: "Só almoço" },
  { value: "SEGUNDO", label: "Só jantar" }
];

export const NOME_DO_TURNO: Record<Exclude<Turno, "all">, string> = { PRIMEIRO: "Almoço", SEGUNDO: "Jantar" };

// Dias da semana pelo índice do JS (0 = domingo). Sex a dom é o "fim de semana" do restaurante.
export const DIAS: Array<{ value: string; label: string; dias: number[] }> = [
  { value: "todos", label: "Todos os dias", dias: [] },
  { value: "fds", label: "Fim de semana (sex a dom)", dias: [5, 6, 0] },
  { value: "uteis", label: "Dias úteis (seg a qui)", dias: [1, 2, 3, 4] },
  { value: "1", label: "Segunda", dias: [1] },
  { value: "2", label: "Terça", dias: [2] },
  { value: "3", label: "Quarta", dias: [3] },
  { value: "4", label: "Quinta", dias: [4] },
  { value: "5", label: "Sexta", dias: [5] },
  { value: "6", label: "Sábado", dias: [6] },
  { value: "0", label: "Domingo", dias: [0] }
];

export type Filtro = {
  /** Mês do cabeçalho, "AAAA-MM". */
  competencia: string;
  preset: Preset;
  dateStart: string;
  dateEnd: string;
  dias: string;
  turno: Turno;
  comparar: boolean;
};

export type Intervalo = { dateStart: string; dateEnd: string };

export function isoDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

export function competenciaDe(date: Date): string {
  return isoDay(date).slice(0, 7);
}

/** Mês "AAAA-MM" deslocado em `delta` meses. */
export function andarCompetencia(competencia: string, delta: number): string {
  const [y, m] = competencia.split("-").map(Number);
  return competenciaDe(new Date(y, m - 1 + delta, 1));
}

/** O mês em andamento termina hoje, não no último dia: o dono quer ver como está indo até agora. */
export function intervaloDaCompetencia(competencia: string, now: Date): Intervalo {
  const [y, m] = competencia.split("-").map(Number);
  const inicio = isoDay(new Date(y, m - 1, 1));
  const ultimoDia = isoDay(new Date(y, m, 0));
  const hoje = isoDay(now);
  return { dateStart: inicio, dateEnd: inicio <= hoje && hoje < ultimoDia ? hoje : ultimoDia };
}

export function intervaloDoPreset(preset: Preset, now: Date, atual: Intervalo & { competencia: string }): Intervalo {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  switch (preset) {
    case "month":
      return intervaloDaCompetencia(atual.competencia, now);
    case "last30":
      return { dateStart: isoDay(addDays(today, -29)), dateEnd: isoDay(today) };
    case "last7":
      return { dateStart: isoDay(addDays(today, -6)), dateEnd: isoDay(today) };
    case "yesterday":
      return { dateStart: isoDay(addDays(today, -1)), dateEnd: isoDay(addDays(today, -1)) };
    case "today":
      return { dateStart: isoDay(today), dateEnd: isoDay(today) };
    case "custom":
      return { dateStart: atual.dateStart, dateEnd: atual.dateEnd };
  }
}

/** Mesmo período do mês anterior: 01–08/07 vira 01–08/06 (o Date normaliza meses mais curtos). */
export function intervaloDoMesAnterior({ dateStart, dateEnd }: Intervalo): Intervalo {
  const voltaUmMes = (iso: string) => {
    const [y, m, d] = iso.split("-").map(Number);
    return isoDay(new Date(y, m - 2, d));
  };
  return { dateStart: voltaUmMes(dateStart), dateEnd: voltaUmMes(dateEnd) };
}

export function rotuloDoIntervalo(dateStart: string, dateEnd: string): string {
  if (dateStart === dateEnd) return formatDate(dateStart);
  return `${formatDate(dateStart)} a ${formatDate(dateEnd)}`;
}

export function toNumber(value: string | number | null | undefined): number {
  if (value == null) return 0;
  if (typeof value === "number") return value;
  return Number(value) || 0;
}

export function diasDaOpcao(opcao: string): number[] {
  return DIAS.find((d) => d.value === opcao)?.dias ?? [];
}

/** O dia da semana sai da data civil (UTC), nunca do fuso do navegador. */
function diaDaSemana(date: string): number | null {
  const [y, m, d] = String(date).slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return null;
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function filtrarPorDias(entries: RevenueEntry[], dias: number[]): RevenueEntry[] {
  if (dias.length === 0) return entries;
  const set = new Set(dias);
  return entries.filter((e) => {
    const dia = diaDaSemana(e.date);
    return dia !== null && set.has(dia);
  });
}

/** Só os dias ativos vindos do Agile, em ordem de data. */
export function diasDoAgile(entries: RevenueEntry[] | undefined): RevenueEntry[] {
  return (entries ?? [])
    .filter((e) => e.sourcePlatform === AGILE_PLATFORM && e.status === "ACTIVE")
    .sort((a, b) => a.date.localeCompare(b.date));
}

export type Totais = {
  dias: number;
  bruto: number;
  liquido: number;
  servico: number;
  mesas: number;
  pessoas: number;
  pessoasInformadas: number;
  turno1: TotaisDoTurno;
  turno2: TotaisDoTurno;
  pix: number;
  credito: number;
  debito: number;
  dinheiro: number;
  voucher: number;
};

export type TotaisDoTurno = { bruto: number; servico: number; mesas: number; pessoas: number; pessoasInformadas: number };

const turnoVazio = (): TotaisDoTurno => ({ bruto: 0, servico: 0, mesas: 0, pessoas: 0, pessoasInformadas: 0 });

function somarTurno(t: TotaisDoTurno, bruto: unknown, servico: unknown, mesas: number | null | undefined, pessoas: number | null | undefined): TotaisDoTurno {
  return {
    bruto: t.bruto + toNumber(bruto as number),
    servico: t.servico + toNumber(servico as number),
    mesas: t.mesas + Number(mesas ?? 0),
    pessoas: t.pessoas + Number(pessoas ?? 0),
    pessoasInformadas: t.pessoasInformadas + (pessoas != null ? 1 : 0)
  };
}

export function calcularTotais(entries: RevenueEntry[]): Totais {
  return entries.reduce<Totais>(
    (acc, e) => ({
      dias: acc.dias + 1,
      bruto: acc.bruto + toNumber(e.grossAmount),
      liquido: acc.liquido + toNumber(e.netAmount),
      servico: acc.servico + toNumber(e.serviceAmount),
      mesas: acc.mesas + Number(e.tickets ?? 0),
      pessoas: acc.pessoas + Number(e.peopleServed ?? 0),
      pessoasInformadas: acc.pessoasInformadas + (e.peopleServed != null ? 1 : 0),
      turno1: somarTurno(acc.turno1, e.salesFirstShift, e.shift1Service, e.ticketsFirstShift, e.peopleFirstShift),
      turno2: somarTurno(acc.turno2, e.salesSecondShift, e.shift2Service, e.ticketsSecondShift, e.peopleSecondShift),
      pix: acc.pix + toNumber(e.pixAmount),
      credito: acc.credito + toNumber(e.creditAmount),
      debito: acc.debito + toNumber(e.debitAmount),
      dinheiro: acc.dinheiro + toNumber(e.cashAmount),
      voucher: acc.voucher + toNumber(e.voucherAmount)
    }),
    {
      dias: 0, bruto: 0, liquido: 0, servico: 0, mesas: 0, pessoas: 0, pessoasInformadas: 0,
      turno1: turnoVazio(), turno2: turnoVazio(),
      pix: 0, credito: 0, debito: 0, dinheiro: 0, voucher: 0
    }
  );
}

export type Visao = { bruto: number; servico: number; liquido: number; mesas: number; pessoas: number | null };

/**
 * Números do turno escolhido. Pessoas só aparecem quando TODOS os dias trouxeram o dado:
 * dias importados antes da coluna existir somariam menos que a realidade.
 */
export function visaoDoTurno(t: Totais, turno: Turno): Visao {
  if (turno === "all") {
    return { bruto: t.bruto, servico: t.servico, liquido: t.liquido, mesas: t.mesas, pessoas: pessoasCompletas(t.pessoas, t.pessoasInformadas, t.dias) };
  }
  const s = turno === "PRIMEIRO" ? t.turno1 : t.turno2;
  return { bruto: s.bruto, servico: s.servico, liquido: s.bruto - s.servico, mesas: s.mesas, pessoas: pessoasCompletas(s.pessoas, s.pessoasInformadas, t.dias) };
}

export function pessoasCompletas(pessoas: number, informadas: number, dias: number): number | null {
  return dias > 0 && informadas === dias ? pessoas : null;
}

export function dividir(parte: number, total: number | null): number | null {
  return total && total > 0 ? parte / total : null;
}

/** Variação contra o mesmo período do mês anterior, no formato do KpiCard. */
export function variacao(atual: number, anterior: number, comparar: boolean): KpiDelta | null {
  if (!comparar) return null;
  if (anterior === 0) return { text: "sem base no mês anterior", direction: "flat" };
  const pct = ((atual - anterior) / anterior) * 100;
  return { text: `${formatDeltaText(pct)} vs. mês anterior`, direction: deltaDirection(pct) };
}

const MAX_DIAS_VERIFICADOS = 400;

/**
 * Dias do intervalo sem lançamento do Agile: indício de sync que falhou. Hoje fica de fora
 * (o sync do dia roda à noite) e o aviso só vale sem filtro de dia/turno.
 */
export function diasSemDado(entries: RevenueEntry[], filtro: Filtro, now: Date): string[] {
  if (filtro.dias !== "todos" || filtro.turno !== "all" || entries.length === 0) return [];
  const hoje = isoDay(now);
  const fim = filtro.dateEnd < hoje ? filtro.dateEnd : hoje;
  if (filtro.dateStart > fim) return [];
  const existentes = new Set(entries.map((e) => e.date.slice(0, 10)));
  const faltando: string[] = [];
  const cursor = new Date(`${filtro.dateStart}T00:00:00`);
  for (let i = 0; i < MAX_DIAS_VERIFICADOS && isoDay(cursor) <= fim; i += 1) {
    const iso = isoDay(cursor);
    if (iso !== hoje && !existentes.has(iso)) faltando.push(iso);
    cursor.setDate(cursor.getDate() + 1);
  }
  return faltando;
}
