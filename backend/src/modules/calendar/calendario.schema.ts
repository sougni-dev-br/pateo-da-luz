import { z } from "zod";

import { normalizeText } from "../../shared/utils/normalize-text.js";
import { CAMADAS } from "./adapters/tipos.js";
import { dataDoDia, diaDaSemana, diaDe, diasEntre, ocorrencias, somarDias } from "./calendario.datas.js";

export const MAX_DIAS_DO_PERIODO = 62;
const MAX_DIAS_DA_ANOTACAO = 366;

export const TURNOS = ["ALMOCO", "HAPPY_HOUR", "JANTAR", "DIA_TODO"] as const;
export const PRIORIDADES = ["NORMAL", "IMPORTANTE", "URGENTE"] as const;
export const RECORRENCIAS = ["NENHUMA", "SEMANAL", "MENSAL", "ANUAL"] as const;
export const EFEITOS = ["NENHUM", "DIA_FECHADO", "BLOQUEIO_AMBIENTE"] as const;
export const VISIBILIDADES = ["PUBLICA", "GRUPO", "PRIVADA"] as const;
export const ESCOPOS = ["NACIONAL", "ESTADUAL", "MUNICIPAL", "INTERNA", "COMEMORATIVA"] as const;
export const REGRAS = ["FIXA", "DIA_DA_SEMANA_NO_MES", "PASCOA", "UNICA"] as const;
/** Lista fechada: a tela só desenha o que conhece. */
export const ICONES = [
  "bell", "truck", "wrench", "sparkles", "users", "graduation-cap", "door-closed", "ban", "megaphone", "tag",
  "calendar", "star", "gift", "utensils", "phone", "alert-triangle",
] as const;

/** Duração máxima de cada ocorrência, para a série não se sobrepor a si mesma. */
const DURACAO_MAXIMA = { NENHUMA: MAX_DIAS_DA_ANOTACAO, SEMANAL: 7, MENSAL: 28, ANUAL: MAX_DIAS_DA_ANOTACAO - 1 } as const;

const datasValidas = (texto: string) => !Number.isNaN(dataDoDia(texto).getTime()) && diaDe(dataDoDia(texto)) === texto;

export const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "data inválida")
  .refine((d) => datasValidas(d), "data inválida")
  .refine((d) => d >= "2000-01-01" && d <= "2100-12-31", "data fora do intervalo aceito");
const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "horário inválido");
export const idValido = /^[A-Za-z0-9_-]{1,40}$/;
const id = z.string().regex(idValido, "identificador inválido");
/** O PostgreSQL recusa o caractere nulo; os demais de controle (menos tab e quebra de linha) são lixo. */
const semControle = (v: string) => ![...v].some((c) => c < " " && c !== "\t" && c !== "\n" && c !== "\r");
const texto = (max: number, longo: string) => z.string().trim().max(max, longo).refine(semControle, "há um caractere inválido no texto");
// A chave sem acento e pontuação é o que impede nome repetido: não pode ficar vazia.
const nome = (max: number) => texto(max, "texto muito longo")
  .refine((v) => v.length >= 2, "informe o nome")
  .refine((v) => normalizeText(v) !== "", "use letras ou números no nome");

const listaDeIds = (max: number, longa: string) => z.array(id).max(max, longa);
const gruposEscolhidos = listaDeIds(20, "escolha no máximo 20 grupos");
const pessoasEscolhidas = listaDeIds(100, "escolha no máximo 100 pessoas");

const camposDaAnotacao = {
  title: texto(160, "título muito longo").refine((v) => v.length >= 2, "informe o título"),
  description: texto(4000, "descrição muito longa").nullable().transform((v) => v || null),
  categoryId: id,
  startDate: dia,
  endDate: dia,
  allDay: z.boolean(),
  startTime: hora.nullable(),
  endTime: hora.nullable(),
  shift: z.enum(TURNOS),
  areaId: id.nullable(),
  priority: z.enum(PRIORIDADES),
  recurrence: z.enum(RECORRENCIAS),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).transform((v) => [...new Set(v)].sort()),
  recurrenceUntil: dia.nullable(),
  showOnBoard: z.boolean(),
  // Opcionais: quem não manda (a tela anterior) não muda quem vê.
  visibility: z.enum(VISIBILIDADES).optional(),
  groupIds: gruposEscolhidos.optional(),
  userIds: pessoasEscolhidas.optional(),
};

