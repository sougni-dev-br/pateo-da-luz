-- Comanda saindo agora (trava contra impressão em dobro), comanda descartada (itens cancelados antes de sair)
-- e os itens de cada comanda. Valores de enum em migration própria; nada existente muda de valor.
ALTER TYPE "PdvImpressaoStatus" ADD VALUE IF NOT EXISTS 'IMPRIMINDO';
ALTER TYPE "PdvImpressaoStatus" ADD VALUE IF NOT EXISTS 'DESCARTADA';
ALTER TABLE "PdvImpressao" ADD COLUMN IF NOT EXISTS "itemIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
