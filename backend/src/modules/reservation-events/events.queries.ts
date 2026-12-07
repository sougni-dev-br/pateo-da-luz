import { prisma } from "../../config/database.js";
import { subtotalDe } from "../reservations/reservations.consumption.js";
import { ErroDeReserva } from "../reservations/reservations.errors.js";
import { dataDoDia, diaDe, hojeEmSaoPaulo, totalPrevisto, type Status } from "../reservations/reservations.rules.js";
import { sinalComoParcela } from "../reservations/reservations.deposit.js";
import { reservaDoEvento, SEM_EVENTO } from "./events.load.js";
import { atrasada, erroDeEtapa, PROXIMOS_DO_EVENTO, resumoDasParcelas, totaisDoEvento } from "./events.rules.js";
import type { FiltroDeEventos } from "./events.schema.js";

const LIMITE = 500;
const DIAS_ATRAS = 90;
const DIAS_A_FRENTE = 3 * 366;
const UM_DIA_EM_MS = 86_400_000;
const ATIVAS: Status[] = ["PRE_RESERVA", "CONFIRMADA", "CHEGOU", "CONCLUIDA"];
const AGUARDANDO: Status[] = ["PRE_RESERVA", "CONFIRMADA"];

const daqui = (dias: number) => diaDe(new Date(dataDoDia(hojeEmSaoPaulo()).getTime() + dias * UM_DIA_EM_MS));

type ReservaResumida = {
  id: string; code: string; date: Date; shift: string; status: string; adults: number; childrenPaid: number; childrenFree: number;
  actualPeople: number | null; customer: { name: string }; type: { name: string };
};

const resumoDaReserva = (r: ReservaResumida) => ({
  reservationId: r.id, code: r.code, date: diaDe(r.date), shift: r.shift, reservationStatus: r.status, typeName: r.type.name,
  customerName: r.customer.name, people: r.actualPeople ?? totalPrevisto(r),
});

async function nomesDe(ids: Array<string | null>) {
  const unicos = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  const usuarios = await prisma.user.findMany({ where: { id: { in: unicos } }, select: { id: true, name: true } });
  const nomes = new Map(usuarios.map((u) => [u.id, u.name]));
  return (id: string | null) => (id ? nomes.get(id) ?? null : null);
}

type Evento = NonNullable<Awaited<ReturnType<typeof buscarEvento>>>;

const buscarEvento = (reservationId: string) =>
  prisma.reservationEvent.findUnique({
    where: { reservationId },
    include: { items: { orderBy: { sortOrder: "asc" } }, schedule: { orderBy: { sortOrder: "asc" } }, statusHistory: { orderBy: { createdAt: "desc" } } },
  });

/** Sem permissão de valores, preço, desconto, subtotais e totais nem chegam à resposta. */
function eventoParaTela(evento: Evento, reserva: Awaited<ReturnType<typeof reservaDoEvento>>, nomeDe: (id: string | null) => string | null, comValores: boolean) {
  const devolucao = evento.refundDate
    ? { refund: { date: diaDe(evento.refundDate), amount: evento.refundAmount?.toNumber() ?? null, notes: evento.refundNotes } }
    : { refund: null };
  const valores = comValores
    ? { pricePerPerson: evento.pricePerPerson?.toNumber() ?? null, discountAmount: evento.discountAmount.toNumber(), totals: totaisDoEvento({ ...evento, reservation: reserva }), ...devolucao }
    : {};
  return {
    commercialStatus: evento.commercialStatus, lostReason: evento.lostReason, lostNotes: evento.lostNotes,
    packageName: evento.packageName, menuDescription: evento.menuDescription, minGuests: evento.minGuests, finalGuests: evento.finalGuests,
    guestConfirmDeadline: evento.guestConfirmDeadline ? diaDe(evento.guestConfirmDeadline) : null,
    responsibleUserId: evento.responsibleUserId, responsibleName: nomeDe(evento.responsibleUserId), documentUrl: evento.documentUrl,
    updatedAt: evento.updatedAt,
    // Sem valores, só se sabe que houve devolução: data, valor e observação ficam de fora.
    hasRefund: evento.refundDate !== null,
    nextStatuses: PROXIMOS_DO_EVENTO[evento.commercialStatus].filter((para) => !erroDeEtapa(evento.commercialStatus, para, reserva.status)),
    items: evento.items.map((i) => ({
      kind: i.kind, dishId: i.dishId, description: i.description, quantity: i.quantity.toNumber(),
      ...(comValores
        ? { unitPrice: i.unitPrice?.toNumber() ?? null, subtotal: i.unitPrice ? subtotalDe(i.quantity.toNumber(), i.unitPrice.toNumber()).toNumber() : null }
        : {}),
    })),
    schedule: evento.schedule.map((s) => ({ time: s.time, label: s.label })),
    history: evento.statusHistory.map((h) => ({ fromStatus: h.fromStatus, toStatus: h.toStatus, reason: h.reason, userName: nomeDe(h.userId), createdAt: h.createdAt })),
    ...valores,
  };
}

