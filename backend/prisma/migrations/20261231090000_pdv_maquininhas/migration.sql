-- PDV, relatórios PR 3: cada aparelho de cartão cadastrado, e em qual deles o pagamento passou.
-- Só acréscimos: os pagamentos antigos ficam sem aparelho.
CREATE TABLE "PdvMaquininha" (
    "id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "credenciadoraId" TEXT NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PdvMaquininha_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PdvMaquininha_nome_key" ON "PdvMaquininha"("nome");

ALTER TABLE "PdvMaquininha" ADD CONSTRAINT "PdvMaquininha_credenciadoraId_fkey"
    FOREIGN KEY ("credenciadoraId") REFERENCES "PdvCredenciadora"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "PdvPagamento" ADD COLUMN "maquininhaId" TEXT;

CREATE INDEX "PdvPagamento_maquininhaId_idx" ON "PdvPagamento"("maquininhaId");

ALTER TABLE "PdvPagamento" ADD CONSTRAINT "PdvPagamento_maquininhaId_fkey"
    FOREIGN KEY ("maquininhaId") REFERENCES "PdvMaquininha"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Dinheiro, Pix e "outro" não passam em aparelho.
ALTER TABLE "PdvPagamento" ADD CONSTRAINT "PdvPagamento_maquininha_so_em_cartao"
    CHECK ("maquininhaId" IS NULL OR "forma" IN ('CREDITO', 'DEBITO', 'VALE_REFEICAO', 'VALE_ALIMENTACAO'));
