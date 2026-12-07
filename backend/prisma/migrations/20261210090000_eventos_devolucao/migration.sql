-- Devolução ao cliente que não compareceu a um evento. Só acrescenta colunas opcionais: nada é apagado.
ALTER TABLE "ReservationEvent" ADD COLUMN "refundDate" DATE;
ALTER TABLE "ReservationEvent" ADD COLUMN "refundAmount" DECIMAL(14,2);
ALTER TABLE "ReservationEvent" ADD COLUMN "refundNotes" TEXT;

-- Data e valor andam juntos, e o valor é positivo.
ALTER TABLE "ReservationEvent" ADD CONSTRAINT "ReservationEvent_refund_completo_check"
  CHECK (("refundDate" IS NULL AND "refundAmount" IS NULL AND "refundNotes" IS NULL)
      OR ("refundDate" IS NOT NULL AND "refundAmount" IS NOT NULL AND "refundAmount" > 0));
