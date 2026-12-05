import { z } from "zod";

import { normalizarTelefone } from "../../shared/utils/telefone.js";

export const CANAIS_DE_CONTATO = ["TELEFONE", "WHATSAPP", "INSTAGRAM", "PRESENCIAL", "SITE", "OUTRO"] as const;

const MAX_TAGS = 20;
const ANO_MINIMO = 1900;
/** Sem ano informado, vale um bissexto: 29/02 é aniversário válido. */
const ANO_BISSEXTO = 2000;
const TAMANHO_DE_PAGINA = 30;
const TAMANHO_DE_PAGINA_MAXIMO = 100;

const limpar = (s: string) => s.trim().replace(/\s+/g, " ");
/** O Postgres recusa o byte nulo (viraria erro 500); tabulação e quebra de linha são texto normal. */
const SEM_CONTROLE = /^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$/;
const texto = (max: number, longo = "texto muito longo") => z.string().max(max, longo).regex(SEM_CONTROLE, "caractere não permitido");
const opcional = (max: number) => texto(max).nullish().transform((v) => v?.trim() || null);
export const normalizarTag = (s: string) => limpar(s).toLowerCase();

const comoTelefone = (valor: string, ctx: z.RefinementCtx) => {
  const r = normalizarTelefone(valor);
  if (r.ok) return r.telefone;
  ctx.addIssue({ code: z.ZodIssueCode.custom, message: r.erro });
  return z.NEVER;
};

const telefone = z.string().max(40, "texto muito longo").transform(comoTelefone);
const telefoneOpcional = z.string().max(40, "texto muito longo").nullish()
  .transform((v, ctx) => (v?.trim() ? comoTelefone(v, ctx) : null));

const tags = z.array(texto(40, "tag muito longa")).max(MAX_TAGS, `no máximo ${MAX_TAGS} tags`).default([])
  .transform((lista) => [...new Set(lista.map(normalizarTag).filter(Boolean))]);

const anoAtual = () => new Date().getUTCFullYear();

const campos = {
  name: texto(120).transform(limpar).pipe(z.string().min(2, "informe o nome")),
  phone: telefone,
  isWhatsapp: z.boolean().default(true),
  secondaryPhone: telefoneOpcional,
  email: z.string().trim().max(160, "texto muito longo").regex(SEM_CONTROLE, "caractere não permitido").email("e-mail inválido").nullish().or(z.literal(""))
    .transform((v) => (v ? v.toLowerCase() : null)),
  birthDay: z.number().int().min(1).max(31).nullish().transform((v) => v ?? null),
  birthMonth: z.number().int().min(1).max(12).nullish().transform((v) => v ?? null),
  birthYear: z.number().int().min(ANO_MINIMO, "ano inválido").refine((v) => v <= anoAtual(), "ano no futuro")
    .nullish().transform((v) => v ?? null),
  city: opcional(80),
  neighborhood: opcional(80),
  sourceId: opcional(40),
  tags,
  companyName: opcional(120),
  notes: opcional(2000),
};

type Aniversario = { birthDay: number | null; birthMonth: number | null; birthYear: number | null };

function conferirAniversario({ birthDay, birthMonth, birthYear }: Aniversario, ctx: z.RefinementCtx) {
  if (birthDay === null && birthMonth === null && birthYear === null) return;
  if (birthDay === null || birthMonth === null) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Informe o dia e o mês do aniversário." });
    return;
  }
  // Dia 0 do mês seguinte é o último dia do mês pedido.
  const ultimoDia = new Date(Date.UTC(birthYear ?? ANO_BISSEXTO, birthMonth, 0)).getUTCDate();
  if (birthDay > ultimoDia) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Data de aniversário inexistente." });
}

export const novoClienteSchema = z
  .object({ ...campos, marketingConsent: z.boolean().default(false), consentChannel: z.enum(CANAIS_DE_CONTATO).nullish() })
  .strict()
  .superRefine((dados, ctx) => {
    conferirAniversario(dados, ctx);
    if (dados.marketingConsent && !dados.consentChannel) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Informe o canal em que o consentimento foi obtido." });
    }
  });

/** A edição substitui a ficha inteira: campo omitido apagaria o que estava gravado. */
const fichaCompleta = z.record(z.unknown()).superRefine((corpo, ctx) => {
  const faltam = Object.keys(campos).filter((campo) => !(campo in corpo));
  if (faltam.length) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Envie a ficha completa. Faltam: ${faltam.join(", ")}.` });
});

/** `strict`: o consentimento só muda pela rota própria, que grava a prova. */
export const edicaoDeClienteSchema = fichaCompleta.pipe(z.object(campos).strict().superRefine(conferirAniversario));

export const consentimentoSchema = z.object({ granted: z.boolean(), channel: z.enum(CANAIS_DE_CONTATO) }).strict();

export const buscaSchema = z
  .object({
    q: texto(80).transform((v) => v.trim()).optional(),
    tag: texto(40).optional(),
    sourceId: texto(40).optional(),
    birthMonth: z.number().int().min(1).max(12).optional(),
    consent: z.boolean().optional(),
    page: z.number().int().min(1).max(10_000).default(1),
    pageSize: z.number().int().min(1).max(TAMANHO_DE_PAGINA_MAXIMO).default(TAMANHO_DE_PAGINA),
  })
  .strict();

export type NovoCliente = z.output<typeof novoClienteSchema>;
export type EdicaoDeCliente = z.output<typeof edicaoDeClienteSchema>;
export type Consentimento = z.output<typeof consentimentoSchema>;
export type Busca = z.output<typeof buscaSchema>;
