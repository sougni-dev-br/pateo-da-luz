import { z } from "zod";

import { comTodasAsChaves, instante, limpar, opcional, SEM_CONTROLE, telefone, telefoneOpcional, texto } from "../../shared/zod-texto.js";

export const CANAIS_DE_CONTATO = ["TELEFONE", "WHATSAPP", "INSTAGRAM", "PRESENCIAL", "SITE", "OUTRO"] as const;

const MAX_TAGS = 20;
const ANO_MINIMO = 1900;
/** Sem ano informado, vale um bissexto: 29/02 é aniversário válido. */
const ANO_BISSEXTO = 2000;
const TAMANHO_DE_PAGINA = 30;
const TAMANHO_DE_PAGINA_MAXIMO = 100;
const MAX_DIAS_INATIVO = 3650;

export const normalizarTag = (s: string) => limpar(s).toLowerCase();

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

/** `updatedAt` é a versão que a tela leu: sem ela, uma tela antiga apagaria a edição de outra pessoa. */
const camposDaEdicao = { ...campos, updatedAt: instante("versão da ficha inválida") };

/** `strict`: o consentimento só muda pela rota própria, que grava a prova. */
export const edicaoDeClienteSchema = comTodasAsChaves(Object.keys(camposDaEdicao), "a ficha completa").pipe(z.object(camposDaEdicao).strict().superRefine(conferirAniversario));

/** A anonimização não tem volta: o corpo precisa dizer que é isso mesmo. */
export const anonimizacaoSchema = z.object({ confirm: z.literal(true) }).strict();

export const consentimentoSchema = z.object({ granted: z.boolean(), channel: z.enum(CANAIS_DE_CONTATO) }).strict();

const filtros = {
  q: texto(80).transform((v) => v.trim()).optional(),
  tag: texto(40).optional(),
  sourceId: texto(40).optional(),
  birthMonth: z.number().int().min(1).max(12).optional(),
  /** Já veio, não vem há este número de dias e não tem reserva marcada. */
  inactiveDays: z.number().int().min(1).max(MAX_DIAS_INATIVO).optional(),
  withNoShow: z.boolean().optional(),
};

/** Sem `consent`: a exportação é sempre só de quem consentiu. */
export const exportacaoSchema = z.object(filtros).strict();

export const buscaSchema = z
  .object({
    ...filtros,
    consent: z.boolean().optional(),
    page: z.number().int().min(1).max(10_000).default(1),
    pageSize: z.number().int().min(1).max(TAMANHO_DE_PAGINA_MAXIMO).default(TAMANHO_DE_PAGINA),
  })
  .strict();

export type NovoCliente = z.output<typeof novoClienteSchema>;
export type EdicaoDeCliente = z.output<typeof edicaoDeClienteSchema>;
export type Consentimento = z.output<typeof consentimentoSchema>;
export type Busca = z.output<typeof buscaSchema>;
export type FiltroDeClientes = z.output<typeof exportacaoSchema>;
