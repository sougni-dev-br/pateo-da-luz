-- Contrato de experiência: prazos ajustados e avaliações. Só tabelas novas e um valor novo de aviso.
ALTER TYPE "NotificationType" ADD VALUE 'DEADLINE';

CREATE TYPE "ExperienciaTipo" AS ENUM ('REGISTRADO', 'TESTE');
CREATE TYPE "ExperienciaDecisao" AS ENUM ('PRORROGAR', 'EFETIVAR', 'ENCERRAR');

CREATE TABLE "ExperienciaContrato" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "tipo" "ExperienciaTipo" NOT NULL,
    "inicio" DATE NOT NULL,
    "inicioManual" BOOLEAN NOT NULL DEFAULT false,
    "dias1" INTEGER NOT NULL,
    "dias2" INTEGER NOT NULL,
    "dispensado" BOOLEAN NOT NULL DEFAULT false,
    "observacao" TEXT,
    "updatedById" TEXT NOT NULL,
    "updatedByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ExperienciaContrato_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ExperienciaAvaliacao" (
    "id" TEXT NOT NULL,
    "contratoId" TEXT NOT NULL,
    "etapa" INTEGER NOT NULL,
    "pontualidade" INTEGER,
    "qualidade" INTEGER,
    "equipe" INTEGER,
    "postura" INTEGER,
    "comentario" TEXT,
    "decisao" "ExperienciaDecisao",
    "authorId" TEXT NOT NULL,
    "authorName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ExperienciaAvaliacao_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ExperienciaContrato_employeeId_tipo_inicio_key" ON "ExperienciaContrato"("employeeId", "tipo", "inicio");
CREATE UNIQUE INDEX "ExperienciaAvaliacao_contratoId_etapa_key" ON "ExperienciaAvaliacao"("contratoId", "etapa");

ALTER TABLE "ExperienciaContrato" ADD CONSTRAINT "ExperienciaContrato_employeeId_fkey"
    FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ExperienciaAvaliacao" ADD CONSTRAINT "ExperienciaAvaliacao_contratoId_fkey"
    FOREIGN KEY ("contratoId") REFERENCES "ExperienciaContrato"("id") ON DELETE CASCADE ON UPDATE CASCADE;
