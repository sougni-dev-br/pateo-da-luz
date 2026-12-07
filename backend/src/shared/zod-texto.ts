import { z } from "zod";

import { normalizarTelefone } from "./utils/telefone.js";

// Peças de validação de texto vindo de formulário.

export const limpar = (s: string) => s.trim().replace(/\s+/g, " ");
/** O Postgres recusa o byte nulo (viraria erro 500); tabulação e quebra de linha são texto normal. */
export const SEM_CONTROLE = /^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$/;
export const texto = (max: number, longo = "texto muito longo") => z.string().max(max, longo).regex(SEM_CONTROLE, "caractere não permitido");
export const opcional = (max: number) => texto(max).nullish().transform((v) => v?.trim() || null);

const comoTelefone = (valor: string, ctx: z.RefinementCtx) => {
  const r = normalizarTelefone(valor);
  if (r.ok) return r.telefone;
  ctx.addIssue({ code: z.ZodIssueCode.custom, message: r.erro });
  return z.NEVER;
};

/** O formato sozinho aceita fuso impossível ("+99:99"), que vira data inválida. */
export const instante = (mensagem: string) => z.string().datetime({ offset: true, message: mensagem }).refine((v) => !Number.isNaN(Date.parse(v)), mensagem);

export const telefone = z.string().max(40, "texto muito longo").transform(comoTelefone);
export const telefoneOpcional = z.string().max(40, "texto muito longo").nullish()
  .transform((v, ctx) => (v?.trim() ? comoTelefone(v, ctx) : null));

/** Exige todas as chaves: numa edição que substitui o registro, campo omitido apagaria o que estava gravado. */
export const comTodasAsChaves = (chaves: string[], registro = "o registro completo") =>
  z.record(z.unknown()).superRefine((corpo, ctx) => {
    const faltam = chaves.filter((chave) => !(chave in corpo));
    if (faltam.length) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Envie ${registro}. Faltam: ${faltam.join(", ")}.` });
  });
