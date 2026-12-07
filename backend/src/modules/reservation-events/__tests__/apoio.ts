import { Prisma } from "@prisma/client";

import { AGORA, cliente, reserva, tipo } from "../../reservations/__tests__/fake-db.js";

// Dados fictícios (repositório público).
export const d = (v: number | string) => new Prisma.Decimal(v);
export const VERSAO = AGORA.toISOString();

export const tipoDeEvento = { ...tipo, id: "t2", name: "Confraternização", isEvent: true };

/** Reserva confirmada para depois de hoje: 20 adultos, 2 crianças pagantes e 1 isenta. */
export const festa = {
  ...reserva, typeId: "t2", type: tipoDeEvento, date: new Date("2026-11-20T00:00:00Z"), adults: 20, childrenPaid: 2, childrenFree: 1, customer: cliente,
};

export const evento = {
  id: "e1", reservationId: "r1", commercialStatus: "ORCAMENTO", lostReason: null, lostNotes: null, packageName: "Pacote Exemplo",
  menuDescription: null, pricePerPerson: d("100.00"), minGuests: 30, guestConfirmDeadline: new Date("2026-10-15T00:00:00Z"), finalGuests: null,
  discountAmount: d("50.00"), responsibleUserId: "u1", documentUrl: null, createdAt: AGORA, updatedAt: AGORA,
};

export const extra = { id: "i2", kind: "EXTRA", dishId: null, description: "Decoração fictícia", quantity: d(2), unitPrice: d("150.00"), sortOrder: 1 };
export const doCardapio = { id: "i1", kind: "CARDAPIO", dishId: "p1", description: "Prato Exemplo", quantity: d(1), unitPrice: null, sortOrder: 0 };

export const eventoCompleto = { ...evento, items: [doCardapio, extra], schedule: [{ id: "s1", time: "19:00", label: "Chegada", sortOrder: 0 }], statusHistory: [] };

export const parcela = {
  id: "pa1", eventId: "e1", kind: "SINAL", sequence: 1, amount: d("1000.00"), dueDate: new Date("2026-10-05T00:00:00Z"), paidDate: null,
  paymentMethodId: null, paymentMethod: null, status: "PENDENTE", notes: null, createdById: "u1", createdAt: AGORA, updatedAt: AGORA,
};

export const pix = { id: "f1", name: "PIX", isActive: true, type: "PIX" };
export const prato = { id: "p1", name: "Prato Exemplo", isActive: true, fichaDeBuffet: false, fichaDeProducao: false, menu: "CARDAPIO", alsoMenu: null };

type Permissoes = Partial<Record<string, string[]>>;
export const TUDO: Permissoes = {
  reservations: ["view", "create", "edit"], "reservation-events": ["view", "create", "edit"],
  "reservation-events-values": ["view", "create", "edit", "delete"],
};
export const SEM_VALORES: Permissoes = { reservations: ["view", "edit"], "reservation-events": ["view", "edit"] };
export const permitir = (p: Permissoes) => async (_user: unknown, menu: string, acao: string) => Boolean(p[menu]?.includes(acao));
