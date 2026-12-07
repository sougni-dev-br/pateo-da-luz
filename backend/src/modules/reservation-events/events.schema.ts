import { z } from "zod";

import { comTodasAsChaves, limpar, opcional, texto } from "../../shared/zod-texto.js";
import { MAX_DESCRICAO, preco, quantidade, valorPago } from "../reservations/reservations.consumption.schema.js";
import { dataDoDia } from "../reservations/reservations.rules.js";
import { dia, hora, instante } from "../reservations/reservations.schema.js";
import { ETAPAS, MOTIVOS_DE_PERDA } from "./events.rules.js";

const MAX_PESSOAS = 2000;
const MAX_ITENS = 200;
const MAX_PROGRAMACAO = 100;
const MAX_DESCONTO = 10_000_000;

const versao = instante("versão inválida");
const convidados = z.number().int().min(0).max(MAX_PESSOAS).nullable();
const diaOpcional = z.union([dia, z.literal("")]).nullable().transform((v) => (v ? v : null));

/** Só http e https: o link é aberto pela tela, e um "javascript:" rodaria na sessão de quem clicasse. */
const link = opcional(500).refine((v) => {
  if (v === null) return true;
  if (!/^https?:\/\//i.test(v)) return false;
  try {
    return Boolean(new URL(v).hostname);
  } catch {
    return false;
  }
}, "use um link completo, começando com https://");

const camposDoEvento = {
  updatedAt: versao.nullable(),
  packageName: opcional(120),
  menuDescription: opcional(4000),
  minGuests: convidados,
  guestConfirmDeadline: diaOpcional,
  finalGuests: convidados,
  responsibleUserId: opcional(40),
  documentUrl: link,
};

/** Preço e desconto são opcionais: quem não vê valores não os envia, e o que está gravado fica. */
const valoresDoEvento = {
  pricePerPerson: preco.nullable().optional(),
  discountAmount: z.number().min(0).max(MAX_DESCONTO).refine((v) => Math.round(v * 100) / 100 === v, "use no máximo 2 casas decimais").optional(),
};

export const eventoSchema = comTodasAsChaves(Object.keys(camposDoEvento), "o orçamento completo")
  .pipe(z.object({ ...camposDoEvento, ...valoresDoEvento }).strict());

const item = z
  .object({
    kind: z.enum(["CARDAPIO", "EXTRA"]), dishId: opcional(40), description: opcional(MAX_DESCRICAO), quantity: quantidade,
    unitPrice: preco.nullish().transform((v) => v ?? null),
  })
  .strict()
  .refine((i) => i.dishId || i.description, "informe o prato ou a descrição do item")
  .refine((i) => (i.kind === "EXTRA") === (i.unitPrice !== null), "extra tem preço; item do cardápio já está no valor por pessoa");

export const itensSchema = z.object({ updatedAt: versao, items: z.array(item).max(MAX_ITENS, `no máximo ${MAX_ITENS} itens`) }).strict();

const momento = z.object({ time: hora, label: texto(120).transform(limpar).pipe(z.string().min(1, "descreva o momento")) }).strict();

export const programacaoSchema = z
  .object({ updatedAt: versao, items: z.array(momento).max(MAX_PROGRAMACAO, `no máximo ${MAX_PROGRAMACAO} linhas`) })
  .strict();

export const etapaSchema = z
  .object({ updatedAt: versao, status: z.enum(ETAPAS), lostReason: z.enum(MOTIVOS_DE_PERDA).optional(), notes: opcional(300) })
  .strict()
  .superRefine(({ status, lostReason, notes }, ctx) => {
    const perdido = status === "PERDIDO";
    if (perdido && !lostReason) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Informe o motivo da perda." });
    if (!perdido && (lostReason || notes)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Motivo da perda só vale para evento perdido." });
  });

const camposDaParcela = { kind: z.enum(["SINAL", "PARCELA"]), amount: valorPago, dueDate: dia, notes: opcional(500) };

/** Lançar exige a versão do evento: o segundo toque encontra a versão já trocada e não duplica. */
export const novaParcelaSchema = z.object({ eventUpdatedAt: versao, ...camposDaParcela }).strict();

const camposDaEdicao = { updatedAt: versao, ...camposDaParcela };
export const edicaoDeParcelaSchema = comTodasAsChaves(Object.keys(camposDaEdicao), "a parcela completa").pipe(z.object(camposDaEdicao).strict());

export const pagamentoDeParcelaSchema = z.object({ updatedAt: versao, paidDate: dia, paymentMethodId: opcional(40) }).strict();

export const versaoSchema = z.object({ updatedAt: versao }).strict();

/** `refund: null` remove a devolução registrada. */
export const devolucaoSchema = z
  .object({ updatedAt: versao, refund: z.object({ date: dia, amount: valorPago, notes: opcional(300) }).strict().nullable() })
  .strict();

export const listaDeEventosSchema = z
  .object({ from: dia.optional(), to: dia.optional(), status: z.enum(ETAPAS).optional(), responsibleUserId: texto(40).optional() })
  .strict()
  .refine(({ from, to }) => !from || !to || dataDoDia(from) <= dataDoDia(to), "O início do período vem antes do fim.");

export type DadosDoEvento = z.output<typeof eventoSchema>;
export type ItensDoEvento = z.output<typeof itensSchema>;
export type Programacao = z.output<typeof programacaoSchema>;
export type MudancaDeEtapa = z.output<typeof etapaSchema>;
export type NovaParcela = z.output<typeof novaParcelaSchema>;
export type EdicaoDeParcela = z.output<typeof edicaoDeParcelaSchema>;
export type PagamentoDeParcela = z.output<typeof pagamentoDeParcelaSchema>;
export type FiltroDeEventos = z.output<typeof listaDeEventosSchema>;
export type Devolucao = z.output<typeof devolucaoSchema>;
