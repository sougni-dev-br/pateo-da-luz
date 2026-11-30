-- Ocorrências de funcionários: descontam pontos do rateio da gorjeta do ciclo.
CREATE TABLE "OcorrenciaTipo" (
    "id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "pontos" DECIMAL(6,2) NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "OcorrenciaTipo_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "OcorrenciaTipo_pontos_positivo" CHECK ("pontos" > 0)
);

CREATE TABLE "Ocorrencia" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "tipoId" TEXT NOT NULL,
    "data" DATE NOT NULL,
    "pontos" DECIMAL(6,2) NOT NULL,
    "descricao" TEXT NOT NULL,
    "motivoPontos" TEXT,
    "createdById" TEXT NOT NULL,
    "createdByName" TEXT,
    "updatedById" TEXT,
    "updatedByName" TEXT,
    "canceledAt" TIMESTAMP(3),
    "canceledById" TEXT,
    "canceledByName" TEXT,
    "cancelReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Ocorrencia_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Ocorrencia_pontos_positivo" CHECK ("pontos" > 0)
);

CREATE UNIQUE INDEX "OcorrenciaTipo_nome_key" ON "OcorrenciaTipo"("nome");
CREATE INDEX "Ocorrencia_employeeId_data_idx" ON "Ocorrencia"("employeeId", "data");
CREATE INDEX "Ocorrencia_data_idx" ON "Ocorrencia"("data");

ALTER TABLE "Ocorrencia" ADD CONSTRAINT "Ocorrencia_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Ocorrencia" ADD CONSTRAINT "Ocorrencia_tipoId_fkey" FOREIGN KEY ("tipoId") REFERENCES "OcorrenciaTipo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
