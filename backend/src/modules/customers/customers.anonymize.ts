import type { Prisma } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { MAX_DESCRICAO } from "../reservations/reservations.consumption.schema.js";
import type { Etapa } from "../reservation-events/events.rules.js";
import type { Status } from "../reservations/reservations.rules.js";
import { auditLog } from "../security/security-utils.js";
import { ErroDeCliente, fichaDoCliente, type Autor } from "./customers.service.js";

// Anonimização (LGPD): apaga quem é a pessoa e todo texto livre ligado a ela. Datas, quantidades,
// valores e a prova de consentimento ficam. Não tem volta.

const NOME = "Cliente anonimizado";
const ITEM = "Item removido";
const FORMA = "Forma removida";
const MOMENTO = "Momento removido";
const JA_ANONIMIZADO = "Este cliente já foi anonimizado.";
const EM_ABERTO: Status[] = ["PRE_RESERVA", "CONFIRMADA", "CHEGOU"];
const TEMPO_MAXIMO_MS = 20_000;
const SEM_DESFECHO: Etapa[] = ["REALIZADO", "PERDIDO"];

type Tx = Prisma.TransactionClient;

const semPessoa = (agora: Date) => ({
  name: NOME, nameKey: NOME.toLowerCase(), phone: null, secondaryPhone: null, email: null, isWhatsapp: false,
  birthDay: null, birthMonth: null, birthYear: null, city: null, neighborhood: null, companyName: null, tags: [], notes: null,
  marketingConsent: false, consentAt: null, consentChannel: null, consentByUserId: null, anonymizedAt: agora,
});

type ComPrato = { id: string; description: string; dish: { name: string } | null };

/** O item de um prato do cadastro volta a se chamar como o prato: a descrição pode ter sido reescrita. */
const reescritos = (itens: ComPrato[]) =>
  itens.map((i) => ({ id: i.id, atual: i.description, nome: i.dish!.name.slice(0, MAX_DESCRICAO) })).filter((i) => i.nome !== i.atual);

async function limparItens(tx: Tx, customerId: string) {
  const doCliente = { reservation: { customerId } };
  const doEvento = { event: doCliente };
  const campos = { id: true, description: true, dish: { select: { name: true } } } as const;

  await tx.reservationConsumptionItem.updateMany({ where: { ...doCliente, dishId: null }, data: { description: ITEM } });
  const consumidos = await tx.reservationConsumptionItem.findMany({ where: { ...doCliente, dishId: { not: null } }, select: campos });
  for (const { id, nome } of reescritos(consumidos)) {
    await tx.reservationConsumptionItem.update({ where: { id }, data: { description: nome } });
  }
  await tx.reservationEventItem.updateMany({ where: { ...doEvento, dishId: null }, data: { description: ITEM } });
  const doOrcamento = await tx.reservationEventItem.findMany({ where: { ...doEvento, dishId: { not: null } }, select: campos });
  for (const { id, nome } of reescritos(doOrcamento)) {
    await tx.reservationEventItem.update({ where: { id }, data: { description: nome } });
  }
}

/** Trava a linha do cliente e, se havia consentimento, registra o fim dele sem apagar a prova antiga. */
async function travarCliente(tx: Tx, id: string, autor: Autor, agora: Date) {
  const { count } = await tx.customer.updateMany({ where: { id, anonymizedAt: null }, data: { updatedAt: agora } });
  if (count === 0) throw new ErroDeCliente(409, JA_ANONIMIZADO);
  const consentia = await tx.customer.updateMany({ where: { id, anonymizedAt: null, marketingConsent: true }, data: { marketingConsent: false } });
  if (consentia.count) await tx.customerConsentEvent.create({ data: { customerId: id, granted: false, channel: "OUTRO", userId: autor.userId } });
}

/**
 * A ordem (cliente, reservas, eventos, filhos) é a mesma das gravações do módulo. Trocar a versão de
 * reservas, eventos e parcelas faz quem estava com a tela aberta receber 409 em vez de regravar texto.
 */
async function apagar(tx: Tx, customerId: string, autor: Autor) {
  const agora = new Date();
  const doCliente = { reservation: { customerId } };
  const doEvento = { event: doCliente };

  await travarCliente(tx, customerId, autor, agora);
  await tx.customer.updateMany({ where: { id: customerId, anonymizedAt: null }, data: semPessoa(agora) });
  const reservas = await tx.reservation.updateMany({
    where: { customerId },
    data: { notes: null, occasion: null, onSiteContactName: null, onSiteContactPhone: null, dietaryRestrictions: null, tables: null, cancelReason: null, pdvSaleRef: null, depositNotes: null, courtesyNotes: null, updatedAt: agora },
  });
  // Conferido depois de travar as reservas; o erro desfaz tudo.
  if ((await tx.reservation.count({ where: { customerId, status: { in: EM_ABERTO } } })) > 0) {
    throw new ErroDeCliente(409, "Este cliente tem reserva em aberto: conclua ou cancele antes de anonimizar.");
  }
  // O motivo da perda (a categoria) fica; as observações saem.
  const eventos = await tx.reservationEvent.updateMany({
    where: doCliente, data: { lostNotes: null, packageName: null, menuDescription: null, documentUrl: null, updatedAt: agora },
  });
  // Anonimizado não muda mais de etapa: um evento sem desfecho ficaria assim para sempre.
  if ((await tx.reservationEvent.count({ where: { ...doCliente, commercialStatus: { notIn: SEM_DESFECHO } } })) > 0) {
    throw new ErroDeCliente(409, "Há evento deste cliente sem desfecho: marque como realizado ou perdido antes de anonimizar.");
  }
  await tx.reservationStatusHistory.updateMany({ where: doCliente, data: { reason: null } });
  await tx.reservationEventStatusHistory.updateMany({ where: doEvento, data: { reason: null } });
  await tx.reservationEventScheduleItem.updateMany({ where: doEvento, data: { label: MOMENTO } });
  await tx.reservationEventInstallment.updateMany({ where: doEvento, data: { notes: null, updatedAt: agora } });
  // Conferido com as parcelas já travadas.
  if ((await tx.reservationEventInstallment.count({ where: { ...doEvento, status: "PENDENTE" } })) > 0) {
    throw new ErroDeCliente(409, "Há parcela pendente de evento deste cliente: registre o pagamento ou cancele antes de anonimizar.");
  }
  await tx.reservationPayment.updateMany({ where: { ...doCliente, paymentMethodId: null }, data: { methodLabel: FORMA } });
  await limparItens(tx, customerId);
  return { reservas: reservas.count, eventos: eventos.count };
}

export async function anonimizarCliente(id: string, autor: Autor) {
  const atual = await prisma.customer.findUnique({ where: { id }, select: { anonymizedAt: true } });
  if (!atual) throw new ErroDeCliente(404, "Cliente não encontrado.");
  if (atual.anonymizedAt) throw new ErroDeCliente(409, JA_ANONIMIZADO);
  await prisma.$transaction(async (tx) => {
    const contagens = await apagar(tx, id, autor);
    await auditLog({ ...autor, action: "ANONYMIZE_CUSTOMER", entity: "Customer", entityId: id, newValue: contagens }, tx);
  }, { timeout: TEMPO_MAXIMO_MS });
  return fichaDoCliente(id);
}
