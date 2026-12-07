import { Prisma } from "@prisma/client";

import { prisma } from "../../config/database.js";
import type { Autor } from "../customers/customers.service.js";
import { MAX_DESCRICAO } from "../reservations/reservations.consumption.schema.js";
import { conferirUsados, PRATO, vendidoNaMesa } from "../reservations/reservations.consumption.service.js";
import { ErroDeReserva, MUDOU_NO_CAMINHO } from "../reservations/reservations.errors.js";
import { dataDoDia, diaDe } from "../reservations/reservations.rules.js";
import { auditLog } from "../security/security-utils.js";
import { ANONIMIZADO, conferirAberto, conferirVersao, EVENTO_MUDOU, eventoDaReserva, reservaDoEvento } from "./events.load.js";
import { fichaDoEvento } from "./events.queries.js";
import { somaDosExtras } from "./events.rules.js";
import type { DadosDoEvento, ItensDoEvento, Programacao } from "./events.schema.js";

const SEM_VALORES = "Preços e valores de eventos exigem a permissão de valores.";
const CONVIDADOS_SEM_VALORES = "Mínimo e convidados confirmados mudam o total do evento: só quem edita os valores de eventos altera.";

/** Mínimo e confirmados entram no total: quem não edita valores só reenvia o que está gravado. */
function conferirConvidados(dados: Pick<DadosDoEvento, "minGuests" | "finalGuests">, atual: Atual, valores: Valores) {
  if (valores.editar) return;
  const mudou = dados.minGuests !== (atual?.minGuests ?? null) || dados.finalGuests !== (atual?.finalGuests ?? null);
  if (mudou) throw new ErroDeReserva(403, CONVIDADOS_SEM_VALORES);
}

/** O que a pessoa pode fazer com valores: `ver` define a resposta, `editar` define o que aceita gravar. */
export type Valores = { ver: boolean; editar: boolean };

type Reserva = Awaited<ReturnType<typeof reservaDoEvento>>;
type Atual = Awaited<ReturnType<typeof prisma.reservationEvent.findUnique>>;

async function conferirResponsavel(id: string | null, atual: string | null) {
  if (!id || id === atual) return;
  const usuario = await prisma.user.findUnique({ where: { id }, select: { isActive: true } });
  if (!usuario?.isActive) throw new ErroDeReserva(400, "Responsável inexistente ou desativado.");
}

function conferirCriacao(reserva: Reserva) {
  if (!reserva.type.isEvent) throw new ErroDeReserva(409, "Só reservas de um tipo marcado como evento ganham orçamento.");
  if (reserva.status === "CANCELADA" || reserva.status === "NO_SHOW") throw new ErroDeReserva(409, "A reserva não está ativa: corrija a reserva antes.");
}

const valoresNaAuditoria = (e: { pricePerPerson?: Prisma.Decimal | number | null; discountAmount?: Prisma.Decimal | number }) => ({
  pricePerPerson: e.pricePerPerson == null ? null : new Prisma.Decimal(e.pricePerPerson).toFixed(2),
  discountAmount: new Prisma.Decimal(e.discountAmount ?? 0).toFixed(2),
});

type Campos = Omit<DadosDoEvento, "updatedAt" | "guestConfirmDeadline"> & { guestConfirmDeadline: Date | null };

async function criar(reserva: Reserva, campos: Campos, autor: Autor) {
  conferirCriacao(reserva);
  try {
    await prisma.$transaction(async (tx) => {
      // Mexer na reserva impede que um cancelamento ou troca de tipo cruze com a criação.
      const { count } = await tx.reservation.updateMany({
        where: { id: reserva.id, status: reserva.status, updatedAt: reserva.updatedAt, customer: { anonymizedAt: null } },
        data: { updatedAt: new Date() },
      });
      if (count === 0) throw new ErroDeReserva(409, MUDOU_NO_CAMINHO);
      const { id } = await tx.reservationEvent.create({
        data: { ...campos, reservationId: reserva.id, statusHistory: { create: { toStatus: "ORCAMENTO", userId: autor.userId } } },
        select: { id: true },
      });
      await auditLog({ ...autor, action: "CREATE_EVENT", entity: "ReservationEvent", entityId: id, newValue: { reservationId: reserva.id, ...valoresNaAuditoria(campos) } }, tx);
    });
  } catch (erro) {
    if (erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === "P2002") throw new ErroDeReserva(409, EVENTO_MUDOU);
    throw erro;
  }
}

async function editar(atual: NonNullable<Atual>, campos: Campos, autor: Autor) {
  const gravados: Record<string, unknown> = { ...atual, guestConfirmDeadline: atual.guestConfirmDeadline && diaDe(atual.guestConfirmDeadline) };
  const mudados = Object.entries(campos)
    .filter(([campo, valor]) => String(valor instanceof Date ? diaDe(valor) : valor) !== String(gravados[campo]))
    .map(([campo]) => campo);
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.reservationEvent.updateMany({
      where: { id: atual.id, updatedAt: atual.updatedAt, commercialStatus: atual.commercialStatus, reservation: { customer: { anonymizedAt: null } } },
      data: { ...campos, updatedAt: new Date() },
    });
    if (count === 0) throw new ErroDeReserva(409, EVENTO_MUDOU);
    // Só nomes de campos e valores: pacote, cardápio e link são texto livre e ficam fora.
    await auditLog({
      ...autor, action: "UPDATE_EVENT", entity: "ReservationEvent", entityId: atual.id,
      previousValue: valoresNaAuditoria(atual),
      newValue: { campos: mudados, ...valoresNaAuditoria({ ...atual, ...campos }) },
    }, tx);
  });
}

