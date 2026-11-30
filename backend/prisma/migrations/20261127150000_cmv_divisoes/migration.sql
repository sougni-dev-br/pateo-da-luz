-- Divisão do CMV da loja: regras de rateio do custo por produto e meta por divisão.

-- AlterTable
ALTER TABLE "CmvMeta" ADD COLUMN "divisao" TEXT;

-- Escopo DIVISAO (o SETOR continua válido no banco; a tela passa a usar as divisões).
ALTER TABLE "CmvMeta" DROP CONSTRAINT "CmvMeta_escopo_check";
ALTER TABLE "CmvMeta" ADD CONSTRAINT "CmvMeta_escopo_check" CHECK ("escopo" IN ('GERAL', 'SETOR', 'DIVISAO'));
ALTER TABLE "CmvMeta" DROP CONSTRAINT "CmvMeta_setor_check";
ALTER TABLE "CmvMeta" ADD CONSTRAINT "CmvMeta_setor_check" CHECK (
  ("escopo" = 'GERAL' AND "sectorId" IS NULL AND "divisao" IS NULL)
  OR ("escopo" = 'SETOR' AND "sectorId" IS NOT NULL AND "divisao" IS NULL)
  OR ("escopo" = 'DIVISAO' AND "sectorId" IS NULL AND "divisao" IN ('COZINHA', 'BUFFET', 'PIZZARIA', 'BAR', 'DELIVERY'))
);

-- CreateIndex
CREATE INDEX "CmvMeta_escopo_divisao_vigenciaInicio_idx" ON "CmvMeta"("escopo", "divisao", "vigenciaInicio");

-- CreateTable
CREATE TABLE "CmvDivisaoRegra" (
    "id" TEXT NOT NULL,
    "nivel" TEXT NOT NULL,
    "referenciaId" TEXT NOT NULL,
    "cozinha" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "buffet" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "pizzaria" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "bar" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "delivery" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CmvDivisaoRegra_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CmvDivisaoRegra_nivel_referenciaId_key" ON "CmvDivisaoRegra"("nivel", "referenciaId");

ALTER TABLE "CmvDivisaoRegra" ADD CONSTRAINT "CmvDivisaoRegra_nivel_check" CHECK ("nivel" IN ('PRODUTO', 'SUBCATEGORIA', 'CATEGORIA', 'CATEGORIA_DRE'));
ALTER TABLE "CmvDivisaoRegra" ADD CONSTRAINT "CmvDivisaoRegra_cotas_check" CHECK (
  "cozinha" BETWEEN 0 AND 100 AND "buffet" BETWEEN 0 AND 100 AND "pizzaria" BETWEEN 0 AND 100
  AND "bar" BETWEEN 0 AND 100 AND "delivery" BETWEEN 0 AND 100
  AND "cozinha" + "buffet" + "pizzaria" + "bar" + "delivery" = 100
);
