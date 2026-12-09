-- Fase 2 (e): cancelamento da NFC-e (evento 110111) e ocorrências fiscais (D-F2-6).

-- Novos valores de enum (não são usados nesta mesma migration).
ALTER TYPE "PdvAjusteTipo" ADD VALUE IF NOT EXISTS 'CANCELAMENTO_NOTA';
ALTER TYPE "PdvEventoTipo" ADD VALUE IF NOT EXISTS 'NOTA_CANCELADA';

CREATE TYPE "FiscalOcorrenciaTipo" AS ENUM ('CANCELAMENTO_FORA_DO_PRAZO', 'CANCELAMENTO_COM_CAIXA_ENTREGUE');

-- Dados do cancelamento na própria nota.
ALTER TABLE "NotaFiscal"
  ADD COLUMN "canceladaEm" TIMESTAMP(3),
  ADD COLUMN "protocoloCancelamento" TEXT,
  ADD COLUMN "xmlCancelamentoGz" BYTEA,
  ADD COLUMN "canceladaPorId" TEXT,
  ADD COLUMN "cancelamentoSupervisorId" TEXT;

-- Só a nota autorizada vira cancelada, e o cancelamento gravado não se desfaz nem se reescreve.
CREATE FUNCTION "nota_fiscal_cancelamento_fixo"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."estado" = 'CANCELADA' AND OLD."canceladaEm" IS NOT NULL AND (
       NEW."estado" IS DISTINCT FROM OLD."estado" OR NEW."canceladaEm" IS DISTINCT FROM OLD."canceladaEm"
       OR NEW."protocoloCancelamento" IS DISTINCT FROM OLD."protocoloCancelamento"
       OR NEW."xmlCancelamentoGz" IS DISTINCT FROM OLD."xmlCancelamentoGz") THEN
    RAISE EXCEPTION 'NFC-e: o cancelamento registrado não se desfaz.' USING ERRCODE = 'P0001';
  END IF;
  IF NEW."canceladaEm" IS NOT NULL AND OLD."canceladaEm" IS NULL AND OLD."estado" <> 'AUTORIZADA' THEN
    RAISE EXCEPTION 'NFC-e: só a nota autorizada pode ser cancelada.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "NotaFiscal_cancelamento_fixo" BEFORE UPDATE ON "NotaFiscal" FOR EACH ROW EXECUTE FUNCTION "nota_fiscal_cancelamento_fixo"();

-- Ocorrências: só inclusão.
CREATE TABLE "FiscalOcorrencia" (
    "id" TEXT NOT NULL,
    "clientId" TEXT,
    "notaId" TEXT NOT NULL,
    "tipo" "FiscalOcorrenciaTipo" NOT NULL,
    "motivo" TEXT NOT NULL,
    "supervisorId" TEXT,
    "registradaPorId" TEXT NOT NULL,
    "detalhe" JSONB,
    "em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FiscalOcorrencia_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "FiscalOcorrencia_clientId_key" ON "FiscalOcorrencia"("clientId");
CREATE INDEX "FiscalOcorrencia_notaId_idx" ON "FiscalOcorrencia"("notaId");
CREATE INDEX "FiscalOcorrencia_em_idx" ON "FiscalOcorrencia"("em");
ALTER TABLE "FiscalOcorrencia" ADD CONSTRAINT "FiscalOcorrencia_notaId_fkey" FOREIGN KEY ("notaId") REFERENCES "NotaFiscal"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "FiscalOcorrencia" ADD CONSTRAINT "FiscalOcorrencia_motivo_tamanho" CHECK (char_length("motivo") BETWEEN 3 AND 500);
CREATE TRIGGER "FiscalOcorrencia_imutavel" BEFORE UPDATE OR DELETE ON "FiscalOcorrencia" FOR EACH ROW EXECUTE FUNCTION "pdv_bloquear_alteracao"();
CREATE TRIGGER "FiscalOcorrencia_sem_truncate" BEFORE TRUNCATE ON "FiscalOcorrencia" FOR EACH STATEMENT EXECUTE FUNCTION "pdv_bloquear_alteracao"();
