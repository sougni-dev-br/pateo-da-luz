import { z } from "zod";

import { comTodasAsChaves, limpar, texto } from "../../shared/zod-texto.js";
import { normalizeText } from "../../shared/utils/normalize-text.js";
import { TURNOS } from "./reservations.rules.js";

const MAX_ORDEM = 999;
const MAX_CAPACIDADE = 2000;
const MAX_DIAS_DE_AVISO = 90;

const nome = texto(60).transform(limpar)
  .pipe(z.string().min(2, "informe o nome").refine((v) => normalizeText(v).length > 0, "o nome precisa ter letras ou números"));
const comuns = { name: nome, isActive: z.boolean().default(true), sortOrder: z.number().int().min(0).max(MAX_ORDEM).default(0) };
const capacidade = z.number().int().min(1).max(MAX_CAPACIDADE).nullish().transform((v) => v ?? null);
const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "hora inválida (use HH:MM)").nullish().transform((v) => v ?? null);

/** Criar aceita os padrões; editar substitui o registro e exige todos os campos. */
function cadastro<T extends z.ZodRawShape>(campos: T) {
  const objeto = z.object(campos).strict();
  return { criar: objeto, editar: comTodasAsChaves(Object.keys(campos)).pipe(objeto) };
}

export const tipoSchema = cadastro({
  ...comuns,
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/, "cor inválida (use #RRGGBB)"),
  isEvent: z.boolean().default(false),
  defaultShift: z.enum(TURNOS).nullish().transform((v) => v ?? null),
});

export const ambienteSchema = cadastro({ ...comuns, capacity: capacidade });

export const origemSchema = cadastro(comuns);

const idade = z.number().int().min(0).max(17).nullish().transform((v) => v ?? null);
const diasDeAviso = z.number().int().min(0).max(MAX_DIAS_DE_AVISO);

const camposDoTurno = { shift: z.enum(TURNOS), capacity: capacidade, startTime: hora, endTime: hora };
/** Turno enviado também é substituído por inteiro: horário omitido seria apagado. */
const turno = comTodasAsChaves(Object.keys(camposDoTurno), "o turno completo").pipe(z.object(camposDoTurno).strict());

const camposDaConfiguracao = {
  childFreeMaxAge: idade,
  childPaidMaxAge: idade,
  occupancyWarningPct: z.number().int().min(1).max(100),
  guestDeadlineAlertDays: diasDeAviso,
  installmentAlertDays: diasDeAviso,
  shifts: z.array(turno).max(TURNOS.length),
};

export const configuracaoSchema = comTodasAsChaves(Object.keys(camposDaConfiguracao), "a configuração completa").pipe(
  z.object(camposDaConfiguracao).strict().superRefine(({ childFreeMaxAge, childPaidMaxAge, shifts }, ctx) => {
    if (childFreeMaxAge !== null && childPaidMaxAge !== null && childFreeMaxAge >= childPaidMaxAge) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "A idade pagante precisa ser maior que a idade isenta." });
    }
    if (new Set(shifts.map((s) => s.shift)).size !== shifts.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Cada turno aparece uma vez só." });
    }
  }),
);

export type Configuracao = z.output<typeof configuracaoSchema>;
