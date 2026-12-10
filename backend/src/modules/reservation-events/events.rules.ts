import { Prisma } from "@prisma/client";

import { somar, subtotalDe } from "../reservations/reservations.consumption.js";
import type { Status } from "../reservations/reservations.rules.js";

// Regras do evento que não dependem de banco. Valores são só registro: nada vai para Caixa ou DRE.

export const ETAPAS = ["ORCAMENTO", "ORCAMENTO_ENVIADO", "APROVADO", "CONTRATO_ASSINADO", "REALIZADO", "PERDIDO"] as const;
export const MOTIVOS_DE_PERDA = ["PRECO", "DATA", "CONCORRENTE", "DESISTENCIA", "OUTRO"] as const;
export type Etapa = (typeof ETAPAS)[number];
export type MotivoDePerda = (typeof MOTIVOS_DE_PERDA)[number];

export const ROTULO_DA_ETAPA: Record<Etapa, string> = {
  ORCAMENTO: "Orçamento", ORCAMENTO_ENVIADO: "Orçamento enviado", APROVADO: "Aprovado",
  CONTRATO_ASSINADO: "Contrato assinado", REALIZADO: "Realizado", PERDIDO: "Perdido",
};

export const ROTULO_DO_MOTIVO: Record<MotivoDePerda, string> = {
  PRECO: "Preço", DATA: "Data", CONCORRENTE: "Concorrente", DESISTENCIA: "Desistência", OUTRO: "Outro",
};

/** Só para a frente, podendo pular etapas; "perdido" sai de qualquer uma antes de "realizado". */
export const PROXIMOS_DO_EVENTO: Record<Etapa, Etapa[]> = {
  ORCAMENTO: ["ORCAMENTO_ENVIADO", "APROVADO", "CONTRATO_ASSINADO", "REALIZADO", "PERDIDO"],
  ORCAMENTO_ENVIADO: ["APROVADO", "CONTRATO_ASSINADO", "REALIZADO", "PERDIDO"],
  APROVADO: ["CONTRATO_ASSINADO", "REALIZADO", "PERDIDO"],
  CONTRATO_ASSINADO: ["REALIZADO", "PERDIDO"],
  REALIZADO: [],
  PERDIDO: [],
};

const NO_RESTAURANTE: Status[] = ["CHEGOU", "CONCLUIDA"];

export function erroDeEtapa(de: Etapa, para: Etapa, reserva: Status): string | null {
  if (!PROXIMOS_DO_EVENTO[de].includes(para)) return `Um evento "${ROTULO_DA_ETAPA[de]}" não pode passar para "${ROTULO_DA_ETAPA[para]}".`;
  if (para === "PERDIDO") return NO_RESTAURANTE.includes(reserva) ? "A reserva já chegou: este evento não pode ser dado como perdido." : null;
  if (para === "REALIZADO" && !NO_RESTAURANTE.includes(reserva)) return "O evento só é dado como realizado depois do check-in da reserva.";
  if (reserva === "CANCELADA" || reserva === "NO_SHOW") return "A reserva deste evento não está ativa: corrija a reserva antes.";
  return null;
}

type ItemComPreco = { quantity: Prisma.Decimal; unitPrice: Prisma.Decimal | null };

export const somaDosExtras = (itens: ItemComPreco[]) =>
  somar(itens.filter((i) => i.unitPrice !== null).map((i) => subtotalDe(i.quantity.toNumber(), i.unitPrice!.toNumber())));

type ParaTotal = {
  pricePerPerson: Prisma.Decimal | null; discountAmount: Prisma.Decimal; minGuests: number | null; finalGuests: number | null;
  items: ItemComPreco[]; reservation: { adults: number; childrenPaid: number; courtesyPeople: number };
};

/** Pacote por pessoa que paga (nunca abaixo do mínimo garantido) mais extras, menos o desconto. */
export function totaisDoEvento({ pricePerPerson, discountAmount, minGuests, finalGuests, items, reservation }: ParaTotal) {
  const pagantes = (finalGuests ?? reservation.adults + reservation.childrenPaid) - reservation.courtesyPeople;
  const billableGuests = Math.max(0, minGuests ?? 0, pagantes);
  const pacote = (pricePerPerson ?? new Prisma.Decimal(0)).times(billableGuests);
  const extras = somaDosExtras(items);
  const semNada = pricePerPerson === null && !items.some((i) => i.unitPrice !== null);
  return {
    billableGuests,
    packageAmount: pacote.toNumber(),
    extrasAmount: extras.toNumber(),
    discountAmount: discountAmount.toNumber(),
    total: semNada ? null : Prisma.Decimal.max(0, pacote.plus(extras).minus(discountAmount)).toNumber(),
  };
}

type Parcela = { status: "PENDENTE" | "PAGO" | "CANCELADO"; amount: Prisma.Decimal; dueDate: Date };

/** "Atrasada" não é gravada: é a pendente com vencimento anterior a hoje. */
export const atrasada = ({ status, dueDate }: { status: string; dueDate: Date }, hoje: string) =>
  status === "PENDENTE" && dueDate.toISOString().slice(0, 10) < hoje;

export function resumoDasParcelas(total: number | null, parcelas: Parcela[]) {
  const validas = parcelas.filter((p) => p.status !== "CANCELADO");
  const combinado = somar(validas.map((p) => p.amount));
  const pago = somar(validas.filter((p) => p.status === "PAGO").map((p) => p.amount));
  const falta = (valor: Prisma.Decimal) => (total === null ? null : new Prisma.Decimal(total).minus(valor).toNumber());
  return { total, scheduled: combinado.toNumber(), paid: pago.toNumber(), balance: falta(pago), unscheduled: falta(combinado) };
}
