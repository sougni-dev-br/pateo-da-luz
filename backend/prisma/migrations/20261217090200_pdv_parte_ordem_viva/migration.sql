-- Ordem da parte única só entre as partes em vigor: as SUBSTITUIDA (divisão desfeita ou refeita) guardam a
-- ordem que tinham, e dividir de novo volta a numerar a partir de 1 (ou depois das partes já fechadas).
DROP INDEX "PdvParte_pedidoId_ordem_key";
CREATE UNIQUE INDEX "PdvParte_ordem_viva" ON "PdvParte"("pedidoId", "ordem") WHERE "status" <> 'SUBSTITUIDA';
CREATE INDEX "PdvParte_pedidoId_idx" ON "PdvParte"("pedidoId");