const anotacaoCompleta = z.object(camposDaAnotacao).strict();
export type DadosDaAnotacao = z.output<typeof anotacaoCompleta>;

function conferirAnotacao(a: DadosDaAnotacao, ctx: z.RefinementCtx) {
  const recusar = (path: string, message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
  // Data que não existe (30/02) já foi recusada no campo; as contas abaixo não valem para ela (Invalid Date quebraria em 500).
  if (![a.startDate, a.endDate, a.recurrenceUntil].every((d) => d === null || datasValidas(d))) return;
  const duracao = diasEntre(a.startDate, a.endDate) + 1;
  if (duracao < 1) return recusar("endDate", "o fim é antes do início");
  if (duracao > DURACAO_MAXIMA[a.recurrence]) recusar("endDate", "período longo demais para esta anotação");
  if (!a.allDay && !a.startTime) recusar("startTime", "informe o horário ou marque o dia inteiro");
  if (a.allDay && (a.startTime || a.endTime)) recusar("startTime", "anotação de dia inteiro não tem horário");
  if (a.startTime && a.endTime && duracao === 1 && a.endTime < a.startTime) recusar("endTime", "o fim é antes do início");
  if (a.recurrence !== "SEMANAL" && a.weekdays.length) recusar("weekdays", "dias da semana só valem na recorrência semanal");
  if (a.recurrence === "NENHUMA" && a.recurrenceUntil) recusar("recurrenceUntil", "sem recorrência não há data final");
  if (a.recurrenceUntil && a.recurrenceUntil < a.startDate) return recusar("recurrenceUntil", "a data final é antes do início");
  if (a.recurrence === "SEMANAL") conferirSerieSemanal(a, duracao, recusar);
}

/** Menor distância entre duas ocorrências da série semanal, contando a virada da semana. */
function intervaloSemanal(dias: number[]) {
  const ordenados = [...dias].sort();
  return Math.min(...ordenados.map((d, i) => (i === ordenados.length - 1 ? ordenados[0] + 7 : ordenados[i + 1]) - d));
}

function conferirSerieSemanal(a: DadosDaAnotacao, duracao: number, recusar: (path: string, message: string) => void) {
  const dias = a.weekdays.length ? a.weekdays : [diaDaSemana(a.startDate)];
  if (duracao > intervaloSemanal(dias)) return recusar("endDate", "cada ocorrência começaria antes de a anterior terminar");
  if (!a.recurrenceUntil) return;
  const primeiraSemana = somarDias(a.startDate, 6);
  const ate = a.recurrenceUntil < primeiraSemana ? a.recurrenceUntil : primeiraSemana;
  if (!ocorrencias(a, a.startDate, ate).some((o) => o.inicio >= a.startDate)) {
    recusar("recurrenceUntil", "nenhum dos dias escolhidos cai antes da data final");
  }
}

/** Criação rápida: título, categoria e data bastam. */
export const novaAnotacaoSchema = z.preprocess((entrada) => {
  if (!entrada || typeof entrada !== "object") return entrada;
  const dados = entrada as Record<string, unknown>;
  return {
    description: null, endDate: dados.startDate, allDay: true, startTime: null, endTime: null, shift: "DIA_TODO", areaId: null,
    priority: "NORMAL", recurrence: "NENHUMA", weekdays: [], recurrenceUntil: null, showOnBoard: false, ...dados,
  };
}, anotacaoCompleta.superRefine(conferirAnotacao));

/** Edição substitui o registro: exige todos os campos. */
export const edicaoDeAnotacaoSchema = anotacaoCompleta
  // Quando foi lida a ficha que a pessoa está editando: se mudou desde então, a gravação é recusada em vez de sobrescrever.
  .extend({ updatedAt: z.string().datetime().transform((v) => new Date(v)).optional() })
  .superRefine(conferirAnotacao);

export const conclusaoSchema = z.object({ done: z.boolean(), date: dia.optional() }).strict();

const periodoValido = ({ inicio, fim }: { inicio: string; fim: string }, ctx: z.RefinementCtx) => {
  const dias = diasEntre(inicio, fim) + 1;
  if (dias < 1 || dias > MAX_DIAS_DO_PERIODO) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["fim"], message: `escolha um período de 1 a ${MAX_DIAS_DO_PERIODO} dias` });
  }
};
export const periodoSchema = z.object({ inicio: dia, fim: dia }).superRefine(periodoValido);

