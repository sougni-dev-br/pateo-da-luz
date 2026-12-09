-- O número da tentativa substituída pela contingência continua ocupado: nenhuma outra nota viva o usa.
DROP INDEX IF EXISTS "NotaFiscal_numero_vivo";
CREATE UNIQUE INDEX "NotaFiscal_numero_vivo" ON "NotaFiscal" ("modelo", "serie", "ambiente", "numero")
  WHERE "estado" IN ('ENVIADA', 'AUTORIZADA', 'CONTINGENCIA_PENDENTE', 'CANCELADA', 'SUBSTITUIDA');
-- A rotina de transmissão procura as contingências pendentes e as tentativas substituídas.
CREATE INDEX IF NOT EXISTS "NotaFiscal_substituiNotaId_idx" ON "NotaFiscal" ("substituiNotaId");