export async function salvarEvento(reservationId: string, { updatedAt, guestConfirmDeadline, ...dados }: DadosDoEvento, autor: Autor, valores: Valores) {
  if (!valores.editar && (dados.pricePerPerson !== undefined || dados.discountAmount !== undefined)) throw new ErroDeReserva(403, SEM_VALORES);
  const reserva = await reservaDoEvento(reservationId);
  if (reserva.customer.anonymizedAt) throw new ErroDeReserva(409, ANONIMIZADO);
  const atual = await prisma.reservationEvent.findUnique({ where: { reservationId } });
  if (atual) {
    // Versão antes da regra: com a tela atrasada, a saída é recarregar.
    conferirVersao(atual, updatedAt);
    conferirAberto(reserva, atual);
  } else if (updatedAt !== null) {
    throw new ErroDeReserva(409, EVENTO_MUDOU);
  }
  conferirConvidados(dados, atual, valores);
  await conferirResponsavel(dados.responsibleUserId, atual?.responsibleUserId ?? null);
  const campos = { ...dados, guestConfirmDeadline: guestConfirmDeadline ? dataDoDia(guestConfirmDeadline) : null };
  if (atual) await editar(atual, campos, autor);
  else await criar(reserva, campos, autor);
  return fichaDoEvento(reservationId, valores.ver);
}

/** Versão e etapa conferidas no próprio UPDATE; quem chega depois recebe 409. */
async function trocarFilhos(
  evento: Awaited<ReturnType<typeof eventoDaReserva>>, autor: Autor, action: string,
  trocar: (tx: Prisma.TransactionClient) => Promise<{ previousValue: object; newValue: object }>,
) {
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.reservationEvent.updateMany({
      where: { id: evento.id, updatedAt: evento.updatedAt, commercialStatus: evento.commercialStatus, reservation: { customer: { anonymizedAt: null } } },
      data: { updatedAt: new Date() },
    });
    if (count === 0) throw new ErroDeReserva(409, EVENTO_MUDOU);
    await auditLog({ ...autor, action, entity: "ReservationEvent", entityId: evento.id, ...(await trocar(tx)) }, tx);
  });
}

async function eventoParaAlterar(reservationId: string, updatedAt: string) {
  const reserva = await reservaDoEvento(reservationId);
  const evento = await eventoDaReserva(reservationId);
  conferirVersao(evento, updatedAt);
  conferirAberto(reserva, evento);
  return evento;
}

type ItemGravado = { quantity: Prisma.Decimal | number; unitPrice: Prisma.Decimal | number | null };

const resumoDosItens = (itens: ItemGravado[]) => ({
  itens: itens.length,
  extras: somaDosExtras(itens.map((i) => ({
    quantity: new Prisma.Decimal(i.quantity), unitPrice: i.unitPrice === null ? null : new Prisma.Decimal(i.unitPrice),
  }))).toFixed(2),
});

export async function salvarItens(reservationId: string, { updatedAt, items }: ItensDoEvento, autor: Autor, valores: Valores) {
  if (!valores.editar && items.some((i) => i.kind === "EXTRA")) throw new ErroDeReserva(403, SEM_VALORES);
  const evento = await eventoParaAlterar(reservationId, updatedAt);
  const ids = [...new Set(items.map((i) => i.dishId).filter((id): id is string => Boolean(id)))];
  const pratos = await prisma.dish.findMany({ where: { id: { in: ids } }, select: PRATO });
  const prato = conferirUsados(ids, pratos, evento.items.map((i) => i.dishId), vendidoNaMesa, "Prato");
  const linhas = items.map((i, sortOrder) => ({
    eventId: evento.id, sortOrder, kind: i.kind, dishId: i.dishId, quantity: i.quantity, unitPrice: i.unitPrice,
    description: i.description ?? prato.get(i.dishId!)!.name.slice(0, MAX_DESCRICAO),
  }));
  // Quem não vê valores troca só o cardápio: os extras, que têm preço, ficam como estavam.
  const preservados = valores.editar ? [] : evento.items.filter((i) => i.kind === "EXTRA");

  await trocarFilhos(evento, autor, "SAVE_EVENT_ITEMS", async (tx) => {
    await tx.reservationEventItem.deleteMany({ where: valores.editar ? { eventId: evento.id } : { eventId: evento.id, kind: "CARDAPIO" } });
    if (linhas.length) await tx.reservationEventItem.createMany({ data: linhas });
    for (const [i, extra] of preservados.entries()) {
      await tx.reservationEventItem.update({ where: { id: extra.id }, data: { sortOrder: linhas.length + i } });
    }
    return { previousValue: resumoDosItens(evento.items), newValue: resumoDosItens([...linhas, ...preservados]) };
  });
  return fichaDoEvento(reservationId, valores.ver);
}

export async function salvarProgramacao(reservationId: string, { updatedAt, items }: Programacao, autor: Autor, valores: Valores) {
  const evento = await eventoParaAlterar(reservationId, updatedAt);
  const linhas = [...items]
    .sort((a, b) => a.time.localeCompare(b.time))
    .map((i, sortOrder) => ({ eventId: evento.id, sortOrder, time: i.time, label: i.label }));

  await trocarFilhos(evento, autor, "SAVE_EVENT_SCHEDULE", async (tx) => {
    await tx.reservationEventScheduleItem.deleteMany({ where: { eventId: evento.id } });
    if (linhas.length) await tx.reservationEventScheduleItem.createMany({ data: linhas });
    return { previousValue: { linhas: evento.schedule.length }, newValue: { linhas: linhas.length } };
  });
  return fichaDoEvento(reservationId, valores.ver);
}
