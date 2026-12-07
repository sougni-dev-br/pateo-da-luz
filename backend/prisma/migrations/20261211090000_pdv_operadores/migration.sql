-- PDV Fase 1B (a): trilha de eventos, quem fez cada ação (operadorId) e travas contra apagar venda.
-- Só toca tabelas do PDV. Ids de usuário seguem sem FK para "User" (padrão da Fase 1), conferidos aqui e no serviço.

-- ── Ids órfãos: para a migration antes de preencher ─────────────────────────
DO $$
DECLARE
  orfaos INTEGER;
BEGIN
  SELECT COUNT(*) INTO orfaos FROM (
    SELECT "lancadoPorId" AS id FROM "PdvItemPedido"
    UNION SELECT "lancadoPorId" FROM "PdvPagamento"
    UNION SELECT "usuarioId" FROM "PdvAjusteAuditoria"
    UNION SELECT "usuarioId" FROM "TurnoCaixaMovimento"
  ) ids WHERE NOT EXISTS (SELECT 1 FROM "User" u WHERE u."id" = ids.id);
  IF orfaos > 0 THEN
    RAISE EXCEPTION 'PDV: % id(s) de usuário sem cadastro nas vendas do PDV. Corrija antes de migrar.', orfaos;
  END IF;
END $$;

-- ── Enums ───────────────────────────────────────────────────────────────────
CREATE TYPE "PdvIdentificacaoForma" AS ENUM ('LOGIN', 'SENHA_PDV');

CREATE TYPE "PdvEventoTipo" AS ENUM (
  'CONTA_ABERTA', 'ITEM_LANCADO', 'OBSERVACAO', 'PESSOAS', 'ENVIO_PRODUCAO', 'PRE_CONTA', 'CONTA_PEDIDA',
  'TRANSFERENCIA_ITEM', 'TRANSFERENCIA_MESA', 'JUNCAO', 'DESCONTO', 'ACRESCIMO', 'TAXA_SERVICO', 'CONSUMIDOR',
  'CANCELAMENTO_ITEM', 'CANCELAMENTO_PEDIDO', 'PAGAMENTO', 'ESTORNO_PAGAMENTO', 'CONTA_FECHADA',
  'TURNO_ABERTO', 'TURNO_FECHADO', 'SANGRIA', 'SUPRIMENTO', 'SESSAO_ABERTA', 'SESSAO_ENCERRADA'
);

-- ── Quem fez: operadorId nas tabelas de venda e caixa ───────────────────────
ALTER TABLE "PdvItemPedido" ADD COLUMN "operadorId" TEXT;
ALTER TABLE "PdvPagamento" ADD COLUMN "operadorId" TEXT;
ALTER TABLE "PdvAjusteAuditoria" ADD COLUMN "operadorId" TEXT;
ALTER TABLE "TurnoCaixaMovimento" ADD COLUMN "operadorId" TEXT;

UPDATE "PdvItemPedido" SET "operadorId" = "lancadoPorId";
UPDATE "PdvPagamento" SET "operadorId" = "lancadoPorId";
UPDATE "PdvAjusteAuditoria" SET "operadorId" = "usuarioId";
UPDATE "TurnoCaixaMovimento" SET "operadorId" = "usuarioId";

ALTER TABLE "PdvItemPedido" ALTER COLUMN "operadorId" SET NOT NULL;
ALTER TABLE "PdvPagamento" ALTER COLUMN "operadorId" SET NOT NULL;
ALTER TABLE "PdvAjusteAuditoria" ALTER COLUMN "operadorId" SET NOT NULL;
ALTER TABLE "TurnoCaixaMovimento" ALTER COLUMN "operadorId" SET NOT NULL;

