-- Ambientes de produção (Cozinha, Bar…) com a impressora térmica de cada um, produção por produto
-- e a fila das comandas de produção e de cancelamento. Só cria; nada existente muda de valor.

CREATE TYPE "PdvImpressaoTipo" AS ENUM ('PRODUCAO', 'CANCELAMENTO');
CREATE TYPE "PdvImpressaoStatus" AS ENUM ('PENDENTE', 'IMPRESSA', 'FALHOU', 'SEM_IMPRESSORA');

CREATE TABLE "PdvAmbienteProducao" (
    "id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "impressoraHost" TEXT,
    "impressoraPorta" INTEGER NOT NULL DEFAULT 9100,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PdvAmbienteProducao_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PdvAmbienteProducao_nome_key" ON "PdvAmbienteProducao"("nome");

ALTER TABLE "PdvProduto" ADD COLUMN "ambienteProducaoId" TEXT,
ADD COLUMN "producaoAtiva" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "PdvProduto_ambienteProducaoId_idx" ON "PdvProduto"("ambienteProducaoId");
ALTER TABLE "PdvProduto" ADD CONSTRAINT "PdvProduto_ambienteProducaoId_fkey" FOREIGN KEY ("ambienteProducaoId") REFERENCES "PdvAmbienteProducao"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "PdvImpressao" (
    "id" TEXT NOT NULL,
    "chave" TEXT NOT NULL,
    "tipo" "PdvImpressaoTipo" NOT NULL,
    "ambienteId" TEXT NOT NULL,
    "pedidoId" TEXT NOT NULL,
    "texto" TEXT NOT NULL,
    "status" "PdvImpressaoStatus" NOT NULL DEFAULT 'PENDENTE',
    "tentativas" INTEGER NOT NULL DEFAULT 0,
    "ultimoErro" TEXT,
    "impressaEm" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PdvImpressao_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PdvImpressao_chave_key" ON "PdvImpressao"("chave");
CREATE INDEX "PdvImpressao_status_idx" ON "PdvImpressao"("status");
CREATE INDEX "PdvImpressao_pedidoId_idx" ON "PdvImpressao"("pedidoId");
CREATE INDEX "PdvImpressao_ambienteId_idx" ON "PdvImpressao"("ambienteId");
ALTER TABLE "PdvImpressao" ADD CONSTRAINT "PdvImpressao_ambienteId_fkey" FOREIGN KEY ("ambienteId") REFERENCES "PdvAmbienteProducao"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PdvImpressao" ADD CONSTRAINT "PdvImpressao_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "PdvPedido"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
