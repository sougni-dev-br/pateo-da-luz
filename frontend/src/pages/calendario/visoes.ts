// Regras puras das visões (Semana, Dia, Agenda), da busca e do painel Atenção.
import type { CalendarAlert, CalendarItem, CalendarLayer, CalendarView } from "../../api/client";
import { dataLocalIso } from "../../lib/datas";
import { gradeDoMes, resumoDoDia, type ResumoDoDia } from "./logica";

export const VISTAS = [
  { value: "mes", label: "Mês" }, { value: "semana", label: "Semana" }, { value: "dia", label: "Dia" }, { value: "agenda", label: "Agenda" },
] as const;
export type Vista = (typeof VISTAS)[number]["value"];
export const vistaValida = (v: string | null): v is Vista => VISTAS.some((x) => x.value === v);

const partes = (iso: string) => iso.split("-").map(Number) as [number, number, number];

export function somarDias(iso: string, dias: number) {
  const [a, m, d] = partes(iso);
  return dataLocalIso(new Date(a, m - 1, d + dias));
}

/** Domingo a sábado da semana de `iso`. */
export function semanaDe(iso: string) {
  const [a, m, d] = partes(iso);
  const domingo = d - new Date(a, m - 1, d).getDay();
  return Array.from({ length: 7 }, (_v, i) => dataLocalIso(new Date(a, m - 1, domingo + i)));
}

export type Periodo = { inicio: string; fim: string; dias: string[] };
const periodoDe = (dias: string[]): Periodo => ({ inicio: dias[0], fim: dias[dias.length - 1], dias });

/** O que cada visão pede ao servidor. `ref` é o dia de referência da Semana e do Dia. */
export function periodoDa(vista: Vista, competencia: string, ref: string): Periodo {
  if (vista === "semana") return periodoDe(semanaDe(ref));
  if (vista === "dia") return periodoDe([ref]);
  if (vista === "mes") return periodoDe(gradeDoMes(competencia).semanas.flat());
  const [ano, mes] = competencia.split("-").map(Number);
  return periodoDe(Array.from({ length: new Date(ano, mes, 0).getDate() }, (_v, i) => `${competencia}-${String(i + 1).padStart(2, "0")}`));
}

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const curto = (mes: number) => (mes === 5 ? "maio" : `${MESES[mes - 1].slice(0, 3)}.`);

export function tituloDaSemana(dias: string[]) {
  const [a1, m1, d1] = partes(dias[0]);
  const [a2, m2, d2] = partes(dias[dias.length - 1]);
  if (a1 !== a2) return `${d1} de ${curto(m1)} de ${a1} a ${d2} de ${curto(m2)} de ${a2}`;
  if (m1 !== m2) return `${d1} de ${curto(m1)} a ${d2} de ${curto(m2)} de ${a2}`;
  return `${d1} a ${d2} de ${MESES[m1 - 1]} de ${a1}`;
}

const chave = (usuario: string) => `calendario:vista:${usuario}`;

export function lerVista(usuario: string): Vista | null {
  try {
    const lida = localStorage.getItem(chave(usuario));
    return vistaValida(lida) ? lida : null;
  } catch {
    return null;
  }
}

export function gravarVista(usuario: string, vista: Vista) {
  try {
    localStorage.setItem(chave(usuario), vista);
  } catch {
    // Sem armazenamento, a escolha fica só no endereço.
  }
}

export type DiaComResumo = { data: string; resumo: ResumoDoDia };

/** Dias com algo marcado. A previsão sozinha existe em quase todo dia e não conta. */
export function diasComConteudo(visao: CalendarView, dias: string[], escondidas: CalendarLayer[]): DiaComResumo[] {
  return dias
    .map((data) => ({ data, resumo: resumoDoDia(visao, data, escondidas) }))
    .filter(({ resumo: r }) => r.datas.length || r.itens.length || r.folgas.length || r.alertas.length || r.porte);
}

const simples = (texto: string) => texto.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

/** Itens do período cujo título ou ambiente contém o texto; cada um aparece uma vez, no primeiro dia visível. */
export function buscar(visao: CalendarView, dias: string[], escondidas: CalendarLayer[], texto: string): Array<{ data: string; itens: CalendarItem[] }> {
  const procurado = simples(texto);
  const achados = visao.itens.filter((i) => !escondidas.includes(i.origem) && simples(`${i.titulo} ${i.ambienteNome ?? ""}`).includes(procurado));
  return dias
    .map((data) => ({ data, itens: achados.filter((i) => (i.inicio.slice(0, 10) < dias[0] ? dias[0] : i.inicio.slice(0, 10)) === data) }))
    .filter((d) => d.itens.length > 0);
}

const PESO: Record<CalendarAlert["gravidade"], number> = { conflito: 0, atencao: 1, info: 2 };
const DIAS_DE_AVISO = 7;

/**
 * Lembretes para o painel Atenção: de hoje a sete dias, ainda não concluídos, que sejam dirigidos a quem olha
 * (só dele ou do grupo) ou marcados como importantes. O público comum fica só no calendário, para não afogar o painel.
 */
export function lembretesEmAberto(visao: CalendarView) {
  const limite = somarDias(visao.hoje, DIAS_DE_AVISO);
  return visao.itens
    .filter((i) => i.origem === "anotacoes" && i.status !== "CONCLUIDA" && i.fim.slice(0, 10) >= visao.hoje && i.inicio.slice(0, 10) <= limite
      && ((i.visibilidade !== undefined && i.visibilidade !== "PUBLICA") || i.prioridade !== "NORMAL"))
    // O que começou antes e ainda está em curso aparece em hoje.
    .map((item) => ({ item, data: item.inicio.slice(0, 10) < visao.hoje ? visao.hoje : item.inicio.slice(0, 10) }))
    .sort((a, b) => a.data.localeCompare(b.data) || a.item.inicio.slice(11).localeCompare(b.item.inicio.slice(11)));
}

/** O que ainda pede atenção: de hoje em diante, e todo prazo vencido; o mais grave primeiro. */
export function alertasEmAberto(visao: CalendarView): CalendarAlert[] {
  return visao.alertas.filter((a) => a.data >= visao.hoje || a.tipo === "prazo_vencido").sort((a, b) => PESO[a.gravidade] - PESO[b.gravidade] || a.data.localeCompare(b.data));
}
