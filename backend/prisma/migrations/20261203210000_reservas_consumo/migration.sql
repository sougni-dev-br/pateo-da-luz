-- CreateTable
CREATE TABLE "ReservationConsumptionItem" (
    "id" TEXT NOT NULL,
    "reservationId" TEXT NOT NULL,
    "dishId" TEXT,
    "description" TEXT NOT NULL,
    "quantity" DECIMAL(10,3) NOT NULL,
    "unitPrice" DECIMAL(10,2) NOT NULL,
    "subtotal" DECIMAL(14,2) NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReservationConsumptionItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReservationPayment" (
    "id" TEXT NOT NULL,
    "reservationId" TEXT NOT NULL,
    "paymentMethodId" TEXT,
    "methodLabel" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReservationPayment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ReservationConsumptionItem_reservationId_idx" ON "ReservationConsumptionItem"("reservationId");

-- CreateIndex
CREATE INDEX "ReservationConsumptionItem_dishId_idx" ON "ReservationConsumptionItem"("dishId");

-- CreateIndex
CREATE INDEX "ReservationPayment_reservationId_idx" ON "ReservationPayment"("reservationId");

-- CreateIndex
CREATE INDEX "ReservationPayment_paymentMethodId_idx" ON "ReservationPayment"("paymentMethodId");

-- AddForeignKey
ALTER TABLE "ReservationConsumptionItem" ADD CONSTRAINT "ReservationConsumptionItem_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "Reservation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReservationConsumptionItem" ADD CONSTRAINT "ReservationConsumptionItem_dishId_fkey" FOREIGN KEY ("dishId") REFERENCES "Dish"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReservationPayment" ADD CONSTRAINT "ReservationPayment_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "Reservation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReservationPayment" ADD CONSTRAINT "ReservationPayment_paymentMethodId_fkey" FOREIGN KEY ("paymentMethodId") REFERENCES "PaymentMethod"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Regras que o Prisma não descreve.
ALTER TABLE "ReservationConsumptionItem"
  ADD CONSTRAINT "ReservationConsumptionItem_quantity_positive" CHECK ("quantity" > 0),
  ADD CONSTRAINT "ReservationConsumptionItem_values_min" CHECK ("unitPrice" >= 0 AND "subtotal" >= 0);

ALTER TABLE "ReservationPayment"
  ADD CONSTRAINT "ReservationPayment_amount_positive" CHECK ("amount" > 0);