export async function fichaDoEvento(reservationId: string, comValores: boolean) {
  const [reserva, evento] = await Promise.all([reservaDoEvento(reservationId), buscarEvento(reservationId)]);
  // Quem só tem Eventos não chega aos dados de uma reserva comum.
  if (!evento && !reserva.type.isEvent) throw new ErroDeReserva(404, SEM_EVENTO);
  const nomeDe = await nomesDe(evento ? [evento.responsibleUserId, ...evento.statusHistory.map((h) => h.userId)] : []);
  const { customer: c, type, area } = reserva;
  return {
    canSeeValues: comValores,
    reservation: {
      id: reserva.id, code: reserva.code, date: diaDe(reserva.date), shift: reserva.shift, arrivalTime: reserva.arrivalTime, status: reserva.status,
      adults: reserva.adults, childrenPaid: reserva.childrenPaid, childrenFree: reserva.childrenFree, actualPeople: reserva.actualPeople,
      expectedPeople: totalPrevisto(reserva), typeName: type.name, isEventType: type.isEvent, areaName: area?.name ?? null,
      customer: { id: c.id, name: c.name, phone: c.phone, isWhatsapp: c.isWhatsapp, anonymized: c.anonymizedAt !== null },
    },
    event: evento ? eventoParaTela(evento, reserva, nomeDe, comValores) : null,
  };
}

/** Funil comercial, mais as reservas de tipo evento que ainda não ganharam orçamento. */
/** Com só uma das pontas escolhida, a outra acompanha: o intervalo nunca sai invertido. */
function pontas({ from, to }: Pick<FiltroDeEventos, "from" | "to">) {
  const hoje = daqui(0);
  const maisDias = (dia: string, dias: number) => diaDe(new Date(dataDoDia(dia).getTime() + dias * UM_DIA_EM_MS));
  return {
    de: from ?? maisDias(to && to < hoje ? to : hoje, -DIAS_ATRAS),
    ate: to ?? maisDias(from && from > hoje ? from : hoje, DIAS_A_FRENTE),
  };
}

export async function listarEventos({ from, to, status, responsibleUserId }: FiltroDeEventos, comValores: boolean) {
  const { de, ate } = pontas({ from, to });
  const periodo = { gte: dataDoDia(de), lte: dataDoDia(ate) };
  const comCliente = { customer: { select: { name: true } }, type: { select: { name: true } } };
  const [eventos, semOrcamento] = await Promise.all([
    prisma.reservationEvent.findMany({
      where: { commercialStatus: status, responsibleUserId, reservation: { date: periodo } },
      include: { items: true, installments: true, reservation: { include: comCliente } },
      orderBy: [{ reservation: { date: "asc" } }, { createdAt: "asc" }],
      take: LIMITE + 1,
    }),
    prisma.reservation.findMany({
      where: { date: periodo, type: { isEvent: true }, status: { in: ATIVAS }, event: { is: null } },
      include: comCliente,
      orderBy: [{ date: "asc" }, { code: "asc" }],
      take: LIMITE,
    }),
  ]);
  const visiveis = eventos.slice(0, LIMITE);
  const nomeDe = await nomesDe(visiveis.map((e) => e.responsibleUserId));
  const valoresDe = (e: (typeof visiveis)[number]) => {
    const { total } = totaisDoEvento({ ...e, reservation: e.reservation });
    return { total, paid: resumoDasParcelas(total, [...sinalComoParcela(e.reservation), ...e.installments]).paid };
  };
  return {
    canSeeValues: comValores,
    truncated: eventos.length > LIMITE,
    items: visiveis.map((e) => ({
      ...resumoDaReserva(e.reservation), commercialStatus: e.commercialStatus, packageName: e.packageName,
      responsibleName: nomeDe(e.responsibleUserId), finalGuests: e.finalGuests,
      guestConfirmDeadline: e.guestConfirmDeadline ? diaDe(e.guestConfirmDeadline) : null,
      ...(comValores ? valoresDe(e) : {}),
    })),
    withoutProposal: semOrcamento.map(resumoDaReserva),
  };
}

/** Prazo de confirmação de convidados e parcelas vencendo. Sem permissão de valores, `installments` é nulo (não vazio). */
export async function alertasDeEventos(comValores: boolean) {
  const config = await prisma.reservationSettings.findUnique({ where: { id: "singleton" } });
  const hoje = hojeEmSaoPaulo();
  const comCliente = { customer: { select: { name: true } }, type: { select: { name: true } } };
  const prazos = await prisma.reservationEvent.findMany({
    where: {
      finalGuests: null,
      guestConfirmDeadline: { lte: dataDoDia(daqui(config?.guestDeadlineAlertDays ?? 7)) },
      commercialStatus: { notIn: ["PERDIDO", "REALIZADO"] },
      reservation: { status: { in: AGUARDANDO } },
    },
    include: { reservation: { include: comCliente } },
    orderBy: { guestConfirmDeadline: "asc" },
    take: LIMITE,
  });
  const parcelas = comValores
    ? await prisma.reservationEventInstallment.findMany({
        where: { status: "PENDENTE", dueDate: { lte: dataDoDia(daqui(config?.installmentAlertDays ?? 7)) }, event: { commercialStatus: { not: "PERDIDO" } } },
        include: { event: { include: { reservation: { include: comCliente } } } },
        orderBy: { dueDate: "asc" },
        take: LIMITE,
      })
    : null;
  return {
    canSeeValues: comValores,
    guestDeadlines: prazos.map((e) => ({
      ...resumoDaReserva(e.reservation), commercialStatus: e.commercialStatus,
      deadline: diaDe(e.guestConfirmDeadline!), overdue: diaDe(e.guestConfirmDeadline!) < hoje,
    })),
    installments: parcelas?.map((p) => ({
      ...resumoDaReserva(p.event.reservation), installmentId: p.id, kind: p.kind, sequence: p.sequence,
      amount: p.amount.toNumber(), dueDate: diaDe(p.dueDate), overdue: atrasada(p, hoje),
    })) ?? null,
  };
}

export const responsaveisPossiveis = () =>
  prisma.user.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } });
