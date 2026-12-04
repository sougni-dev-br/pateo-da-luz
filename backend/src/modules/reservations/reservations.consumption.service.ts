import { Prisma } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { normalizeText } from "../../shared/utils/normalize-text.js";
import { isLegacyInstallmentPaymentMethodName } from "../../shared/utils/payment-methods.js";
import type { Autor } from "../customers/customers.service.js";
import { auditLog } from "../security/security-utils.js";
import { somar, subtotalDe } from "./reservations.consumption.js";
import { MAX_DESCRICAO, MAX_FORMA, type Consumo } from "./reservations.consumption.schema.js";
import { ErroDeReserva, MUDOU_NO_CAMINHO, NAO_ENCONTRADA } from "./reservations.errors.js";
import { fichaDaReserva } from "./reservations.queries.js";
import type { Status } from "./reservations.rules.js";

const COM_CONSUMO: Status[] = ["CHEGOU", "CONCLUIDA"];
const PRATOS_POR_BUSCA = 20;

const unicos = (ids: Array<string | null>) => [...new Set(ids.filter((id): id is string => Boolean(id)))];

export const PRATO = { id: true, name: true, isActive: true, fichaDeBuffet: true, fichaDeProducao: true, menu: true, alsoMenu: true } as const;
export const FORMA = { id: true, name: true, isActive: true, type: true } as const;

type PratoDoCadastro = { isActive: boolean; fichaDeBuffet: boolean; fichaDeProducao: boolean; menu: string; alsoMenu: string | null };
type FormaDoCadastro = { name: string; isActive: boolean; type: string };

/** Prato do salão: fichas de buffet, de produção e só de delivery não são vendidas na mesa. */
export const vendidoNaMesa = (p: PratoDoCadastro) =>
  p.isActive && !p.fichaDeBuffet && !p.fichaDeProducao && [p.menu, p.alsoMenu].includes("CARDAPIO");

/** Reembolso e as parceladas antigas existem só para compras. */
export const recebeDaMesa = (f: FormaDoCadastro) => f.isActive && f.type !== "REIMBURSEMENT" && !isLegacyInstallmentPaymentMethodName(f.name);

/** Só entra o que a tela oferece; o que o lançamento já usava continua valendo mesmo que tenha saído da lista. */
export function conferirUsados<T extends { id: string }>(pedidos: string[], achados: T[], jaUsados: Array<string | null>, vale: (a: T) => boolean, nome: string) {
  const porId = new Map(achados.map((a) => [a.id, a]));
  for (const id of pedidos) {
    const achado = porId.get(id);
    if (!achado || (!vale(achado) && !jaUsados.includes(id))) throw new ErroDeReserva(400, `${nome} não está disponível para a mesa.`);
  }
  return porId;
}

async function reservaParaLancar(id: string, updatedAt: string) {
  const atual = await prisma.reservation.findUnique({
    where: { id },
    include: {
      customer: { select: { anonymizedAt: true } },
      consumptionItems: { select: { dishId: true, subtotal: true } },
      payments: { select: { paymentMethodId: true, methodLabel: true, amount: true } },
    },
  });
  if (!atual) throw new ErroDeReserva(404, NAO_ENCONTRADA);
  if (!COM_CONSUMO.includes(atual.status)) throw new ErroDeReserva(409, "O consumo é lançado depois do check-in.");
  if (atual.customer.anonymizedAt) throw new ErroDeReserva(409, "O cliente desta reserva foi anonimizado: ela não pode ser alterada.");
  if (Date.parse(updatedAt) !== atual.updatedAt.getTime()) throw new ErroDeReserva(409, MUDOU_NO_CAMINHO);
  return atual;
}

