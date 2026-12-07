import type { Prisma } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { resumoDoConsumo } from "./reservations.consumption.js";
import { sinalParaTela } from "./reservations.deposit.js";
import { ErroDeReserva, NAO_ENCONTRADA } from "./reservations.errors.js";
import { dataDoDia, DESFAZER, diaDe, lotacao, PROXIMOS, totalPrevisto } from "./reservations.rules.js";
import type { FiltroDaAgenda } from "./reservations.schema.js";

const comRelacoes = {
  type: { select: { id: true, name: true, color: true, isEvent: true } },
  area: { select: { id: true, name: true } },
  customer: { select: { id: true, name: true, phone: true, isWhatsapp: true, anonymizedAt: true } },
  event: { select: { id: true, commercialStatus: true } },
} satisfies Prisma.ReservationInclude;

type ComRelacoes = Prisma.ReservationGetPayload<{ include: typeof comRelacoes }>;

function paraTela(reserva: ComRelacoes) {
  const {
    clientRequestId: _pedido, customerId: _cliente, typeId: _tipo, areaId: _area, createdById: _criou, confirmedById: _confirmou,
    pdvSaleRef: _pdv, customer: { anonymizedAt, ...cliente }, date,
    depositAmount, depositDate, depositMethodId, depositMethodLabel, depositNotes, event, ...dados
  } = reserva;
  const deposit = sinalParaTela({ depositAmount, depositDate, depositMethodId, depositMethodLabel, depositNotes });
  return { ...dados, deposit, hasEvent: Boolean(event), date: diaDe(date), expectedPeople: totalPrevisto(reserva), customer: { ...cliente, anonymized: anonymizedAt !== null } };
}

export async function fichaDaReserva(id: string) {
  const reserva = await prisma.reservation.findUnique({
    where: { id },
    include: {
      ...comRelacoes,
      statusHistory: { orderBy: { createdAt: "desc" } },
      consumptionItems: { orderBy: { sortOrder: "asc" } },
      payments: { orderBy: { sortOrder: "asc" } },
    },
  });
  if (!reserva) throw new ErroDeReserva(404, NAO_ENCONTRADA);
  const { statusHistory, consumptionItems, payments, ...dados } = reserva;
  const ids = [dados.createdById, dados.confirmedById, ...statusHistory.map((h) => h.userId)].filter((v): v is string => Boolean(v));
  const usuarios = await prisma.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true } });
  const nomes = new Map(usuarios.map((u) => [u.id, u.name]));
  const nomeDe = (userId: string | null) => (userId ? nomes.get(userId) ?? null : null);
  return {
    ...paraTela(dados),
    // Só a etapa: a tela precisa saber que cancelar pede o motivo da perda. Valores ficam em Eventos.
    eventStatus: dados.event?.commercialStatus ?? null,
    consumption: resumoDoConsumo({ ...dados, consumptionItems, payments }),
    createdByName: nomeDe(dados.createdById),
    confirmedByName: nomeDe(dados.confirmedById),
    nextStatuses: PROXIMOS[dados.status],
    undoTo: DESFAZER[dados.status] ?? null,
    history: statusHistory.map((h) => ({ fromStatus: h.fromStatus, toStatus: h.toStatus, reason: h.reason, userName: nomeDe(h.userId), createdAt: h.createdAt })),
  };
}

export async function agenda({ from, to, ...filtros }: FiltroDaAgenda) {
  const periodo = { date: { gte: dataDoDia(from), lte: dataDoDia(to) } };
  const [reservas, doPeriodo, turnos, config] = await Promise.all([
    prisma.reservation.findMany({
      where: { ...periodo, ...filtros },
      include: comRelacoes,
      orderBy: [{ date: "asc" }, { shift: "asc" }, { arrivalTime: "asc" }, { code: "asc" }],
    }),
    // A lotação é do turno inteiro: filtrar por tipo ou status não pode "esvaziar" a casa.
    prisma.reservation.findMany({
      where: periodo,
      select: { date: true, shift: true, status: true, adults: true, childrenPaid: true, childrenFree: true, actualPeople: true },
    }),
    prisma.reservationShiftSetting.findMany(),
    prisma.reservationSettings.findUnique({ where: { id: "singleton" } }),
  ]);
  return {
    items: reservas.map(paraTela),
    occupancy: lotacao(doPeriodo.map((r) => ({ ...r, date: diaDe(r.date) })), turnos, config?.occupancyWarningPct ?? 80),
  };
}

/** Só o necessário para preencher o cadastro rápido. */
export function clientePeloTelefone(phone: string) {
  return prisma.customer.findUnique({ where: { phone }, select: { id: true, name: true, isWhatsapp: true } });
}
