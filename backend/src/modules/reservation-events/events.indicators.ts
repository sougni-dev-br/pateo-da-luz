import type { Prisma } from "@prisma/client";

import { agrupar, mesDe, taxa } from "../reservations/indicators.js";
import { somar } from "../reservations/reservations.consumption.js";
import { ETAPAS, MOTIVOS_DE_PERDA, totaisDoEvento, type Etapa, type MotivoDePerda } from "./events.rules.js";

// Funil dos eventos de um período (pela data da reserva).

const APROVADOS: Etapa[] = ["APROVADO", "CONTRATO_ASSINADO", "REALIZADO"];
const CONTRATADOS: Etapa[] = ["CONTRATO_ASSINADO", "REALIZADO"];

type ItemComPreco = { quantity: Prisma.Decimal; unitPrice: Prisma.Decimal | null };
export type ReservaComEvento = {
  date: Date; adults: number; childrenPaid: number; courtesyPeople: number;
  event: null | {
    commercialStatus: Etapa; lostReason: MotivoDePerda | null;
    /** Não comparecimento com devolução registrada sai da receita contratada. */
    refundDate: Date | null;
    /** Os campos de preço só são lidos para quem pode ver valores. */
    pricePerPerson?: Prisma.Decimal | null; discountAmount?: Prisma.Decimal; minGuests?: number | null; finalGuests?: number | null; items?: ItemComPreco[];
  };
};

type ComEvento = ReservaComEvento & { event: NonNullable<ReservaComEvento["event"]> };

const totalDe = ({ event, adults, childrenPaid, courtesyPeople }: ComEvento) => totaisDoEvento({
  pricePerPerson: event.pricePerPerson!, discountAmount: event.discountAmount!, minGuests: event.minGuests!, finalGuests: event.finalGuests!,
  items: event.items!, reservation: { adults, childrenPaid, courtesyPeople },
}).total;

function receita(lista: ComEvento[]) {
  const totais = lista.map(totalDe);
  const informados = totais.filter((t): t is number => t !== null);
  // Soma em decimal: centavos em ponto flutuante não fecham.
  return { revenue: informados.reduce((soma, t) => soma.plus(t), somar([])).toNumber(), withoutValue: totais.length - informados.length };
}

export function indicadoresDeEventos(reservas: ReservaComEvento[], comValores: boolean) {
  const eventos = reservas.filter((r): r is ComEvento => r.event !== null);
  const em = (etapas: Etapa[]) => eventos.filter((r) => etapas.includes(r.event.commercialStatus));
  const aprovados = em(APROVADOS).length;
  const perdidos = em(["PERDIDO"]);
  return {
    byStatus: Object.fromEntries(ETAPAS.map((etapa) => [etapa, em([etapa]).length])),
    // Orçamento ainda em aberto não é ganho nem perda.
    conversion: { approvedOrBeyond: aprovados, lost: perdidos.length, open: eventos.length - aprovados - perdidos.length, rate: taxa(aprovados, aprovados + perdidos.length) },
    lostByReason: MOTIVOS_DE_PERDA
      .map((reason) => ({ reason, events: perdidos.filter((r) => r.event.lostReason === reason).length }))
      .filter((m) => m.events > 0)
      .sort((a, b) => b.events - a.events),
    contractedByMonth: agrupar(em(CONTRATADOS).filter((r) => !r.event.refundDate), (r) => mesDe(r.date))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, lista]) => ({ month, events: lista.length, ...(comValores ? receita(lista) : {}) })),
  };
}