-- ── Trilha de eventos (só inclusão) ─────────────────────────────────────────
CREATE TABLE "PdvEvento" (
  "id" TEXT NOT NULL,
  "chave" TEXT NOT NULL,
  "em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "tipo" "PdvEventoTipo" NOT NULL,
  "turnoId" TEXT,
  "pedidoId" TEXT,
  "comandaId" TEXT,
  "itemId" TEXT,
  "pagamentoId" TEXT,
  "terminalId" TEXT,
  "sessaoId" TEXT,
  "usuarioSessaoId" TEXT,
  "operadorId" TEXT NOT NULL,
  "forma" "PdvIdentificacaoForma" NOT NULL,
  "supervisorId" TEXT,
  "motivo" TEXT,
  "antes" JSONB,
  "depois" JSONB,
  CONSTRAINT "PdvEvento_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PdvEvento_chave_key" ON "PdvEvento"("chave");
CREATE INDEX "PdvEvento_pedidoId_em_idx" ON "PdvEvento"("pedidoId", "em");
CREATE INDEX "PdvEvento_turnoId_em_idx" ON "PdvEvento"("turnoId", "em");
CREATE INDEX "PdvEvento_operadorId_em_idx" ON "PdvEvento"("operadorId", "em");
CREATE INDEX "PdvEvento_terminalId_em_idx" ON "PdvEvento"("terminalId", "em");

ALTER TABLE "PdvEvento" ADD CONSTRAINT "PdvEvento_turnoId_fkey" FOREIGN KEY ("turnoId") REFERENCES "TurnoCaixa"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "PdvEvento" ADD CONSTRAINT "PdvEvento_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "PdvPedido"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "PdvEvento" ADD CONSTRAINT "PdvEvento_comandaId_fkey" FOREIGN KEY ("comandaId") REFERENCES "PdvComanda"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "PdvEvento" ADD CONSTRAINT "PdvEvento_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "PdvItemPedido"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "PdvEvento" ADD CONSTRAINT "PdvEvento_pagamentoId_fkey" FOREIGN KEY ("pagamentoId") REFERENCES "PdvPagamento"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "PdvEvento" ADD CONSTRAINT "PdvEvento_terminalId_fkey" FOREIGN KEY ("terminalId") REFERENCES "PdvTerminal"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "PdvEvento" ADD CONSTRAINT "PdvEvento_sessaoId_fkey" FOREIGN KEY ("sessaoId") REFERENCES "PdvSessao"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ── Travas: trilha não muda; venda, item, pagamento e ajuste não se apagam ──
-- A limpeza da suíte de testes só passa no banco cujo nome termina em "_teste" e com a chave ligada na transação.
CREATE FUNCTION "pdv_bloquear_alteracao"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_database() LIKE '%\_teste' AND current_setting('pdv.limpeza_de_teste', true) = 'on' THEN
    IF TG_LEVEL = 'ROW' THEN
      RETURN OLD;
    END IF;
    RETURN NULL;
  END IF;
  RAISE EXCEPTION 'PDV: % em "%" não é permitido: vendas e trilha não se apagam nem se reescrevem.', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'P0001';
END;
$$;

CREATE TRIGGER "PdvEvento_imutavel" BEFORE UPDATE OR DELETE ON "PdvEvento" FOR EACH ROW EXECUTE FUNCTION "pdv_bloquear_alteracao"();
CREATE TRIGGER "PdvEvento_sem_truncate" BEFORE TRUNCATE ON "PdvEvento" FOR EACH STATEMENT EXECUTE FUNCTION "pdv_bloquear_alteracao"();

CREATE TRIGGER "PdvAjusteAuditoria_imutavel" BEFORE UPDATE OR DELETE ON "PdvAjusteAuditoria" FOR EACH ROW EXECUTE FUNCTION "pdv_bloquear_alteracao"();
CREATE TRIGGER "PdvAjusteAuditoria_sem_truncate" BEFORE TRUNCATE ON "PdvAjusteAuditoria" FOR EACH STATEMENT EXECUTE FUNCTION "pdv_bloquear_alteracao"();

CREATE TRIGGER "PdvPedido_sem_delete" BEFORE DELETE ON "PdvPedido" FOR EACH ROW EXECUTE FUNCTION "pdv_bloquear_alteracao"();
CREATE TRIGGER "PdvPedido_sem_truncate" BEFORE TRUNCATE ON "PdvPedido" FOR EACH STATEMENT EXECUTE FUNCTION "pdv_bloquear_alteracao"();

CREATE TRIGGER "PdvItemPedido_sem_delete" BEFORE DELETE ON "PdvItemPedido" FOR EACH ROW EXECUTE FUNCTION "pdv_bloquear_alteracao"();
CREATE TRIGGER "PdvItemPedido_sem_truncate" BEFORE TRUNCATE ON "PdvItemPedido" FOR EACH STATEMENT EXECUTE FUNCTION "pdv_bloquear_alteracao"();

CREATE TRIGGER "PdvPagamento_sem_delete" BEFORE DELETE ON "PdvPagamento" FOR EACH ROW EXECUTE FUNCTION "pdv_bloquear_alteracao"();
CREATE TRIGGER "PdvPagamento_sem_truncate" BEFORE TRUNCATE ON "PdvPagamento" FOR EACH STATEMENT EXECUTE FUNCTION "pdv_bloquear_alteracao"();
