import { Prisma } from "@prisma/client";
import { z } from "zod";

import { comTodasAsChaves, opcional } from "../../shared/zod-texto.js";

export const MAX_DESCRICAO = 160;
export const MAX_FORMA = 60;
const MAX_ITENS = 200;
const MAX_PAGAMENTOS = 20;
const MAX_QUANTIDADE = 10_000;
const MAX_PRECO = 100_000;
const MAX_PAGAMENTO = 10_000_000;

const comCasas = (casas: number) => (v: number) => new Prisma.Decimal(v).decimalPlaces() <= casas;
export const quantidade = z.number().positive().max(MAX_QUANTIDADE).refine(comCasas(3), "use no máximo 3 casas decimais");
export const preco = z.number().min(0).max(MAX_PRECO).refine(comCasas(2), "use no máximo 2 casas decimais");
export const valorPago = z.number().positive().max(MAX_PAGAMENTO).refine(comCasas(2), "use no máximo 2 casas decimais");

/** Item ligado a um prato ou descrito à mão; o preço é o cobrado, que pode diferir do cardápio. */
const item = z
  .object({ dishId: opcional(40), description: opcional(MAX_DESCRICAO), quantity: quantidade, unitPrice: preco })
  .strict()
  .refine((i) => i.dishId || i.description, "informe o prato ou a descrição do item");

const pagamento = z
  .object({ paymentMethodId: opcional(40), methodLabel: opcional(MAX_FORMA), amount: valorPago })
  .strict()
  .refine((p) => p.paymentMethodId || p.methodLabel, "informe a forma de pagamento");

const campos = {
  updatedAt: z.string().datetime({ offset: true, message: "versão da reserva inválida" }),
  items: z.array(item).max(MAX_ITENS, `no máximo ${MAX_ITENS} itens`),
  payments: z.array(pagamento).max(MAX_PAGAMENTOS, `no máximo ${MAX_PAGAMENTOS} pagamentos`),
  pdvSaleRef: opcional(60),
};

/** O consumo é substituído por inteiro: por isso todas as chaves são obrigatórias. */
export const consumoSchema = comTodasAsChaves(Object.keys(campos), "o consumo completo").pipe(z.object(campos).strict());

export const buscaDePratoSchema = z.object({ q: z.string().trim().min(2, "digite ao menos 2 letras").max(80) }).strict();

export type Consumo = z.output<typeof consumoSchema>;
