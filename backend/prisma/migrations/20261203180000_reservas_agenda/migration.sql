-- CreateEnum
CREATE TYPE "ReservationShift" AS ENUM ('ALMOCO', 'HAPPY_HOUR', 'JANTAR');

-- CreateEnum
CREATE TYPE "ReservationStatus" AS ENUM ('PRE_RESERVA', 'CONFIRMADA', 'CHEGOU', 'CONCLUIDA', 'CANCELADA', 'NO_SHOW');

-- CreateTable
CREATE TABLE "ReservationType" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isEvent" BOOLEAN NOT NULL DEFAULT false,
    "color" TEXT NOT NULL,
    "defaultShift" "ReservationShift",
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReservationType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReservationArea" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "capacity" INTEGER,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReservationArea_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReservationShiftSetting" (
    "shift" "ReservationShift" NOT NULL,
    "capacity" INTEGER,
    "startTime" TEXT,
    "endTime" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReservationShiftSetting_pkey" PRIMARY KEY ("shift")
);

-- CreateTable
CREATE TABLE "ReservationSettings" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "childFreeMaxAge" INTEGER,
    "childPaidMaxAge" INTEGER,
    "occupancyWarningPct" INTEGER NOT NULL DEFAULT 80,
    "guestDeadlineAlertDays" INTEGER NOT NULL DEFAULT 7,
    "installmentAlertDays" INTEGER NOT NULL DEFAULT 7,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReservationSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReservationSequence" (
    "year" INTEGER NOT NULL,
    "currentValue" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReservationSequence_pkey" PRIMARY KEY ("year")
);

-- CreateTable
CREATE TABLE "Reservation" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "clientRequestId" TEXT,
    "customerId" TEXT NOT NULL,
    "onSiteContactName" TEXT,
    "onSiteContactPhone" TEXT,
    "typeId" TEXT NOT NULL,
    "occasion" TEXT,
    "date" DATE NOT NULL,
    "arrivalTime" TEXT,
    "shift" "ReservationShift" NOT NULL,
    "adults" INTEGER NOT NULL,
    "childrenPaid" INTEGER NOT NULL DEFAULT 0,
    "childrenFree" INTEGER NOT NULL DEFAULT 0,
    "areaId" TEXT,
    "tables" TEXT,
    "channel" "ContactChannel",
    "status" "ReservationStatus" NOT NULL DEFAULT 'PRE_RESERVA',
    "cancelReason" TEXT,
    "arrivedAt" TIMESTAMP(3),
    "actualPeople" INTEGER,
    "dietaryRestrictions" TEXT,
    "needsHighChair" BOOLEAN NOT NULL DEFAULT false,
    "needsAccessibility" BOOLEAN NOT NULL DEFAULT false,
    "bringsCake" BOOLEAN NOT NULL DEFAULT false,
    "needsDecoration" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "pdvSaleRef" TEXT,
    "createdById" TEXT NOT NULL,
    "confirmedById" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Reservation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReservationStatusHistory" (
    "id" TEXT NOT NULL,
    "reservationId" TEXT NOT NULL,
    "fromStatus" "ReservationStatus",
    "toStatus" "ReservationStatus" NOT NULL,
    "reason" TEXT,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReservationStatusHistory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ReservationType_nameKey_key" ON "ReservationType"("nameKey");

-- CreateIndex
CREATE UNIQUE INDEX "ReservationArea_nameKey_key" ON "ReservationArea"("nameKey");

-- CreateIndex
CREATE UNIQUE INDEX "Reservation_code_key" ON "Reservation"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Reservation_clientRequestId_key" ON "Reservation"("clientRequestId");

-- CreateIndex
CREATE INDEX "Reservation_date_shift_idx" ON "Reservation"("date", "shift");

-- CreateIndex
CREATE INDEX "Reservation_status_date_idx" ON "Reservation"("status", "date");

-- CreateIndex
CREATE INDEX "Reservation_customerId_date_idx" ON "Reservation"("customerId", "date");

