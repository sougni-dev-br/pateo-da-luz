// Regras do formulário de anotação — sem React.
import type { CalendarNote, CalendarNoteInput } from "../../../api/client";

export type Formulario = Omit<CalendarNoteInput, "description" | "startTime" | "endTime" | "recurrenceUntil"> & {
  description: string; startTime: string; endTime: string; recurrenceUntil: string;
};

export const formularioNovo = (data: string, visibility: Formulario["visibility"] = "PUBLICA"): Formulario => ({
  visibility, groupIds: [], userIds: [], title: "", description: "", categoryId: "", startDate: data, endDate: data, allDay: true, startTime: "", endTime: "",
  shift: "DIA_TODO", areaId: null, priority: "NORMAL", recurrence: "NENHUMA", weekdays: [], recurrenceUntil: "", showOnBoard: false,
});

/** Categoria que ganhou efeito depois não vale mais numa anotação restrita: o campo volta vazio para escolher outra. */
const categoriaDe = (n: CalendarNote) => (n.visibility !== "PUBLICA" && n.category.effect !== "NENHUM" ? "" : n.categoryId);

export const formularioDe = (n: CalendarNote): Formulario => ({
  visibility: n.visibility, groupIds: n.sharedGroups.map((g) => g.id), userIds: n.sharedUsers.map((u) => u.id), title: n.title, description: n.description ?? "", categoryId: categoriaDe(n), startDate: n.startDate, endDate: n.endDate, allDay: n.allDay,
  startTime: n.startTime ?? "", endTime: n.endTime ?? "", shift: n.shift, areaId: n.areaId, priority: n.priority,
  recurrence: n.recurrence, weekdays: n.weekdays, recurrenceUntil: n.recurrenceUntil ?? "", showOnBoard: n.showOnBoard,
});

/** O que não se aplica à escolha atual não vai no envio: o servidor recusaria. */
export const paraEnvio = (f: Formulario): CalendarNoteInput => ({
  ...f,
  title: f.title.trim(),
  description: f.description.trim() || null,
  endDate: f.endDate || f.startDate,
  startTime: f.allDay ? null : f.startTime || null,
  endTime: f.allDay ? null : f.endTime || null,
  weekdays: f.recurrence === "SEMANAL" ? f.weekdays : [],
  recurrenceUntil: f.recurrence === "NENHUMA" ? null : f.recurrenceUntil || null,
  groupIds: f.visibility === "GRUPO" ? f.groupIds : [],
  userIds: f.visibility === "GRUPO" ? f.userIds : [],
  showOnBoard: f.visibility === "PUBLICA" && f.showOnBoard,
});

export type Erros = Partial<Record<"title" | "categoryId" | "startDate" | "endDate" | "startTime" | "destinatarios", string>>;

export function conferir(f: Formulario): Erros {
  const erros: Erros = {};
  if (f.title.trim().length < 2) erros.title = "Informe o título.";
  if (!f.categoryId) erros.categoryId = "Escolha a categoria.";
  if (f.visibility === "GRUPO" && !f.groupIds.length && !f.userIds.length) erros.destinatarios = "Escolha pelo menos um grupo ou pessoa.";
  if (!f.startDate) erros.startDate = "Informe a data.";
  if (f.endDate && f.endDate < f.startDate) erros.endDate = "A data final é antes do início.";
  if (!f.allDay && !f.startTime) erros.startTime = "Informe o horário ou marque o dia inteiro.";
  return erros;
}

const CAMPOS: Record<string, string> = {
  title: "Título", description: "Descrição", categoryId: "Categoria", startDate: "Data", endDate: "Data final", startTime: "Começa às",
  endTime: "Termina às", shift: "Turno", areaId: "Ambiente", priority: "Prioridade", recurrence: "Repete", weekdays: "Dias da semana",
  recurrenceUntil: "Repetir até", visibility: "Quem vê", groupIds: "Grupos", userIds: "Pessoas", name: "Nome", color: "Cor", sortOrder: "Ordem", month: "Mês", day: "Dia", weekday: "Dia da semana",
  nth: "Qual no mês", offsetDays: "Deslocamento", date: "Data",
};

/** O servidor responde "campo: motivo" com o nome interno; a tela mostra o nome que a pessoa vê. */
export function mensagemDe(falha: unknown, padrao: string): string {
  const texto = falha instanceof Error ? falha.message : padrao;
  return texto.replace(/^([A-Za-z]+): /, (inteiro, campo: string) => (Object.prototype.hasOwnProperty.call(CAMPOS, campo) ? `${CAMPOS[campo]}: ` : inteiro));
}
