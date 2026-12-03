-- Reservas & Eventos (M4): evento, itens, sinal e parcelas (só registro) e programação do dia. Só tabelas novas.

-- CreateEnum
CREATE TYPE "EventCommercialStatus" AS ENUM ('ORCAMENTO', 'ORCAMENTO_ENVIADO', 'APROVADO', 'CONTRATO_ASSINADO', 'REALIZADO', 'PERDIDO');

-- CreateEnum
CREATE TYPE "EventLostReason" AS ENUM ('PRECO', 'DATA', 'CONCORRENTE', 'DESISTENCIA', 'OUTRO');

-- CreateEnum
CREATE TYPE "EventItemKind" AS ENUM ('CARDAPIO', 'EXTRA');

-- CreateEnum
CREATE TYPE "EventInstallmentKind" AS ENUM ('SINAL', 'PARCELA');

-- CreateEnum
CREATE TYPE "EventInstallmentStatus" AS ENUM ('PENDENTE', 'PAGO', 'CANCELADO');

-- CreateTable
CREATE TABLE "ReservationEvent" (
    "id" TEXT NOT NULL,
    "reservationId" TEXT NOT NULL,
    "commercialStatus" "EventCommercialStatus" NOT NULL DEFAULT 'ORCAMENTO',
    "lostReason" "EventLostReason",
    "lostNotes" TEXT,
    "packageName" TEXT,
    "menuDescription" TEXT,
    "pricePerPerson" DECIMAL(10,2),
    "minGuests" INTEGER,
    "guestConfirmDeadline" DATE,
    "finalGuests" INTEGER,
    "discountAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "responsibleUserId" TEXT,
    "documentUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReservationEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReservationEventStatusHistory" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "fromStatus" "EventCommercialStatus",
    "toStatus" "EventCommercialStatus" NOT NULL,
    "reason" TEXT,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReservationEventStatusHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReservationEventItem" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "kind" "EventItemKind" NOT NULL,
    "dishId" TEXT,
    "description" TEXT NOT NULL,
    "quantity" DECIMAL(10,3) NOT NULL DEFAULT 1,
    "unitPrice" DECIMAL(10,2),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ReservationEventItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReservationEventInstallment" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "kind" "EventInstallmentKind" NOT NULL DEFAULT 'PARCELA',
    "sequence" INTEGER NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "dueDate" DATE NOT NULL,
    "paidDate" DATE,
    "paymentMethodId" TEXT,
    "status" "EventInstallmentStatus" NOT NULL DEFAULT 'PENDENTE',
    "notes" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReservationEventInstallment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReservationEventScheduleItem" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "time" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ReservationEventScheduleItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ReservationEvent_reservationId_key" ON "ReservationEvent"("reservationId");

-- CreateIndex
CREATE INDEX "ReservationEvent_commercialStatus_idx" ON "ReservationEvent"("commercialStatus");

-- CreateIndex
CREATE INDEX "ReservationEvent_guestConfirmDeadline_idx" ON "ReservationEvent"("guestConfirmDeadline");

-- CreateIndex
CREATE INDEX "ReservationEvent_responsibleUserId_idx" ON "ReservationEvent"("responsibleUserId");

-- CreateIndex
CREATE INDEX "ReservationEventStatusHistory_eventId_createdAt_idx" ON "ReservationEventStatusHistory"("eventId", "createdAt");

-- CreateIndex
CREATE INDEX "ReservationEventStatusHistory_toStatus_createdAt_idx" ON "ReservationEventStatusHistory"("toStatus", "createdAt");

-- CreateIndex
CREATE INDEX "ReservationEventItem_eventId_idx" ON "ReservationEventItem"("eventId");

-- CreateIndex
CREATE INDEX "ReservationEventItem_dishId_idx" ON "ReservationEventItem"("dishId");

-- CreateIndex
CREATE INDEX "ReservationEventInstallment_status_dueDate_idx" ON "ReservationEventInstallment"("status", "dueDate");

-- CreateIndex
CREATE INDEX "ReservationEventInstallment_paymentMethodId_idx" ON "ReservationEventInstallment"("paymentMethodId");

-- CreateIndex
CREATE UNIQUE INDEX "ReservationEventInstallment_eventId_sequence_key" ON "ReservationEventInstallment"("eventId", "sequence");

-- CreateIndex
CREATE INDEX "ReservationEventScheduleItem_eventId_idx" ON "ReservationEventScheduleItem"("eventId");

-- AddForeignKey
ALTER TABLE "ReservationEvent" ADD CONSTRAINT "ReservationEvent_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "Reservation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReservationEventStatusHistory" ADD CONSTRAINT "ReservationEventStatusHistory_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "ReservationEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReservationEventItem" ADD CONSTRAINT "ReservationEventItem_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "ReservationEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReservationEventItem" ADD CONSTRAINT "ReservationEventItem_dishId_fkey" FOREIGN KEY ("dishId") REFERENCES "Dish"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReservationEventInstallment" ADD CONSTRAINT "ReservationEventInstallment_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "ReservationEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReservationEventInstallment" ADD CONSTRAINT "ReservationEventInstallment_paymentMethodId_fkey" FOREIGN KEY ("paymentMethodId") REFERENCES "PaymentMethod"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReservationEventScheduleItem" ADD CONSTRAINT "ReservationEventScheduleItem_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "ReservationEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CHECKs que o Prisma não descreve.
ALTER TABLE "ReservationEvent" ADD CONSTRAINT "ReservationEvent_valores_check" CHECK (
  ("pricePerPerson" IS NULL OR "pricePerPerson" >= 0) AND "discountAmount" >= 0
  AND ("minGuests" IS NULL OR "minGuests" >= 0) AND ("finalGuests" IS NULL OR "finalGuests" >= 0)
);
ALTER TABLE "ReservationEvent" ADD CONSTRAINT "ReservationEvent_perda_check" CHECK (
  ("commercialStatus" = 'PERDIDO') = ("lostReason" IS NOT NULL)
);
ALTER TABLE "ReservationEventItem" ADD CONSTRAINT "ReservationEventItem_valores_check" CHECK (
  "quantity" > 0 AND ("unitPrice" IS NULL OR "unitPrice" >= 0)
  AND ("kind" = 'EXTRA') = ("unitPrice" IS NOT NULL)
);
ALTER TABLE "ReservationEventInstallment" ADD CONSTRAINT "ReservationEventInstallment_valores_check" CHECK (
  "amount" > 0 AND "sequence" >= 1 AND ("status" = 'PAGO') = ("paidDate" IS NOT NULL)
);
