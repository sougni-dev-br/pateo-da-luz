import { z } from "zod";

import { comTodasAsChaves, instante, limpar, opcional, telefone, telefoneOpcional, texto } from "../../shared/zod-texto.js";
import { CANAIS_DE_CONTATO } from "../customers/customers.schema.js";
import { MOTIVOS_DE_PERDA } from "../reservation-events/events.rules.js";
import { valorPago } from "./reservations.consumption.schema.js";
import { COMANDAS, dataDoDia, diaDe, hojeEmSaoPaulo, STATUS, totalPrevisto, TURNOS } from "./reservations.rules.js";

const ANO_MINIMO = 2020;
const ANOS_A_FRENTE = 3;
const MAX_PESSOAS = 2000;
export const MAX_DIAS_NA_AGENDA = 42; // um mês em grade de seis semanas

export const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "data inválida").refine((v) => {
  const data = dataDoDia(v);
  if (Number.isNaN(data.getTime()) || diaDe(data) !== v) return false;
  const ano = data.getUTCFullYear();
  return ano >= ANO_MINIMO && ano <= Number(hojeEmSaoPaulo().slice(0, 4)) + ANOS_A_FRENTE;
}, "data inválida");

export const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "hora inválida (use HH:MM)");
const horaOpcional = z.union([hora, z.literal("")]).nullish().transform((v) => v || null);
export { instante };
const pessoas = z.number().int().min(0).max(MAX_PESSOAS);
const id = texto(40).pipe(z.string().min(1, "obrigatório"));
const motivo = texto(300).transform((v) => v.trim());

/** Sinal já recebido: só registro. A ordem das chaves é a que `sinalDe` devolve. */
const sinal = z
  .object({
    amount: valorPago,
    date: dia.refine((v) => v <= hojeEmSaoPaulo(), "a data do sinal não pode ser futura"),
    paymentMethodId: id,
    notes: opcional(500),
  })
  .strict();

const campos = {
  typeId: id,
  date: dia,
  shift: z.enum(TURNOS),
  arrivalTime: horaOpcional,
  adults: pessoas,
  childrenPaid: pessoas.default(0),
  childrenFree: pessoas.default(0),
  areaId: opcional(40),
  tables: opcional(60),
  channel: z.enum(CANAIS_DE_CONTATO).nullish().transform((v) => v ?? null),
  occasion: opcional(120),
  onSiteContactName: opcional(120),
  onSiteContactPhone: telefoneOpcional,
  dietaryRestrictions: opcional(500),
  needsHighChair: z.boolean().default(false),
  needsAccessibility: z.boolean().default(false),
  bringsCake: z.boolean().default(false),
  needsDecoration: z.boolean().default(false),
  notes: opcional(2000),
  billingMode: z.enum(COMANDAS).nullish().transform((v) => v ?? null),
  /** Quantas das pessoas que pagariam (adultos e crianças pagantes) entram sem pagar. */
  courtesyPeople: pessoas.default(0),
  /** Motivo, ou cortesias que não são de pessoa (bolo, sobremesa...). */
  courtesyNotes: opcional(300),
  deposit: sinal.nullish().transform((v) => v ?? null),
};

type ComPessoas = { adults: number; childrenPaid: number; childrenFree: number; courtesyPeople: number };
const comAlguem = (dados: ComPessoas, ctx: z.RefinementCtx) => {
  if (totalPrevisto(dados) < 1) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "A reserva precisa de pelo menos 1 pessoa." });
  if (dados.courtesyPeople > dados.adults + dados.childrenPaid) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "As cortesias não podem passar do número de adultos e crianças pagantes." });
  }
};

const clienteDaReserva = z.object({
  phone: telefone,
  /** Só é usado quando o telefone ainda não está cadastrado. */
  name: texto(120).transform(limpar).optional(),
  isWhatsapp: z.boolean().default(true),
  sourceId: opcional(40),
}).strict();

