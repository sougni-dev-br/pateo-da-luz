// Regras puras da tela do Calendário — sem React, para serem testadas sozinhas.
import type { CalendarAlert, CalendarForecast, CalendarItem, CalendarLayer, CalendarShift, CalendarView, EventSize } from "../../api/client";
import { dataLocalIso } from "../../lib/datas";

export const CAMADAS: Record<CalendarLayer, { nome: string; origem: string }> = {
  anotacoes: { nome: "Anotações", origem: "nas Anotações" },
  datas: { nome: "Feriados e datas", origem: "nas Datas" },
  eventos: { nome: "Painel de eventos", origem: "no Painel de eventos" },
  folgas: { nome: "Folgas e férias", origem: "na Escala" },
  reservas: { nome: "Reservas", origem: "nas Reservas" },
  // O prazo se resolve na ficha da reserva.
  prazos: { nome: "Prazos", origem: "nas Reservas" },
};

const SITUACAO_DA_RESERVA: Record<string, string> = {
  PRE_RESERVA: "Pré-reserva", CONFIRMADA: "Confirmada", CHEGOU: "Chegou", CONCLUIDA: "Concluída",
  ORCAMENTO: "Orçamento", ORCAMENTO_ENVIADO: "Orçamento enviado", APROVADO: "Aprovado", CONTRATO_ASSINADO: "Contrato assinado", REALIZADO: "Realizado",
};

/** A situação escrita no cartão. Cada camada tem o seu vocabulário; o que não é conhecido não aparece. */
export function situacaoDe({ origem, status }: Pick<CalendarItem, "origem" | "status">) {
  if (!status) return null;
  if (origem === "reservas") return SITUACAO_DA_RESERVA[status] ?? null;
  if (origem === "prazos") return status === "ATRASADO" ? "Atrasado" : null;
  return status === "CONCLUIDA" ? "Concluída" : null;
}

export const TURNOS: Array<{ turno: CalendarShift; nome: string }> = [
  { turno: "DIA_TODO", nome: "Dia todo" }, { turno: "ALMOCO", nome: "Almoço" }, { turno: "HAPPY_HOUR", nome: "Happy hour" }, { turno: "JANTAR", nome: "Jantar" },
];

export const NOME_DO_PORTE: Record<EventSize, string> = { PEQUENO: "pequeno", MEDIO: "médio", GRANDE: "grande" };

export const DIAS_DA_SEMANA = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

const dataDe = (iso: string) => {
  const [a, m, d] = iso.split("-").map(Number);
  return new Date(a, m - 1, d);
};

export const dataValida = (v: string | null): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && dataLocalIso(dataDe(v)) === v;

export const porExtenso = (iso: string) => dataDe(iso).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
export const diaEMes = (iso: string) => dataDe(iso).toLocaleDateString("pt-BR", { day: "numeric", month: "long" });
export const nomeDoDia = (iso: string) => dataDe(iso).toLocaleDateString("pt-BR", { weekday: "long" });

/** Semanas completas (domingo a sábado) que cobrem o mês: no máximo 42 dias. */
export function gradeDoMes(competencia: string) {
  const [ano, mes] = competencia.split("-").map(Number);
  const primeiro = new Date(ano, mes - 1, 1);
  const comeco = 1 - primeiro.getDay();
  const diasNoMes = new Date(ano, mes, 0).getDate();
  const total = Math.ceil((primeiro.getDay() + diasNoMes) / 7) * 7;
  const dias = Array.from({ length: total }, (_v, i) => dataLocalIso(new Date(ano, mes - 1, comeco + i)));
  const semanas = Array.from({ length: total / 7 }, (_v, i) => dias.slice(i * 7, i * 7 + 7));
  return { inicio: dias[0], fim: dias[total - 1], semanas };
}

/** Nada do que foi salvo aparece na grade. Uma série em andamento aparece, mesmo tendo começado antes. */
export function foraDaGrade(salvo: { startDate: string; endDate: string; recurrence: string; recurrenceUntil: string | null }, grade: { inicio: string; fim: string }) {
  if (salvo.startDate > grade.fim) return true;
  const ate = salvo.recurrence === "NENHUMA" ? salvo.endDate : salvo.recurrenceUntil;
  return ate !== null && ate < grade.inicio;
}

/** A anotação salva deixou o dia que estava aberto e a data nova está na grade. */
export function saiuDoDia(salvo: { startDate: string; endDate: string; recurrence: string }, aberto: string, grade: { inicio: string; fim: string }) {
  if (salvo.recurrence !== "NENHUMA" || (aberto >= salvo.startDate && aberto <= salvo.endDate)) return false;
  return salvo.startDate >= grade.inicio && salvo.startDate <= grade.fim;
}

export const escalaDoMes = (data: string) => `/rh/escala?mes=${data.slice(0, 7)}`;

