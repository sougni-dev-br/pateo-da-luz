import { vi } from "vitest";

// Dados fictícios (repositório público). Cada teste monta o banco de mentira do zero.
export const AGORA = new Date("2026-10-10T15:00:00Z"); // 12:00 em São Paulo
export const HOJE = "2026-10-10";

export const tipo = { id: "t1", name: "Buffet Livre", nameKey: "buffet livre", color: "#2E7D32", isEvent: false, isActive: true, defaultShift: "ALMOCO", sortOrder: 1 };
export const cliente = { id: "c1", name: "Cliente Exemplo", phone: "+5511900000001", isWhatsapp: true, anonymizedAt: null };

export const reserva = {
  id: "r1", code: "RES-2026-000001", clientRequestId: null, customerId: "c1", customer: cliente, typeId: "t1", type: tipo,
  date: new Date("2026-10-10T00:00:00Z"), arrivalTime: "12:30", shift: "ALMOCO", adults: 4, childrenPaid: 1, childrenFree: 1,
  areaId: null, area: null, tables: null, channel: null, status: "CONFIRMADA", cancelReason: null, arrivedAt: null, actualPeople: null,
  onSiteContactName: null, onSiteContactPhone: null, occasion: null, dietaryRestrictions: null, needsHighChair: false,
  needsAccessibility: false, bringsCake: false, needsDecoration: false, notes: null, pdvSaleRef: null,
  courtesyPeople: 0, courtesyNotes: null, billingMode: null, depositAmount: null, depositDate: null, depositMethodId: null, depositMethodLabel: null, depositNotes: null, createdById: "u1",
  confirmedById: "u1", confirmedAt: AGORA, createdAt: AGORA, updatedAt: AGORA, statusHistory: [], consumptionItems: [], payments: [],
};

export function criarBancoFalso() {
  const tabela = () => ({ findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn(), upsert: vi.fn(), createMany: vi.fn(), deleteMany: vi.fn(), count: vi.fn() });
  const prisma = {
    reservation: tabela(), reservationStatusHistory: tabela(), reservationType: tabela(), reservationArea: tabela(),
    reservationShiftSetting: tabela(), reservationSettings: tabela(), customer: tabela(), customerSource: tabela(),
    customerConsentEvent: tabela(), user: tabela(), dish: tabela(), paymentMethod: tabela(),
    reservationConsumptionItem: tabela(), reservationPayment: tabela(), $queryRaw: vi.fn(),
    reservationEvent: tabela(), reservationEventStatusHistory: tabela(), reservationEventItem: tabela(),
    reservationEventInstallment: tabela(), reservationEventScheduleItem: tabela(),
    $transaction: vi.fn(),
  };
  return prisma;
}

export function prepararBanco(db: ReturnType<typeof criarBancoFalso>) {
  db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(db));
  db.$queryRaw.mockResolvedValue([{ currentValue: 7 }]);
  db.reservation.findUnique.mockResolvedValue(reserva);
  db.reservation.findMany.mockResolvedValue([]);
  db.reservation.create.mockResolvedValue({ id: "r1" });
  db.reservation.updateMany.mockResolvedValue({ count: 1 });
  db.reservationType.findUnique.mockResolvedValue(tipo);
  db.reservationType.findMany.mockResolvedValue([tipo]);
  db.reservationArea.findUnique.mockResolvedValue({ id: "a1", name: "Salão", isActive: true });
  db.reservationArea.findMany.mockResolvedValue([]);
  db.reservationShiftSetting.findMany.mockResolvedValue([{ shift: "ALMOCO", capacity: 100, startTime: null, endTime: null }]);
  db.reservationSettings.findUnique.mockResolvedValue({ id: "singleton", childFreeMaxAge: null, childPaidMaxAge: null, occupancyWarningPct: 80, guestDeadlineAlertDays: 7, installmentAlertDays: 7 });
  db.customerSource.findMany.mockResolvedValue([]);
  db.customer.findUnique.mockResolvedValue(null);
  db.customer.create.mockImplementation(async ({ data }: { data: object }) => ({ ...cliente, ...data, id: "c2", source: null }));
  db.user.findMany.mockResolvedValue([{ id: "u1", name: "Operador" }]);
  db.dish.findMany.mockResolvedValue([]);
  db.paymentMethod.findMany.mockResolvedValue([]);
  db.reservationConsumptionItem.count.mockResolvedValue(0);
  db.reservationPayment.count.mockResolvedValue(0);
  db.reservationEvent.findUnique.mockResolvedValue(null);
  db.reservationEvent.findMany.mockResolvedValue([]);
  db.reservationEvent.create.mockResolvedValue({ id: "e1" });
  db.reservationEvent.updateMany.mockResolvedValue({ count: 1 });
  db.reservationEventStatusHistory.findMany.mockResolvedValue([]);
  db.reservationEventInstallment.findMany.mockResolvedValue([]);
  db.reservationEventInstallment.updateMany.mockResolvedValue({ count: 1 });
  db.reservationEventInstallment.count.mockResolvedValue(0);
}
