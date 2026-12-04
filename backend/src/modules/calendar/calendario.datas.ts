// Datas do Calendário, sem banco. Um dia é sempre o texto "AAAA-MM-DD": o servidor roda em UTC
// e converter instante em dia faria o item das 21h–23h59 "mudar de dia".
import { easterSunday, holidaysForYear } from "../payroll/holidays.js";

const UM_DIA_EM_MS = 86_400_000;

export const hojeEmSaoPaulo = (agora = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(agora);

/** Formato usado nas colunas @db.Date: meia-noite UTC. */
export const dataDoDia = (dia: string) => new Date(`${dia}T00:00:00Z`);
export const diaDe = (data: Date) => data.toISOString().slice(0, 10);

export const somarDias = (dia: string, dias: number) => diaDe(new Date(dataDoDia(dia).getTime() + dias * UM_DIA_EM_MS));
export const diasEntre = (de: string, ate: string) => Math.round((dataDoDia(ate).getTime() - dataDoDia(de).getTime()) / UM_DIA_EM_MS);
export const diaDaSemana = (dia: string) => dataDoDia(dia).getUTCDay();

const diaDoCalendario = (ano: number, mes: number, dia: number) => diaDe(new Date(Date.UTC(ano, mes - 1, dia)));
const ultimoDiaDoMes = (ano: number, mes: number) => new Date(Date.UTC(ano, mes, 0)).getUTCDate();
/** O dia 31 num mês de 30 (ou 29/02 num ano comum) cai no último dia do mês. */
const noMes = (ano: number, mes: number, dia: number) => diaDoCalendario(ano, mes, Math.min(dia, ultimoDiaDoMes(ano, mes)));

const anosEntre = (de: string, ate: string) => {
  const primeiro = Number(de.slice(0, 4));
  return Array.from({ length: Number(ate.slice(0, 4)) - primeiro + 1 }, (_v, i) => primeiro + i);
};

// ── Anotações ──

export type Recorrencia = "NENHUMA" | "SEMANAL" | "MENSAL" | "ANUAL";

export type Anotacao = {
  startDate: string; endDate: string; recurrence: Recorrencia; weekdays: number[]; recurrenceUntil: string | null;
};

export type Ocorrencia = { inicio: string; fim: string };

function diasDeInicio(a: Anotacao, de: string, ate: string): string[] {
  if (a.recurrence === "NENHUMA") return [a.startDate];
  if (a.recurrence === "SEMANAL") {
    const dias = a.weekdays.length ? a.weekdays : [diaDaSemana(a.startDate)];
    return Array.from({ length: diasEntre(de, ate) + 1 }, (_v, i) => somarDias(de, i)).filter((d) => dias.includes(diaDaSemana(d)));
  }
  const [, mes, dia] = a.startDate.split("-").map(Number);
  if (a.recurrence === "ANUAL") return anosEntre(de, ate).map((ano) => noMes(ano, mes, dia));
  return anosEntre(de, ate).flatMap((ano) => Array.from({ length: 12 }, (_v, i) => noMes(ano, i + 1, dia)));
}

/** Ocorrências que tocam o período. Nada é gravado: a série é calculada a cada consulta. */
export function ocorrencias(a: Anotacao, de: string, ate: string): Ocorrencia[] {
  const duracao = diasEntre(a.startDate, a.endDate);
  // Uma ocorrência iniciada antes do período pode ainda estar em curso nele.
  const primeiro = somarDias(de, -duracao);
  return diasDeInicio(a, primeiro, ate)
    .filter((inicio) => inicio >= a.startDate && inicio <= ate && inicio >= primeiro)
    .filter((inicio) => !a.recurrenceUntil || a.recurrence === "NENHUMA" || inicio <= a.recurrenceUntil)
    .map((inicio) => ({ inicio, fim: somarDias(inicio, duracao) }));
}

// ── Feriados e datas comemorativas ──

export type Escopo = "NACIONAL" | "ESTADUAL" | "MUNICIPAL" | "INTERNA" | "COMEMORATIVA";

export type RegraDeData = {
  id: string; name: string; scope: Escopo; rule: "FIXA" | "DIA_DA_SEMANA_NO_MES" | "PASCOA" | "UNICA";
  month: number | null; day: number | null; weekday: number | null; nth: number | null; offsetDays: number; date: string | null;
  isHoliday: boolean; highDemand: boolean;
};

export type DataDoCalendario = {
  data: string; nome: string;
  /** Nulo nos feriados legais, que vêm de payroll/holidays.ts. */
  escopo: Escopo | null;
  feriado: boolean; altaDemanda: boolean; origem: "lei" | "cadastro"; regraId: string | null;
};

function diaNoAno(regra: RegraDeData, ano: number): string | null {
  if (regra.rule === "UNICA") return regra.date?.startsWith(`${ano}-`) ? regra.date : null;
  if (regra.rule === "FIXA") return noMes(ano, regra.month!, regra.day!);
  if (regra.rule === "PASCOA") {
    const { month, day } = easterSunday(ano);
    return somarDias(diaDoCalendario(ano, month, day), regra.offsetDays);
  }
  const primeiro = diaDoCalendario(ano, regra.month!, 1);
  const ateODia = (regra.weekday! - diaDaSemana(primeiro) + 7) % 7;
  return somarDias(primeiro, ateODia + (regra.nth! - 1) * 7 + regra.offsetDays);
}

function feriadosLegais(de: string, ate: string): DataDoCalendario[] {
  return anosEntre(de, ate).flatMap((ano) => [...holidaysForYear(ano)].map(([mesDia, nome]) => ({
    data: `${ano}-${mesDia}`, nome, escopo: null, feriado: true, altaDemanda: false, origem: "lei" as const, regraId: null,
  })));
}

const chave = (d: { data: string; nome: string }) => `${d.data}|${d.nome.trim().toLocaleLowerCase("pt-BR")}`;

export function datasDoPeriodo(regras: RegraDeData[], de: string, ate: string): DataDoCalendario[] {
  // O deslocamento pode levar a data para o ano vizinho.
  const anos = anosEntre(somarDias(de, -366), somarDias(ate, 366));
  const cadastradas: DataDoCalendario[] = regras.flatMap((regra) => anos.flatMap((ano) => {
    const data = diaNoAno(regra, ano);
    return data
      ? [{ data, nome: regra.name, escopo: regra.scope, feriado: regra.isHoliday, altaDemanda: regra.highDemand, origem: "cadastro" as const, regraId: regra.id }]
      : [];
  }));
  const juntas = new Map<string, DataDoCalendario>(feriadosLegais(de, ate).map((d) => [chave(d), d]));
  for (const nova of cadastradas) {
    const atual = juntas.get(chave(nova));
    // "Natal" é feriado pela lei e alta demanda pelo cadastro: uma entrada só.
    juntas.set(chave(nova), atual
      ? { ...atual, feriado: atual.feriado || nova.feriado, altaDemanda: atual.altaDemanda || nova.altaDemanda, regraId: nova.regraId }
      : nova);
  }
  return [...juntas.values()]
    .filter((d) => d.data >= de && d.data <= ate)
    .sort((a, b) => a.data.localeCompare(b.data) || a.nome.localeCompare(b.nome, "pt-BR"));
}
