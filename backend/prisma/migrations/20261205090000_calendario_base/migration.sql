-- Calendário: anotações, categorias e datas comemorativas. Só cria objetos novos.

-- CreateEnum
CREATE TYPE "CalendarShift" AS ENUM ('ALMOCO', 'HAPPY_HOUR', 'JANTAR', 'DIA_TODO');

-- CreateEnum
CREATE TYPE "CalendarPriority" AS ENUM ('NORMAL', 'IMPORTANTE', 'URGENTE');

-- CreateEnum
CREATE TYPE "CalendarRecurrence" AS ENUM ('NENHUMA', 'SEMANAL', 'MENSAL', 'ANUAL');

-- CreateEnum
CREATE TYPE "CalendarCategoryEffect" AS ENUM ('NENHUM', 'DIA_FECHADO', 'BLOQUEIO_AMBIENTE');

-- CreateEnum
CREATE TYPE "CalendarDateScope" AS ENUM ('NACIONAL', 'ESTADUAL', 'MUNICIPAL', 'INTERNA', 'COMEMORATIVA');

-- CreateEnum
CREATE TYPE "CalendarDateRule" AS ENUM ('FIXA', 'DIA_DA_SEMANA_NO_MES', 'PASCOA', 'UNICA');

-- CreateTable
CREATE TABLE "CalendarCategory" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "color" TEXT NOT NULL,
    "icon" TEXT NOT NULL,
    "effect" "CalendarCategoryEffect" NOT NULL DEFAULT 'NENHUM',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CalendarCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CalendarNote" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "categoryId" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "allDay" BOOLEAN NOT NULL DEFAULT true,
    "startTime" TEXT,
    "endTime" TEXT,
    "shift" "CalendarShift" NOT NULL DEFAULT 'DIA_TODO',
    "areaId" TEXT,
    "priority" "CalendarPriority" NOT NULL DEFAULT 'NORMAL',
    "recurrence" "CalendarRecurrence" NOT NULL DEFAULT 'NENHUMA',
    "weekdays" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "recurrenceUntil" DATE,
    "doneAt" TIMESTAMP(3),
    "doneById" TEXT,
    "showOnBoard" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT,
    "deletedAt" TIMESTAMP(3),
    "deletedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CalendarNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CalendarNoteCompletion" (
    "noteId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CalendarNoteCompletion_pkey" PRIMARY KEY ("noteId","date")
);

-- CreateTable
CREATE TABLE "CalendarDate" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "scope" "CalendarDateScope" NOT NULL,
    "rule" "CalendarDateRule" NOT NULL,
    "month" INTEGER,
    "day" INTEGER,
    "weekday" INTEGER,
    "nth" INTEGER,
    "offsetDays" INTEGER NOT NULL DEFAULT 0,
    "date" DATE,
    "isHoliday" BOOLEAN NOT NULL DEFAULT false,
    "highDemand" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CalendarDate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CalendarCategory_nameKey_key" ON "CalendarCategory"("nameKey");

-- CreateIndex
CREATE INDEX "CalendarNote_startDate_endDate_idx" ON "CalendarNote"("startDate", "endDate");

-- CreateIndex
CREATE INDEX "CalendarNote_recurrence_idx" ON "CalendarNote"("recurrence");

-- CreateIndex
CREATE INDEX "CalendarNote_categoryId_idx" ON "CalendarNote"("categoryId");

-- CreateIndex
CREATE UNIQUE INDEX "CalendarDate_nameKey_key" ON "CalendarDate"("nameKey");

-- AddForeignKey
ALTER TABLE "CalendarNote" ADD CONSTRAINT "CalendarNote_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "CalendarCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarNoteCompletion" ADD CONSTRAINT "CalendarNoteCompletion_noteId_fkey" FOREIGN KEY ("noteId") REFERENCES "CalendarNote"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Regras que o Prisma não descreve.
ALTER TABLE "CalendarCategory"
  ADD CONSTRAINT "CalendarCategory_color_hex" CHECK ("color" ~ '^#[0-9A-Fa-f]{6}$');