export const novaReservaSchema = z
  .object({
    ...campos,
    clientRequestId: z.string().regex(/^[A-Za-z0-9-]{8,64}$/, "identificador inválido").optional(),
    customerId: id.optional(),
    customer: clienteDaReserva.optional(),
  })
  .strict()
  .superRefine((dados, ctx) => {
    comAlguem(dados, ctx);
    if (Boolean(dados.customerId) === Boolean(dados.customer)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Informe o cliente: pelo telefone ou escolhendo um já cadastrado." });
    }
  });

/** `updatedAt` é a versão que a tela leu: sem ela, uma tela antiga apagaria a edição de outra pessoa. */
const camposDaEdicao = { ...campos, updatedAt: instante("versão da reserva inválida") };

/** Cliente e status não mudam por aqui. */
export const edicaoDeReservaSchema = comTodasAsChaves(Object.keys(camposDaEdicao), "a reserva completa")
  .pipe(
    z.object({
      ...camposDaEdicao,
      /** O formulário não recebeu o sinal: o gravado fica como está. */
      keepDeposit: z.literal(true).optional(),
    }).strict().superRefine(comAlguem).refine((d) => !d.keepDeposit || d.deposit === null, { message: "Para manter o sinal gravado, não envie outro." }),
  );

export const buscaPorTelefoneSchema = z.object({ phone: telefone }).strict();

export const mudancaDeStatusSchema = z
  .object({
    status: z.enum(["CONFIRMADA", "CONCLUIDA", "CANCELADA", "NO_SHOW"]),
    reason: motivo.optional(),
    /** Exigido ao cancelar uma reserva que tem evento em aberto. */
    lostReason: z.enum(MOTIVOS_DE_PERDA).optional(),
  })
  .strict()
  .superRefine(({ status, reason }, ctx) => {
    if (status === "CANCELADA" && !reason) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Informe o motivo do cancelamento." });
  });

export const checkInSchema = z
  .object({ actualPeople: z.number().int().min(1).max(MAX_PESSOAS).optional(), arrivedAt: instante("hora de chegada inválida").optional() })
  .strict();

export const desfazerSchema = z
  .object({ from: z.enum(STATUS), reason: motivo.pipe(z.string().min(3, "informe o motivo")) })
  .strict();

const UM_DIA_EM_MS = 86_400_000;

export const agendaSchema = z
  .object({ from: dia, to: dia, shift: z.enum(TURNOS).optional(), status: z.enum(STATUS).optional(), typeId: id.optional(), areaId: id.optional() })
  .strict()
  .superRefine(({ from, to }, ctx) => {
    const dias = (dataDoDia(to).getTime() - dataDoDia(from).getTime()) / UM_DIA_EM_MS + 1;
    if (dias < 1 || dias > MAX_DIAS_NA_AGENDA) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Escolha um período de 1 a ${MAX_DIAS_NA_AGENDA} dias.` });
    }
  });

export type Sinal = z.output<typeof sinal>;
export type NovaReserva = z.output<typeof novaReservaSchema>;
export type EdicaoDeReserva = z.output<typeof edicaoDeReservaSchema>;
export type MudancaDeStatus = z.output<typeof mudancaDeStatusSchema>;
export type CheckIn = z.output<typeof checkInSchema>;
export type Desfazer = z.output<typeof desfazerSchema>;
export type FiltroDaAgenda = z.output<typeof agendaSchema>;

const MAX_DIAS_NOS_INDICADORES = 731;
const diasEntre = (de: string, ate: string) => (dataDoDia(ate).getTime() - dataDoDia(de).getTime()) / 86_400_000;

export const periodoSchema = z
  .object({ from: dia.optional(), to: dia.optional() })
  .strict()
  .refine(({ from, to }) => Boolean(from) === Boolean(to), "Informe o início e o fim do período.")
  .refine(({ from, to }) => !from || !to || diasEntre(from, to) >= 0, "O início do período vem antes do fim.")
  .refine(({ from, to }) => !from || !to || diasEntre(from, to) < MAX_DIAS_NOS_INDICADORES, "O período máximo é de dois anos.");

export type Periodo = z.output<typeof periodoSchema>;
