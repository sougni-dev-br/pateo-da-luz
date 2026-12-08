-- Conta dividida (docs/PDV_CONTA_DIVIDIDA_PLANO.md): divisão, partes, fração de cada item na parte;
-- pagamento e nota passam a apontar para a parte. Aditiva: nada existente muda de valor.

CREATE TYPE "PdvDivisaoEstado" AS ENUM ('ATIVA', 'DESFEITA');
CREATE TYPE "PdvParteStatus" AS ENUM ('ABERTA', 'AGUARDANDO_NOTA', 'CONCLUIDA', 'SUBSTITUIDA');

ALTER TABLE "NotaFiscal" ADD COLUMN "parteId" TEXT;
ALTER TABLE "PdvPagamento" ADD COLUMN "parteId" TEXT;

CREATE TABLE "PdvDivisao" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "pedidoId" TEXT NOT NULL,
    "versao" INTEGER NOT NULL DEFAULT 1,
    "pessoas" INTEGER NOT NULL,
    "estado" "PdvDivisaoEstado" NOT NULL DEFAULT 'ATIVA',
    "criadaPorId" TEXT NOT NULL,
    "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "desfeitaEm" TIMESTAMP(3),
    CONSTRAINT "PdvDivisao_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "PdvParte" (
    "id" TEXT NOT NULL,
    "divisaoId" TEXT NOT NULL,
    "pedidoId" TEXT NOT NULL,
    "ordem" INTEGER NOT NULL,
    "status" "PdvParteStatus" NOT NULL DEFAULT 'ABERTA',
    "taxaServico" DECIMAL(14,2) NOT NULL,
    "total" DECIMAL(14,2) NOT NULL,
    "trocoValor" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "consumidorDocumento" TEXT,
    "consumidorTipo" "PdvConsumidorTipo",
    "concluidaEm" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PdvParte_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "PdvParteItem" (
    "id" TEXT NOT NULL,
    "parteId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "valorBruto" DECIMAL(14,2) NOT NULL,
    "desconto" DECIMAL(14,2) NOT NULL,
    "acrescimo" DECIMAL(14,2) NOT NULL,
    "taxaServico" DECIMAL(14,2) NOT NULL,
    "quantidadeFiscal" DECIMAL(14,4) NOT NULL,
    "valorUnitarioFiscal" DECIMAL(24,10) NOT NULL,
    CONSTRAINT "PdvParteItem_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PdvDivisao_clientId_key" ON "PdvDivisao"("clientId");
CREATE INDEX "PdvDivisao_pedidoId_idx" ON "PdvDivisao"("pedidoId");
CREATE INDEX "PdvParte_divisaoId_idx" ON "PdvParte"("divisaoId");
CREATE UNIQUE INDEX "PdvParte_pedidoId_ordem_key" ON "PdvParte"("pedidoId", "ordem");
CREATE INDEX "PdvParteItem_itemId_idx" ON "PdvParteItem"("itemId");
CREATE UNIQUE INDEX "PdvParteItem_parteId_itemId_key" ON "PdvParteItem"("parteId", "itemId");
CREATE INDEX "NotaFiscal_parteId_idx" ON "NotaFiscal"("parteId");
CREATE INDEX "PdvPagamento_parteId_idx" ON "PdvPagamento"("parteId");
ALTER TABLE "PdvPagamento" ADD CONSTRAINT "PdvPagamento_parteId_fkey" FOREIGN KEY ("parteId") REFERENCES "PdvParte"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "NotaFiscal" ADD CONSTRAINT "NotaFiscal_parteId_fkey" FOREIGN KEY ("parteId") REFERENCES "PdvParte"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "PdvDivisao" ADD CONSTRAINT "PdvDivisao_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "PdvPedido"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "PdvParte" ADD CONSTRAINT "PdvParte_divisaoId_fkey" FOREIGN KEY ("divisaoId") REFERENCES "PdvDivisao"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "PdvParte" ADD CONSTRAINT "PdvParte_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "PdvPedido"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "PdvParteItem" ADD CONSTRAINT "PdvParteItem_parteId_fkey" FOREIGN KEY ("parteId") REFERENCES "PdvParte"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "PdvParteItem" ADD CONSTRAINT "PdvParteItem_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "PdvItemPedido"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Valores nunca negativos; a fração do item na parte tem quantidade e valor coerentes.
ALTER TABLE "PdvDivisao" ADD CONSTRAINT "PdvDivisao_pessoas_faixa" CHECK ("pessoas" BETWEEN 1 AND 20);
ALTER TABLE "PdvParte"
  ADD CONSTRAINT "PdvParte_valores" CHECK ("total" >= 0 AND "taxaServico" >= 0 AND "trocoValor" >= 0 AND "ordem" >= 1);
ALTER TABLE "PdvParteItem"
  ADD CONSTRAINT "PdvParteItem_valores" CHECK ("valorBruto" >= 0 AND "desconto" >= 0 AND "acrescimo" >= 0 AND "taxaServico" >= 0
    AND "desconto" <= "valorBruto" AND "quantidadeFiscal" > 0 AND "valorUnitarioFiscal" >= 0);

-- Uma divisão ativa por conta.
CREATE UNIQUE INDEX "PdvDivisao_uma_ativa_por_pedido" ON "PdvDivisao" ("pedidoId") WHERE "estado" = 'ATIVA';

-- Uma nota viva por conta sem divisão, e uma por parte na conta dividida (substitui o índice da Fase 2 c).
DROP INDEX IF EXISTS "NotaFiscal_uma_viva_por_pedido";
CREATE UNIQUE INDEX "NotaFiscal_uma_viva_por_pedido" ON "NotaFiscal" ("pedidoId")
  WHERE "parteId" IS NULL AND "estado" IN ('ENVIADA', 'AUTORIZADA', 'CONTINGENCIA_PENDENTE');
CREATE UNIQUE INDEX "NotaFiscal_uma_viva_por_parte" ON "NotaFiscal" ("parteId")
  WHERE "parteId" IS NOT NULL AND "estado" IN ('ENVIADA', 'AUTORIZADA', 'CONTINGENCIA_PENDENTE');

-- A nota não troca de parte (completa a trava de campos fixos da Fase 2 c).
CREATE FUNCTION "nota_fiscal_parte_fixa"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."parteId" IS DISTINCT FROM OLD."parteId" THEN
    RAISE EXCEPTION 'NFC-e: a parte de uma nota não muda.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "NotaFiscal_parte_fixa" BEFORE UPDATE ON "NotaFiscal" FOR EACH ROW EXECUTE FUNCTION "nota_fiscal_parte_fixa"();

-- Parte: só mudam status, troco, CPF/CNPJ e a data de conclusão; nada se apaga. Fração do item: imutável.
CREATE FUNCTION "pdv_parte_campos_fixos"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."divisaoId" IS DISTINCT FROM OLD."divisaoId" OR NEW."pedidoId" IS DISTINCT FROM OLD."pedidoId"
     OR NEW."ordem" IS DISTINCT FROM OLD."ordem" OR NEW."total" IS DISTINCT FROM OLD."total"
     OR NEW."taxaServico" IS DISTINCT FROM OLD."taxaServico" THEN
    RAISE EXCEPTION 'PDV: o valor e a ordem de uma parte da conta não se reescrevem.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "PdvParte_campos_fixos" BEFORE UPDATE ON "PdvParte" FOR EACH ROW EXECUTE FUNCTION "pdv_parte_campos_fixos"();
CREATE TRIGGER "PdvParte_sem_delete" BEFORE DELETE ON "PdvParte" FOR EACH ROW EXECUTE FUNCTION "pdv_bloquear_alteracao"();
CREATE TRIGGER "PdvParte_sem_truncate" BEFORE TRUNCATE ON "PdvParte" FOR EACH STATEMENT EXECUTE FUNCTION "pdv_bloquear_alteracao"();
CREATE TRIGGER "PdvParteItem_imutavel" BEFORE UPDATE OR DELETE ON "PdvParteItem" FOR EACH ROW EXECUTE FUNCTION "pdv_bloquear_alteracao"();
CREATE TRIGGER "PdvParteItem_sem_truncate" BEFORE TRUNCATE ON "PdvParteItem" FOR EACH STATEMENT EXECUTE FUNCTION "pdv_bloquear_alteracao"();
CREATE TRIGGER "PdvDivisao_sem_delete" BEFORE DELETE ON "PdvDivisao" FOR EACH ROW EXECUTE FUNCTION "pdv_bloquear_alteracao"();
CREATE TRIGGER "PdvDivisao_sem_truncate" BEFORE TRUNCATE ON "PdvDivisao" FOR EACH STATEMENT EXECUTE FUNCTION "pdv_bloquear_alteracao"();
