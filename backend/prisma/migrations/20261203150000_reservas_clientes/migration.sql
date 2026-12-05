-- CreateEnum
CREATE TYPE "ContactChannel" AS ENUM ('TELEFONE', 'WHATSAPP', 'INSTAGRAM', 'PRESENCIAL', 'SITE', 'OUTRO');

-- CreateTable
CREATE TABLE "CustomerSource" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomerSource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Customer" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "phone" TEXT,
    "isWhatsapp" BOOLEAN NOT NULL DEFAULT true,
    "secondaryPhone" TEXT,
    "email" TEXT,
    "birthDay" INTEGER,
    "birthMonth" INTEGER,
    "birthYear" INTEGER,
    "city" TEXT,
    "neighborhood" TEXT,
    "sourceId" TEXT,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "companyName" TEXT,
    "marketingConsent" BOOLEAN NOT NULL DEFAULT false,
    "consentAt" TIMESTAMP(3),
    "consentChannel" "ContactChannel",
    "consentByUserId" TEXT,
    "notes" TEXT,
    "anonymizedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Customer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerConsentEvent" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "granted" BOOLEAN NOT NULL,
    "channel" "ContactChannel" NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CustomerConsentEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CustomerSource_nameKey_key" ON "CustomerSource"("nameKey");

-- CreateIndex
CREATE UNIQUE INDEX "Customer_phone_key" ON "Customer"("phone");

-- CreateIndex
CREATE INDEX "Customer_nameKey_idx" ON "Customer"("nameKey");

-- CreateIndex
CREATE INDEX "Customer_birthMonth_birthDay_idx" ON "Customer"("birthMonth", "birthDay");

-- CreateIndex
CREATE INDEX "Customer_sourceId_idx" ON "Customer"("sourceId");

-- CreateIndex
CREATE INDEX "Customer_marketingConsent_idx" ON "Customer"("marketingConsent");

-- CreateIndex
CREATE INDEX "Customer_tags_idx" ON "Customer" USING GIN ("tags");

-- CreateIndex
CREATE INDEX "CustomerConsentEvent_customerId_createdAt_idx" ON "CustomerConsentEvent"("customerId", "createdAt");

-- AddForeignKey
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "CustomerSource"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerConsentEvent" ADD CONSTRAINT "CustomerConsentEvent_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Regras que o Prisma não descreve.
ALTER TABLE "Customer"
  ADD CONSTRAINT "Customer_birthDay_range" CHECK ("birthDay" BETWEEN 1 AND 31),
  ADD CONSTRAINT "Customer_birthMonth_range" CHECK ("birthMonth" BETWEEN 1 AND 12),
  ADD CONSTRAINT "Customer_birthday_pair" CHECK (("birthDay" IS NULL) = ("birthMonth" IS NULL)),
  -- Só quem foi anonimizado fica sem telefone.
  ADD CONSTRAINT "Customer_phone_required" CHECK ("phone" IS NOT NULL OR "anonymizedAt" IS NOT NULL);

-- Origens de captação iniciais. Repetir não desfaz edições feitas na tela.
INSERT INTO "CustomerSource" ("id", "name", "nameKey", "sortOrder", "updatedAt")
VALUES
  (gen_random_uuid()::text, 'Instagram', 'instagram', 1, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Google/Maps', 'google maps', 2, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Indicação', 'indicacao', 3, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Passou na frente', 'passou na frente', 4, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Site', 'site', 5, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'iFood/delivery', 'ifood delivery', 6, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Evento anterior', 'evento anterior', 7, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Outro', 'outro', 8, CURRENT_TIMESTAMP)
ON CONFLICT ("nameKey") DO NOTHING;

-- Acesso inicial por perfil; o administrador ajusta por usuário em Usuários > Permissões.
INSERT INTO "RoleMenuPermission"
  ("id", "role", "menuId", "accessLevel", "canView", "canCreate", "canEdit", "canDelete", "canApprove", "canAdmin", "updatedAt")
VALUES
  (gen_random_uuid()::text, 'ADMIN', 'reservations', 'FULL', true, true, true, true, true, true, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'GESTAO_COMPLETA', 'reservations', 'FULL', true, true, true, true, true, true, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'VISUALIZACAO', 'reservations', 'NONE', false, false, false, false, false, false, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'ESTOQUISTA', 'reservations', 'NONE', false, false, false, false, false, false, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'ADMIN', 'reservation-events', 'FULL', true, true, true, true, true, true, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'GESTAO_COMPLETA', 'reservation-events', 'FULL', true, true, true, true, true, true, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'VISUALIZACAO', 'reservation-events', 'NONE', false, false, false, false, false, false, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'ESTOQUISTA', 'reservation-events', 'NONE', false, false, false, false, false, false, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'ADMIN', 'reservation-events-values', 'FULL', true, true, true, true, true, true, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'GESTAO_COMPLETA', 'reservation-events-values', 'FULL', true, true, true, true, true, true, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'VISUALIZACAO', 'reservation-events-values', 'NONE', false, false, false, false, false, false, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'ESTOQUISTA', 'reservation-events-values', 'NONE', false, false, false, false, false, false, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'ADMIN', 'customers', 'FULL', true, true, true, true, true, true, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'GESTAO_COMPLETA', 'customers', 'FULL', true, true, true, false, false, false, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'VISUALIZACAO', 'customers', 'NONE', false, false, false, false, false, false, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'ESTOQUISTA', 'customers', 'NONE', false, false, false, false, false, false, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'ADMIN', 'customers-export', 'FULL', true, true, true, true, true, true, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'GESTAO_COMPLETA', 'customers-export', 'NONE', false, false, false, false, false, false, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'VISUALIZACAO', 'customers-export', 'NONE', false, false, false, false, false, false, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'ESTOQUISTA', 'customers-export', 'NONE', false, false, false, false, false, false, CURRENT_TIMESTAMP)
ON CONFLICT ("role", "menuId") DO NOTHING;