async function montarLinhas(reservationId: string, { items, payments }: Consumo, atual: Awaited<ReturnType<typeof reservaParaLancar>>) {
  const idsDePratos = unicos(items.map((i) => i.dishId));
  const idsDeFormas = unicos(payments.map((p) => p.paymentMethodId));
  const [pratos, formas] = await Promise.all([
    prisma.dish.findMany({ where: { id: { in: idsDePratos } }, select: PRATO }),
    prisma.paymentMethod.findMany({ where: { id: { in: idsDeFormas } }, select: FORMA }),
  ]);
  const prato = conferirUsados(idsDePratos, pratos, atual.consumptionItems.map((i) => i.dishId), vendidoNaMesa, "Prato");
  const forma = conferirUsados(idsDeFormas, formas, atual.payments.map((p) => p.paymentMethodId), recebeDaMesa, "Forma de pagamento");
  // O lançamento guarda o nome da época: renomear o cadastro não reescreve o que já foi pago.
  const nomeDaEpoca = new Map(atual.payments.map((p) => [p.paymentMethodId, p.methodLabel]));
  const nomeDaForma = (id: string) => nomeDaEpoca.get(id) ?? forma.get(id)!.name.slice(0, MAX_FORMA);
  return {
    itens: items.map((i, sortOrder) => ({
      reservationId, sortOrder, dishId: i.dishId, quantity: i.quantity, unitPrice: i.unitPrice,
      description: i.description ?? prato.get(i.dishId!)!.name.slice(0, MAX_DESCRICAO),
      subtotal: subtotalDe(i.quantity, i.unitPrice),
    })),
    pagamentos: payments.map((p, sortOrder) => ({
      reservationId, sortOrder, paymentMethodId: p.paymentMethodId, amount: p.amount,
      methodLabel: p.paymentMethodId ? nomeDaForma(p.paymentMethodId) : p.methodLabel!,
    })),
  };
}

type Linhas = { itens: Array<{ subtotal: Prisma.Decimal }>; pagamentos: Array<{ amount: Prisma.Decimal | number }> };

/** Só contagens e valores: é o que permite saber o que havia antes sem levar texto livre para a auditoria. */
const paraAuditoria = ({ itens, pagamentos }: Linhas) => ({
  itens: itens.length, pagamentos: pagamentos.length,
  total: somar(itens.map((i) => i.subtotal)).toFixed(2),
  pago: somar(pagamentos.map((p) => new Prisma.Decimal(p.amount))).toFixed(2),
});

export async function salvarConsumo(id: string, dados: Consumo, autor: Autor) {
  const atual = await reservaParaLancar(id, dados.updatedAt);
  const { itens, pagamentos } = await montarLinhas(id, dados, atual);

  await prisma.$transaction(async (tx) => {
    // O UPDATE vem primeiro: trava a reserva e muda a versão antes de substituir as linhas.
    const { count } = await tx.reservation.updateMany({
      where: { id, status: atual.status, updatedAt: atual.updatedAt, customer: { anonymizedAt: null } },
      data: { pdvSaleRef: dados.pdvSaleRef },
    });
    if (count === 0) throw new ErroDeReserva(409, MUDOU_NO_CAMINHO);
    await tx.reservationConsumptionItem.deleteMany({ where: { reservationId: id } });
    await tx.reservationPayment.deleteMany({ where: { reservationId: id } });
    if (itens.length) await tx.reservationConsumptionItem.createMany({ data: itens });
    if (pagamentos.length) await tx.reservationPayment.createMany({ data: pagamentos });
    // A versão conferida acima garante que `atual` ainda é o que acabou de ser apagado.
    await auditLog({
      ...autor, action: "SAVE_RESERVATION_CONSUMPTION", entity: "Reservation", entityId: id,
      previousValue: paraAuditoria({ itens: atual.consumptionItems, pagamentos: atual.payments }),
      newValue: paraAuditoria({ itens, pagamentos }),
    }, tx);
  });
  return fichaDaReserva(id);
}

/** Pratos do salão, com o preço de venda e nada de custo: quem atende não precisa de Fichas Técnicas. */
export async function buscarPratos(q: string) {
  const termo = normalizeText(q);
  if (!termo) return [];
  const pratos = await prisma.dish.findMany({
    where: { isActive: true, fichaDeBuffet: false, fichaDeProducao: false, OR: [{ menu: "CARDAPIO" }, { alsoMenu: "CARDAPIO" }] },
    select: { id: true, name: true, salePriceDefault: true },
    orderBy: { name: "asc" },
  });
  // O cardápio é pequeno: filtrar aqui ignora acentos sem depender de extensão do banco.
  return pratos
    .filter((p) => normalizeText(p.name).includes(termo))
    .slice(0, PRATOS_POR_BUSCA)
    .map((p) => ({ id: p.id, name: p.name, price: p.salePriceDefault?.toNumber() ?? null }));
}

export async function formasDePagamento() {
  const formas = await prisma.paymentMethod.findMany({
    where: { isActive: true, type: { not: "REIMBURSEMENT" } }, select: { id: true, name: true }, orderBy: { name: "asc" },
  });
  return formas.filter((f) => !isLegacyInstallmentPaymentMethodName(f.name));
}
