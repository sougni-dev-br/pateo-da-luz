import { Prisma, type Reservation } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { conferirUsados, FORMA, recebeDaMesa } from "./reservations.consumption.service.js";
import { MAX_FORMA } from "./reservations.consumption.schema.js";
import { ErroDeReserva } from "./reservations.errors.js";
import { dataDoDia, diaDe } from "./reservations.rules.js";
import type { Sinal } from "./reservations.schema.js";

// Sinal recebido na reserva. SÓ REGISTRO: não vira título, Caixa nem DRE.

type Colunas = Pick<Reservation, "depositAmount" | "depositDate" | "depositMethodId" | "depositMethodLabel" | "depositNotes">;

const SEM_SINAL = { depositAmount: null, depositDate: null, depositMethodId: null, depositMethodLabel: null, depositNotes: null };

/** No formato (e na ordem) em que o formulário envia: é o que permite comparar. */
export function sinalDe(r: Colunas) {
  if (!r.depositAmount || !r.depositDate) return null;
  return { amount: r.depositAmount.toNumber(), date: diaDe(r.depositDate), paymentMethodId: r.depositMethodId, notes: r.depositNotes };
}

export function sinalParaTela(r: Colunas) {
  const sinal = sinalDe(r);
  return sinal && { ...sinal, methodLabel: r.depositMethodLabel };
}

/** O sinal entra nas contas do evento como um valor já pago. */
export function sinalComoParcela(r: Colunas) {
  return r.depositAmount && r.depositDate ? [{ status: "PAGO" as const, amount: r.depositAmount, dueDate: r.depositDate }] : [];
}

/** A forma que a reserva já usava continua valendo, com o nome da época, mesmo que tenha saído da lista. */
export async function colunasDoSinal(sinal: Sinal | null, atual?: Colunas) {
  if (!sinal) return SEM_SINAL;
  const id = sinal.paymentMethodId;
  let nome = atual?.depositMethodId === id ? atual.depositMethodLabel : null;
  if (!nome) {
    const formas = await prisma.paymentMethod.findMany({ where: { id: { in: [id] } }, select: FORMA });
    nome = conferirUsados([id], formas, [], recebeDaMesa, "Forma de pagamento").get(id)!.name.slice(0, MAX_FORMA);
  }
  return { depositAmount: sinal.amount, depositDate: dataDoDia(sinal.date), depositMethodId: id, depositMethodLabel: nome, depositNotes: sinal.notes };
}

/**
 * O mesmo dinheiro não pode ficar anotado na reserva e numa parcela de sinal do evento. Os dois lados
 * travam a linha da reserva e conferem dentro da própria transação: duas pessoas não passam juntas.
 */
export async function conferirSinalSoNaReserva(tx: Prisma.TransactionClient, reservationId: string) {
  const parcelas = await tx.reservationEventInstallment.count({ where: { kind: "SINAL", status: { not: "CANCELADO" }, event: { reservationId } } });
  if (parcelas > 0) throw new ErroDeReserva(409, "O evento desta reserva já tem parcela de sinal. Use a parcela, ou cancele-a antes.");
}

const JA_NA_RESERVA = "O sinal já está registrado na reserva. Lance este valor como parcela.";

export function conferirSinalSoNoEvento(reserva: { depositAmount: Prisma.Decimal | null }, kind: string) {
  if (kind === "SINAL" && reserva.depositAmount) throw new ErroDeReserva(409, JA_NA_RESERVA);
}

export async function travarReservaSemSinal(tx: Prisma.TransactionClient, reservationId: string, kind: string) {
  if (kind !== "SINAL") return;
  const [linha] = await tx.$queryRaw<Array<{ depositAmount: Prisma.Decimal | null }>>`
    SELECT "depositAmount" FROM "Reservation" WHERE "id" = ${reservationId} FOR UPDATE
  `;
  if (linha?.depositAmount) throw new ErroDeReserva(409, JA_NA_RESERVA);
}