-- CreateIndex
CREATE INDEX "Reservation_typeId_date_idx" ON "Reservation"("typeId", "date");

-- CreateIndex
CREATE INDEX "ReservationStatusHistory_reservationId_createdAt_idx" ON "ReservationStatusHistory"("reservationId", "createdAt");

-- AddForeignKey
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_typeId_fkey" FOREIGN KEY ("typeId") REFERENCES "ReservationType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_areaId_fkey" FOREIGN KEY ("areaId") REFERENCES "ReservationArea"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReservationStatusHistory" ADD CONSTRAINT "ReservationStatusHistory_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "Reservation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Regras que o Prisma não descreve.
ALTER TABLE "Reservation"
  ADD CONSTRAINT "Reservation_people_range" CHECK ("adults" >= 0 AND "childrenPaid" >= 0 AND "childrenFree" >= 0),
  ADD CONSTRAINT "Reservation_people_min" CHECK ("adults" + "childrenPaid" + "childrenFree" >= 1),
  ADD CONSTRAINT "Reservation_actualPeople_min" CHECK ("actualPeople" >= 1);

ALTER TABLE "ReservationType"
  ADD CONSTRAINT "ReservationType_color_hex" CHECK ("color" ~ '^#[0-9A-Fa-f]{6}$');

ALTER TABLE "ReservationArea"
  ADD CONSTRAINT "ReservationArea_capacity_min" CHECK ("capacity" >= 1);

ALTER TABLE "ReservationShiftSetting"
  ADD CONSTRAINT "ReservationShiftSetting_capacity_min" CHECK ("capacity" >= 1);

ALTER TABLE "ReservationSettings"
  ADD CONSTRAINT "ReservationSettings_singleton" CHECK ("id" = 'singleton'),
  ADD CONSTRAINT "ReservationSettings_child_ages" CHECK ("childFreeMaxAge" BETWEEN 0 AND 17 AND "childPaidMaxAge" BETWEEN 0 AND 17),
  ADD CONSTRAINT "ReservationSettings_child_order" CHECK ("childFreeMaxAge" < "childPaidMaxAge"),
  ADD CONSTRAINT "ReservationSettings_occupancy_pct" CHECK ("occupancyWarningPct" BETWEEN 1 AND 100),
  ADD CONSTRAINT "ReservationSettings_alert_days" CHECK ("guestDeadlineAlertDays" >= 0 AND "installmentAlertDays" >= 0);

-- Dados iniciais. Repetir não desfaz edições feitas na tela. Capacidades e idades começam em branco.
INSERT INTO "ReservationType" ("id", "name", "nameKey", "isEvent", "color", "defaultShift", "sortOrder", "updatedAt")
VALUES
  (gen_random_uuid()::text, 'Buffet Livre', 'buffet livre', false, '#2E7D32', 'ALMOCO', 1, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'À La Carte', 'a la carte', false, '#1565C0', NULL, 2, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Happy Hour', 'happy hour', false, '#EF6C00', 'HAPPY_HOUR', 3, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Aniversário', 'aniversario', false, '#AD1457', NULL, 4, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Confraternização', 'confraternizacao', true, '#6A1B9A', NULL, 5, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Corporativo', 'corporativo', true, '#37474F', NULL, 6, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Casamento', 'casamento', true, '#8D6E63', NULL, 7, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Batizado', 'batizado', true, '#00838F', NULL, 8, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Formatura', 'formatura', true, '#283593', NULL, 9, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Outro', 'outro', false, '#616161', NULL, 10, CURRENT_TIMESTAMP)
ON CONFLICT ("nameKey") DO NOTHING;

INSERT INTO "ReservationShiftSetting" ("shift", "updatedAt")
VALUES ('ALMOCO', CURRENT_TIMESTAMP), ('HAPPY_HOUR', CURRENT_TIMESTAMP), ('JANTAR', CURRENT_TIMESTAMP)
ON CONFLICT ("shift") DO NOTHING;

INSERT INTO "ReservationSettings" ("id", "updatedAt")
VALUES ('singleton', CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;