/** "a,b" na URL; sem o parâmetro, todas as camadas. */
const camadas = z.string().max(200).optional()
  .transform((v) => (v ? [...new Set(v.split(",").filter(Boolean))] : [...CAMADAS]))
  .pipe(z.array(z.enum(CAMADAS, { errorMap: () => ({ message: "camada desconhecida" }) })));

export const agregadoSchema = z.object({ inicio: dia, fim: dia, camadas }).superRefine(periodoValido);
export const doDiaSchema = z.object({ data: dia, camadas });

export const grupoSchema = z.object({ name: nome(60), isActive: z.boolean(), userIds: pessoasEscolhidas }).strict();
export type DadosDoGrupo = z.output<typeof grupoSchema>;

export const categoriaSchema = z.object({
  name: nome(60),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/, "cor inválida"),
  icon: z.enum(ICONES),
  effect: z.enum(EFEITOS),
  isActive: z.boolean(),
  sortOrder: z.number().int().min(0).max(999),
}).strict();
export type DadosDaCategoria = z.output<typeof categoriaSchema>;

const inteiro = (min: number, max: number) => z.number().int().min(min).max(max).nullish().transform((v) => v ?? null);

export const regraDeDataSchema = z.object({
  name: nome(80),
  scope: z.enum(ESCOPOS),
  rule: z.enum(REGRAS),
  month: inteiro(1, 12),
  day: inteiro(1, 31),
  weekday: inteiro(0, 6),
  nth: inteiro(1, 4),
  offsetDays: z.number().int().min(-120).max(120).default(0),
  date: dia.nullish().transform((v) => v ?? null),
  isHoliday: z.boolean(),
  highDemand: z.boolean(),
  isActive: z.boolean(),
}).strict().superRefine((r, ctx) => {
  const exigir = (campos: Array<"month" | "day" | "weekday" | "nth" | "date">) => campos
    .filter((c) => r[c] === null)
    .forEach((c) => ctx.addIssue({ code: z.ZodIssueCode.custom, path: [c], message: "obrigatório nesta regra" }));
  if (r.rule === "FIXA") {
    exigir(["month", "day"]);
    // 2028 é bissexto: 29/02 é uma data fixa válida.
    if (r.month && r.day && r.day > new Date(Date.UTC(2028, r.month, 0)).getUTCDate()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["day"], message: "este mês não tem esse dia" });
    }
  }
  if (r.rule === "DIA_DA_SEMANA_NO_MES") exigir(["month", "weekday", "nth"]);
  if (r.rule === "UNICA") exigir(["date"]);
}).transform((r) => {
  const usa = {
    FIXA: ["month", "day"], DIA_DA_SEMANA_NO_MES: ["month", "weekday", "nth", "offsetDays"], PASCOA: ["offsetDays"], UNICA: ["date"],
  }[r.rule];
  const so = <T>(campo: string, valor: T) => (usa.includes(campo) ? valor : null);
  return {
    ...r, month: so("month", r.month), day: so("day", r.day), weekday: so("weekday", r.weekday), nth: so("nth", r.nth),
    date: so("date", r.date), offsetDays: usa.includes("offsetDays") ? r.offsetDays : 0,
  };
});
export type DadosDaRegra = z.output<typeof regraDeDataSchema>;

/** O nome serve para saber qual TV revogar. A validade não vem de fora. */
export const acessoDaLousaSchema = z.object({
  label: texto(60, "o nome tem no máximo 60 letras").refine((v) => v.length > 0, "informe um nome para o acesso"),
}).strict();
export const visaoDaLousaSchema = z.object({ visao: z.enum(["semana", "mes"]).default("semana") });