ALTER TABLE "CalendarNote"
  ADD CONSTRAINT "CalendarNote_period" CHECK ("endDate" >= "startDate"),
  ADD CONSTRAINT "CalendarNote_startTime" CHECK ("startTime" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ADD CONSTRAINT "CalendarNote_endTime" CHECK ("endTime" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ADD CONSTRAINT "CalendarNote_weekdays" CHECK ("weekdays" <@ ARRAY[0, 1, 2, 3, 4, 5, 6]),
  ADD CONSTRAINT "CalendarNote_recurrenceUntil" CHECK ("recurrenceUntil" >= "startDate");

ALTER TABLE "CalendarDate"
  ADD CONSTRAINT "CalendarDate_ranges" CHECK (
    "month" BETWEEN 1 AND 12 AND "day" BETWEEN 1 AND 31 AND "weekday" BETWEEN 0 AND 6
    AND "nth" BETWEEN 1 AND 4 AND "offsetDays" BETWEEN -120 AND 120
  ),
  ADD CONSTRAINT "CalendarDate_rule_fields" CHECK (
    ("rule" = 'FIXA' AND "month" IS NOT NULL AND "day" IS NOT NULL)
    OR ("rule" = 'DIA_DA_SEMANA_NO_MES' AND "month" IS NOT NULL AND "weekday" IS NOT NULL AND "nth" IS NOT NULL)
    OR ("rule" = 'PASCOA')
    OR ("rule" = 'UNICA' AND "date" IS NOT NULL)
  );

-- Dados iniciais. Repetir não desfaz edições feitas na tela.
INSERT INTO "CalendarCategory" ("id", "name", "nameKey", "color", "icon", "effect", "sortOrder", "updatedAt")
VALUES
  (gen_random_uuid()::text, 'Lembrete', 'lembrete', '#2F5F98', 'bell', 'NENHUM', 1, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Fornecedor/Entrega', 'fornecedor entrega', '#6F5523', 'truck', 'NENHUM', 2, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Manutenção', 'manutencao', '#8A650F', 'wrench', 'NENHUM', 3, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Dedetização/Limpeza', 'dedetizacao limpeza', '#276749', 'sparkles', 'NENHUM', 4, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Reunião', 'reuniao', '#37474F', 'users', 'NENHUM', 5, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Treinamento', 'treinamento', '#00695C', 'graduation-cap', 'NENHUM', 6, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Dia Fechado', 'dia fechado', '#9F2D2D', 'door-closed', 'DIA_FECHADO', 7, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Bloqueio de Ambiente', 'bloqueio de ambiente', '#B23C17', 'ban', 'BLOQUEIO_AMBIENTE', 8, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Marketing/Ação', 'marketing acao', '#6A1B9A', 'megaphone', 'NENHUM', 9, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Outro', 'outro', '#616161', 'tag', 'NENHUM', 10, CURRENT_TIMESTAMP)
ON CONFLICT ("nameKey") DO NOTHING;

INSERT INTO "CalendarDate" ("id", "name", "nameKey", "scope", "rule", "month", "day", "weekday", "nth", "offsetDays", "highDemand", "updatedAt")
VALUES
  (gen_random_uuid()::text, 'Dia das Mães', 'dia das maes', 'COMEMORATIVA', 'DIA_DA_SEMANA_NO_MES', 5, NULL, 0, 2, 0, true, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Dia dos Namorados', 'dia dos namorados', 'COMEMORATIVA', 'FIXA', 6, 12, NULL, NULL, 0, true, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Dia dos Pais', 'dia dos pais', 'COMEMORATIVA', 'DIA_DA_SEMANA_NO_MES', 8, NULL, 0, 2, 0, true, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Domingo de Páscoa', 'domingo de pascoa', 'COMEMORATIVA', 'PASCOA', NULL, NULL, NULL, NULL, 0, true, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Black Friday', 'black friday', 'COMEMORATIVA', 'DIA_DA_SEMANA_NO_MES', 11, NULL, 4, 4, 1, true, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Véspera de Natal', 'vespera de natal', 'COMEMORATIVA', 'FIXA', 12, 24, NULL, NULL, 0, true, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Natal', 'natal', 'COMEMORATIVA', 'FIXA', 12, 25, NULL, NULL, 0, true, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Réveillon', 'reveillon', 'COMEMORATIVA', 'FIXA', 12, 31, NULL, NULL, 0, true, CURRENT_TIMESTAMP)
ON CONFLICT ("nameKey") DO NOTHING;

-- Matriz aprovada em 03/12/2026. Ajuste por pessoa na tela de Permissões.
INSERT INTO "RoleMenuPermission"
  ("id", "role", "menuId", "accessLevel", "canView", "canCreate", "canEdit", "canDelete", "canApprove", "canAdmin", "updatedAt")
VALUES
  (gen_random_uuid()::text, 'ADMIN', 'calendar', 'FULL', true, true, true, true, true, true, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'GESTAO_COMPLETA', 'calendar', 'FULL', true, true, true, true, false, false, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'VISUALIZACAO', 'calendar', 'VIEW', true, false, false, false, false, false, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'ESTOQUISTA', 'calendar', 'VIEW', true, false, false, false, false, false, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'ADMIN', 'calendar-values', 'FULL', true, true, true, true, true, true, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'GESTAO_COMPLETA', 'calendar-values', 'VIEW', true, false, false, false, false, false, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'VISUALIZACAO', 'calendar-values', 'NONE', false, false, false, false, false, false, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'ESTOQUISTA', 'calendar-values', 'NONE', false, false, false, false, false, false, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'ADMIN', 'calendar-board', 'FULL', true, true, true, true, true, true, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'GESTAO_COMPLETA', 'calendar-board', 'VIEW', true, false, false, false, false, false, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'VISUALIZACAO', 'calendar-board', 'NONE', false, false, false, false, false, false, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'ESTOQUISTA', 'calendar-board', 'NONE', false, false, false, false, false, false, CURRENT_TIMESTAMP)
ON CONFLICT ("role", "menuId") DO NOTHING;
