-- Gorjeta: cobrança errada do funcionário, descontada em parcelas com teto por período.
ALTER TYPE "TipValeType" ADD VALUE IF NOT EXISTS 'COBRANCA_ERRADA';

ALTER TABLE "TipPeriod" ADD COLUMN IF NOT EXISTS "tetoCobrancaPct" DECIMAL(5,2) NOT NULL DEFAULT 30;

CREATE TABLE IF NOT EXISTS "TipCobrancaErrada" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "ocorrenciaEm" DATE NOT NULL,
  "referencia" TEXT,
  "descricao" TEXT NOT NULL,
  "valorTotal" DECIMAL(14,2) NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'ABERTA',
  "perdoadoValor" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "encerradaPeriodId" TEXT,
  "canceledAt" TIMESTAMP(3),
  "canceledById" TEXT,
  "canceledByName" TEXT,
  "cancelReason" TEXT,
  "createdById" TEXT NOT NULL,
  "createdByName" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedById" TEXT,
  "updatedAt" TIMESTAMP(3),
  CONSTRAINT "TipCobrancaErrada_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TipCobrancaErrada_status_check" CHECK ("status" IN ('ABERTA', 'QUITADA', 'CANCELADA')),
  CONSTRAINT "TipCobrancaErrada_valor_check" CHECK ("valorTotal" > 0 AND "perdoadoValor" >= 0)
);
CREATE INDEX IF NOT EXISTS "TipCobrancaErrada_employeeId_status_idx" ON "TipCobrancaErrada"("employeeId", "status");
DO $$ BEGIN
  ALTER TABLE "TipCobrancaErrada" ADD CONSTRAINT "TipCobrancaErrada_employeeId_fkey"
    FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "TipVale" ADD COLUMN IF NOT EXISTS "cobrancaId" TEXT;
CREATE INDEX IF NOT EXISTS "TipVale_cobrancaId_idx" ON "TipVale"("cobrancaId");
DO $$ BEGIN
  ALTER TABLE "TipVale" ADD CONSTRAINT "TipVale_cobrancaId_fkey"
    FOREIGN KEY ("cobrancaId") REFERENCES "TipCobrancaErrada"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
