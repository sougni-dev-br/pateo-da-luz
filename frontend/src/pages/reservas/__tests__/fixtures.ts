// Dados fictícios usados pelos testes das telas de Reservas.
import type { OpcoesDeReserva, ReservaDaAgenda } from "../../../api/reservations";

export const opcoes = (o: Partial<OpcoesDeReserva> = {}): OpcoesDeReserva => ({
  paymentMethods: [{ id: "f1", name: "PIX" }, { id: "f2", name: "Dinheiro" }],
  types: [
    { id: "t1", name: "Mesa", color: "#2F5F98", isEvent: false, defaultShift: null, isActive: true, sortOrder: 0 },
    { id: "t2", name: "Aniversário", color: "#B99A58", isEvent: false, defaultShift: "JANTAR", isActive: true, sortOrder: 1 },
  ],
  areas: [{ id: "a1", name: "Salão principal", capacity: 60, isActive: true, sortOrder: 0 }],
  sources: [{ id: "o1", name: "Indicação", isActive: true, sortOrder: 0 }],
  shifts: [
    { shift: "ALMOCO", capacity: 80, startTime: "11:30", endTime: "15:00" },
    { shift: "HAPPY_HOUR", capacity: null, startTime: null, endTime: null },
    { shift: "JANTAR", capacity: 100, startTime: "18:00", endTime: "23:00" },
  ],
  channels: ["TELEFONE", "WHATSAPP", "INSTAGRAM", "PRESENCIAL", "SITE", "OUTRO"],
  settings: { childFreeMaxAge: 5, childPaidMaxAge: 10, occupancyWarningPct: 80, guestDeadlineAlertDays: 7, installmentAlertDays: 7 },
  ...o,
});

export const reserva = (o: Partial<ReservaDaAgenda> = {}): ReservaDaAgenda => ({
  id: "r1", code: "RES-2026-000001", date: "2026-12-04", shift: "ALMOCO", arrivalTime: "12:30", status: "CONFIRMADA",
  adults: 4, childrenPaid: 1, childrenFree: 0, actualPeople: null, expectedPeople: 5, tables: null, occasion: null,
  notes: "Mesa perto da janela", dietaryRestrictions: null, needsHighChair: false, needsAccessibility: false,
  bringsCake: false, needsDecoration: false, billingMode: null, courtesyPeople: 0, courtesyNotes: null, deposit: null,
  type: { id: "t1", name: "Mesa", color: "#2F5F98", isEvent: false }, area: null,
  customer: { id: "c1", name: "Cliente Teste", phone: "+5511900000001", isWhatsapp: true, anonymized: false },
  ...o,
});
