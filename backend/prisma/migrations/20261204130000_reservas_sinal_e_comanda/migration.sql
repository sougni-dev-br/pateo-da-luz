-- Sinal recebido, tipo de comanda e cortesias na reserva. Só acrescenta colunas; nada existente muda.
CREATE TYPE "ReservationBillingMode" AS ENUM ('INDIVIDUAL', 'UNICA');

ALTER TABLE "Reservation"
  ADD COLUMN "billingMode" "ReservationBillingMode",
  ADD COLUMN "courtesyPeople" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "courtesyNotes" TEXT,
  ADD COLUMN "depositAmount" DECIMAL(14,2),
  ADD COLUMN "depositDate" DATE,
  ADD COLUMN "depositMethodId" TEXT,
  ADD COLUMN "depositMethodLabel" TEXT,
  ADD COLUMN "depositNotes" TEXT;

ALTER TABLE "Reservation"
  ADD CONSTRAINT "Reservation_courtesyPeople_check" CHECK ("courtesyPeople" >= 0);

ALTER TABLE "Reservation"
  ADD CONSTRAINT "Reservation_deposit_completo_check" CHECK (
    ("depositAmount" IS NULL AND "depositDate" IS NULL AND "depositMethodLabel" IS NULL)
    OR ("depositAmount" > 0 AND "depositDate" IS NOT NULL AND "depositMethodLabel" IS NOT NULL)
  );

ALTER TABLE "Reservation"
  ADD CONSTRAINT "Reservation_depositMethodId_fkey" FOREIGN KEY ("depositMethodId")
  REFERENCES "PaymentMethod"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "Reservation_depositMethodId_idx" ON "Reservation"("depositMethodId");
