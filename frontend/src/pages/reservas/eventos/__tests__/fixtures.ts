// Dados fictícios dos testes de eventos (repositório público).
import type {
  AlertasDeEventos, Evento, EventoDaLista, FichaDoEvento, ListaDeEventos, Parcela, ParcelasDoEvento, ReservaDoEvento, ResumoDeEvento,
} from "../../../../api/reservationEvents";

export const VERSAO = "2026-12-01T13:00:00.000Z";

export const resumo = (o: Partial<ResumoDeEvento> = {}): ResumoDeEvento => ({
  reservationId: "r1", code: "RES-2026-000010", date: "2026-12-18", shift: "JANTAR", reservationStatus: "CONFIRMADA",
  typeName: "Corporativo", customerName: "Cliente Teste", people: 40, ...o,
});

export const daLista = (o: Partial<EventoDaLista> = {}): EventoDaLista => ({
  ...resumo(), commercialStatus: "ORCAMENTO", packageName: "Pacote Exemplo", responsibleName: "Operador Um",
  finalGuests: null, guestConfirmDeadline: "2026-12-10", total: 4300, paid: 1000, ...o,
});

export const lista = (o: Partial<ListaDeEventos> = {}): ListaDeEventos => ({
  canSeeValues: true, truncated: false,
  items: [daLista(), daLista({ reservationId: "r2", code: "RES-2026-000011", customerName: "Cliente Aprovado", commercialStatus: "APROVADO", total: 2000, paid: 0 })],
  withoutProposal: [resumo({ reservationId: "r3", code: "RES-2026-000012", customerName: "Cliente Sem Orçamento" })], ...o,
});

export const alertas = (o: Partial<AlertasDeEventos> = {}): AlertasDeEventos => ({
  canSeeValues: true,
  guestDeadlines: [{ ...resumo(), commercialStatus: "ORCAMENTO", deadline: "2026-12-03", overdue: true }],
  installments: [{ ...resumo(), installmentId: "pa1", kind: "SINAL", sequence: 1, amount: 1000, dueDate: "2026-12-08", overdue: false }], ...o,
});

export const evento = (o: Partial<Evento> = {}): Evento => ({
  commercialStatus: "ORCAMENTO", lostReason: null, lostNotes: null, packageName: "Pacote Exemplo", menuDescription: "Cardápio fictício",
  minGuests: 30, finalGuests: null, guestConfirmDeadline: "2026-12-10", responsibleUserId: "u1", responsibleName: "Operador Um",
  documentUrl: "https://exemplo.test/orcamento", updatedAt: VERSAO, hasRefund: false, refund: null,
  nextStatuses: ["ORCAMENTO_ENVIADO", "APROVADO", "CONTRATO_ASSINADO", "PERDIDO"],
  items: [
    { kind: "CARDAPIO", dishId: "p1", description: "Prato Exemplo", quantity: 40, unitPrice: null, subtotal: null },
    { kind: "EXTRA", dishId: null, description: "Decoração fictícia", quantity: 2, unitPrice: 150, subtotal: 300 },
  ],
  schedule: [{ time: "19:00", label: "Chegada" }],
  history: [{ fromStatus: null, toStatus: "ORCAMENTO", reason: null, userName: "Operador Um", createdAt: VERSAO }],
  pricePerPerson: 100, discountAmount: 0,
  totals: { billableGuests: 40, packageAmount: 4000, extrasAmount: 300, discountAmount: 0, total: 4300 }, ...o,
});

/** Como o servidor responde a quem não pode ver valores: sem preços, subtotais nem totais. */
export const eventoSemValores = (o: Partial<Evento> = {}): Evento => {
  const { pricePerPerson: _p, discountAmount: _d, totals: _t, refund: _r, ...resto } = evento(o);
  return { ...resto, items: resto.items.map(({ unitPrice: _u, subtotal: _s, ...i }) => i) };
};

export const reservaDoEvento = (o: Partial<ReservaDoEvento> = {}): ReservaDoEvento => ({
  id: "r1", code: "RES-2026-000010", date: "2026-12-18", shift: "JANTAR", arrivalTime: "19:00", status: "CONFIRMADA",
  adults: 38, childrenPaid: 2, childrenFree: 0, actualPeople: null, expectedPeople: 40, typeName: "Corporativo", isEventType: true,
  areaName: "Salão principal", customer: { id: "c1", name: "Cliente Teste", phone: "+5511900000001", isWhatsapp: true, anonymized: false }, ...o,
});

export const ficha = (o: Partial<FichaDoEvento> = {}): FichaDoEvento => ({ canSeeValues: true, reservation: reservaDoEvento(), event: evento(), ...o });

export const parcela = (o: Partial<Parcela> = {}): Parcela => ({
  id: "pa1", kind: "SINAL", sequence: 1, amount: 1000, dueDate: "2026-12-08", paidDate: null, status: "PENDENTE", overdue: false,
  paymentMethodId: null, paymentMethodName: null, notes: null, updatedAt: VERSAO, ...o,
});

export const parcelas = (o: Partial<ParcelasDoEvento> = {}): ParcelasDoEvento => ({
  eventUpdatedAt: VERSAO, totals: { total: 4300, scheduled: 1500, paid: 500, balance: 3800, unscheduled: 2800 },
  reservationDeposit: null, paymentMethods: [{ id: "f1", name: "PIX" }],
  items: [
    parcela(),
    parcela({ id: "pa2", kind: "PARCELA", sequence: 2, amount: 500, status: "PAGO", paidDate: "2026-12-02", paymentMethodId: "f1", paymentMethodName: "PIX" }),
  ],
  ...o,
});