export const horaDe = (instante: string) => (instante.length > 10 ? instante.slice(11, 16) : null);

const PESO = { URGENTE: 0, IMPORTANTE: 1, NORMAL: 2 } as const;

/** O horário que vale no dia exibido: num item de vários dias, só o primeiro e o último têm hora. */
export function horaNoDia(item: Pick<CalendarItem, "inicio" | "fim">, data: string) {
  const comeca = item.inicio.slice(0, 10) === data ? horaDe(item.inicio) : null;
  const termina = item.fim.slice(0, 10) === data ? horaDe(item.fim) : null;
  if (item.inicio.slice(0, 10) === item.fim.slice(0, 10)) {
    return { ordem: comeca ?? "", curto: comeca, texto: comeca && termina ? `${comeca} – ${termina}` : comeca };
  }
  if (comeca) return { ordem: comeca, curto: comeca, texto: `desde ${comeca}` };
  const ate = termina ? `até ${termina}` : null;
  return { ordem: "", curto: ate, texto: ate };
}

export function doDia<T extends Pick<CalendarItem, "inicio" | "fim" | "prioridade">>(itens: T[], data: string): T[] {
  return itens
    .filter((i) => i.inicio.slice(0, 10) <= data && i.fim.slice(0, 10) >= data)
    .sort((a, b) => PESO[a.prioridade] - PESO[b.prioridade] || horaNoDia(a, data).ordem.localeCompare(horaNoDia(b, data).ordem));
}

export type Gravidade = CalendarAlert["gravidade"];
const ORDEM: Gravidade[] = ["conflito", "atencao", "info"];

export type ResumoDoDia = {
  datas: CalendarItem[]; folgas: CalendarItem[]; itens: CalendarItem[];
  alertas: CalendarAlert[]; gravidade: Gravidade | null; previsao: CalendarForecast | null; porte: EventSize | null;
};

/** O que o dia mostra. Esconder uma camada não cala alerta: ele continua valendo. */
export function resumoDoDia(visao: CalendarView, data: string, escondidas: CalendarLayer[]): ResumoDoDia {
  const visiveis = doDia(visao.itens.filter((i) => !escondidas.includes(i.origem)), data);
  const alertas = visao.alertas.filter((a) => a.data === data);
  return {
    datas: visiveis.filter((i) => i.origem === "datas"),
    folgas: visiveis.filter((i) => i.origem === "folgas"),
    itens: visiveis.filter((i) => i.origem !== "datas" && i.origem !== "folgas"),
    alertas,
    gravidade: ORDEM.find((g) => alertas.some((a) => a.gravidade === g)) ?? null,
    previsao: escondidas.includes("eventos") ? null : visao.previsao.find((p) => p.data === data) ?? null,
    // O porte do buffet é operação do dia: esconder camadas não o tira da tela.
    porte: visao.porte?.find((p) => p.data === data)?.tamanho ?? null,
  };
}

/** "Nome · feriado · alta demanda", igual em toda parte da tela. */
export const rotuloDaData = (d: Pick<CalendarItem, "titulo" | "tipo" | "status">) => `${d.titulo}${d.tipo === "feriado" ? " · feriado" : ""}${d.status === "ALTA_DEMANDA" ? " · alta demanda" : ""}`;

export const quantidade = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
export const NOME_DA_GRAVIDADE: Record<Gravidade, string> = { conflito: "conflito", atencao: "atenção", info: "aviso" };

/** O que ficou de fora, por extenso. */
export function fontesEm(fontes: CalendarView["fontes"], estado: CalendarView["fontes"][number]["estado"]) {
  return fontes.filter((f) => f.estado === estado).map((f) => CAMADAS[f.camada].nome).join(", ");
}

/** Camadas que carregaram, mas deixaram algo de fora. */
export const ressalvasDe = (fontes: CalendarView["fontes"]) => fontes.flatMap((f) => (f.estado === "ok" && f.motivo ? [f.motivo] : []));

const chave = (usuario: string) => `calendario:camadas:${usuario}`;

/** Camadas que a pessoa escondeu. Armazenamento bloqueado ou estragado não derruba a tela. */
export function lerEscondidas(usuario: string): CalendarLayer[] {
  try {
    const lido: unknown = JSON.parse(localStorage.getItem(chave(usuario)) ?? "[]");
    return Array.isArray(lido) ? lido.filter((c): c is CalendarLayer => typeof c === "string" && Object.prototype.hasOwnProperty.call(CAMADAS, c)) : [];
  } catch {
    return [];
  }
}

export function gravarEscondidas(usuario: string, camadas: CalendarLayer[]) {
  try {
    localStorage.setItem(chave(usuario), JSON.stringify(camadas));
  } catch {
    // Sem armazenamento, a escolha vale só enquanto a tela está aberta.
  }
}
