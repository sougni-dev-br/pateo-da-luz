-- Motivos padronizados, cortesia por item e produto esgotado. Só acréscimos.
ALTER TYPE "PdvAjusteTipo" ADD VALUE 'CORTESIA';
ALTER TYPE "PdvEventoTipo" ADD VALUE 'CORTESIA';

CREATE TYPE "PdvMotivoTipo" AS ENUM ('CANCELAMENTO', 'DESCONTO', 'CORTESIA');

CREATE TABLE "PdvMotivo" (
    "id" TEXT NOT NULL,
    "tipo" "PdvMotivoTipo" NOT NULL,
    "nome" TEXT NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PdvMotivo_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PdvMotivo_tipo_nome_key" ON "PdvMotivo"("tipo", "nome");

INSERT INTO "PdvMotivo" ("id", "tipo", "nome") VALUES
  ('motivo_canc_desistiu', 'CANCELAMENTO', 'Cliente desistiu'),
  ('motivo_canc_errado', 'CANCELAMENTO', 'Lançamento errado'),
  ('motivo_canc_demora', 'CANCELAMENTO', 'Demora no preparo'),
  ('motivo_canc_falta', 'CANCELAMENTO', 'Produto em falta'),
  ('motivo_canc_prato', 'CANCELAMENTO', 'Problema com o prato'),
  ('motivo_canc_outro', 'CANCELAMENTO', 'Outro'),
  ('motivo_desc_reclamacao', 'DESCONTO', 'Reclamação do cliente'),
  ('motivo_desc_funcionario', 'DESCONTO', 'Funcionário'),
  ('motivo_desc_frequente', 'DESCONTO', 'Cliente frequente'),
  ('motivo_desc_preco', 'DESCONTO', 'Acerto de preço'),
  ('motivo_desc_outro', 'DESCONTO', 'Outro'),
  ('motivo_cort_aniversario', 'CORTESIA', 'Aniversário'),
  ('motivo_cort_erro', 'CORTESIA', 'Compensação por erro'),
  ('motivo_cort_casa', 'CORTESIA', 'Cliente da casa'),
  ('motivo_cort_divulgacao', 'CORTESIA', 'Divulgação'),
  ('motivo_cort_outro', 'CORTESIA', 'Outro');

ALTER TABLE "PdvAjusteAuditoria" ADD COLUMN "motivoId" TEXT;
ALTER TABLE "PdvAjusteAuditoria" ADD CONSTRAINT "PdvAjusteAuditoria_motivoId_fkey"
  FOREIGN KEY ("motivoId") REFERENCES "PdvMotivo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PdvItemPedido" ADD COLUMN "cortesia" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "PdvProduto" ADD COLUMN "esgotadoEm" TIMESTAMP(3);
