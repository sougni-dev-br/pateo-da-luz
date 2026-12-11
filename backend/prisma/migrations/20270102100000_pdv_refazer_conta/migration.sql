-- "Cancelar e refazer": a conta nova aponta para a conta cancelada que ela refaz (uma só vez cada).
ALTER TABLE "PdvPedido" ADD COLUMN "refeitoDeId" TEXT;
CREATE UNIQUE INDEX "PdvPedido_refeitoDeId_key" ON "PdvPedido"("refeitoDeId");
ALTER TABLE "PdvPedido" ADD CONSTRAINT "PdvPedido_refeitoDeId_fkey" FOREIGN KEY ("refeitoDeId") REFERENCES "PdvPedido"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TYPE "PdvEventoTipo" ADD VALUE IF NOT EXISTS 'CONTA_REFEITA';
