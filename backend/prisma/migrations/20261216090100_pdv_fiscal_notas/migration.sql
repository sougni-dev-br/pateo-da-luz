-- Fase 2 (c): notas fiscais, numeração e lacunas. Só adiciona; nada fora do PDV muda.
-- CreateEnum
CREATE TYPE "NotaEstado" AS ENUM ('ENVIADA', 'AUTORIZADA', 'REJEITADA', 'DENEGADA', 'DESCARTADA', 'CONTINGENCIA_PENDENTE', 'CANCELADA');

-- CreateEnum
CREATE TYPE "NotaTipoEmissao" AS ENUM ('NORMAL', 'CONTINGENCIA_OFFLINE');

-- CreateEnum
CREATE TYPE "NotaEventoTipo" AS ENUM ('ENVIO', 'RETORNO', 'CONSULTA', 'ERRO_COMUNICACAO', 'CANCELAMENTO', 'ENTRADA_CONTINGENCIA', 'TRANSMISSAO_CONTINGENCIA');

-- CreateEnum
CREATE TYPE "LacunaMotivo" AS ENUM ('DENEGADA', 'RESERVADO_NAO_USADO', 'FALHA_ANTES_DO_ENVIO', 'ABANDONADA_COM_MOTIVO');





-- AlterTable
ALTER TABLE "PdvConfiguracao" ADD COLUMN     "emitirNfce" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "FiscalNumeracao" (
    "id" TEXT NOT NULL,
    "modelo" INTEGER NOT NULL DEFAULT 65,
    "serie" INTEGER NOT NULL,
    "ambiente" "FiscalAmbiente" NOT NULL,
    "proximoNumero" INTEGER NOT NULL DEFAULT 1,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FiscalNumeracao_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotaFiscal" (
    "id" TEXT NOT NULL,
    "pedidoId" TEXT NOT NULL,
    "modelo" INTEGER NOT NULL DEFAULT 65,
    "serie" INTEGER NOT NULL,
    "numero" INTEGER NOT NULL,
    "ambiente" "FiscalAmbiente" NOT NULL,
    "tipoEmissao" "NotaTipoEmissao" NOT NULL DEFAULT 'NORMAL',
    "chave" TEXT NOT NULL,
    "codigoNumerico" TEXT NOT NULL,
    "estado" "NotaEstado" NOT NULL,
    "substituiNotaId" TEXT,
    "valor" DECIMAL(14,2) NOT NULL,
    "xmlAssinadoGz" BYTEA NOT NULL,
    "xmlAutorizadoGz" BYTEA,
    "urlQrCode" TEXT NOT NULL,
    "protocolo" TEXT,
    "cStat" INTEGER,
    "xMotivo" TEXT,
    "dhEmi" TIMESTAMP(3) NOT NULL,
    "dhCont" TIMESTAMP(3),
    "xJust" TEXT,
    "autorizadaEm" TIMESTAMP(3),
    "prazoTransmissaoAte" TIMESTAMP(3),
    "prazoCancelamentoAte" TIMESTAMP(3),
    "tentativas" INTEGER NOT NULL DEFAULT 0,
    "emitidaPorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NotaFiscal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotaFiscalEvento" (
    "id" TEXT NOT NULL,
    "notaId" TEXT NOT NULL,
    "tipo" "NotaEventoTipo" NOT NULL,
    "cStat" INTEGER,
    "xMotivo" TEXT,
    "protocolo" TEXT,
    "xmlGz" BYTEA,
    "autorId" TEXT,
    "em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NotaFiscalEvento_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FiscalLacuna" (
    "id" TEXT NOT NULL,
    "modelo" INTEGER NOT NULL DEFAULT 65,
    "serie" INTEGER NOT NULL,
    "ambiente" "FiscalAmbiente" NOT NULL,
    "numero" INTEGER NOT NULL,
    "motivo" "LacunaMotivo" NOT NULL,
    "observacao" TEXT,
    "registradaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "registradaPorId" TEXT NOT NULL,

    CONSTRAINT "FiscalLacuna_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FiscalNumeracao_modelo_serie_ambiente_key" ON "FiscalNumeracao"("modelo", "serie", "ambiente");

-- CreateIndex
CREATE UNIQUE INDEX "NotaFiscal_chave_key" ON "NotaFiscal"("chave");

-- CreateIndex
CREATE INDEX "NotaFiscal_pedidoId_idx" ON "NotaFiscal"("pedidoId");

-- CreateIndex
CREATE INDEX "NotaFiscal_estado_idx" ON "NotaFiscal"("estado");

-- CreateIndex
CREATE INDEX "NotaFiscal_serie_numero_ambiente_idx" ON "NotaFiscal"("serie", "numero", "ambiente");

-- CreateIndex
CREATE INDEX "NotaFiscalEvento_notaId_idx" ON "NotaFiscalEvento"("notaId");

-- CreateIndex
CREATE UNIQUE INDEX "FiscalLacuna_modelo_serie_ambiente_numero_key" ON "FiscalLacuna"("modelo", "serie", "ambiente", "numero");

-- AddForeignKey
ALTER TABLE "NotaFiscal" ADD CONSTRAINT "NotaFiscal_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "PdvPedido"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "NotaFiscalEvento" ADD CONSTRAINT "NotaFiscalEvento_notaId_fkey" FOREIGN KEY ("notaId") REFERENCES "NotaFiscal"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Notas que se substituem (reenvio com chave nova, contingência) apontam para a anterior.
ALTER TABLE "NotaFiscal" ADD CONSTRAINT "NotaFiscal_substituiNotaId_fkey" FOREIGN KEY ("substituiNotaId") REFERENCES "NotaFiscal"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Formatos.
ALTER TABLE "NotaFiscal"
  ADD CONSTRAINT "NotaFiscal_chave_formato" CHECK ("chave" ~ '^\d{44}$'),
  ADD CONSTRAINT "NotaFiscal_codigoNumerico_formato" CHECK ("codigoNumerico" ~ '^\d{8}$'),
  ADD CONSTRAINT "NotaFiscal_numero_faixa" CHECK ("numero" BETWEEN 1 AND 999999999),
  ADD CONSTRAINT "NotaFiscal_serie_faixa" CHECK ("serie" BETWEEN 0 AND 999),
  ADD CONSTRAINT "NotaFiscal_valor_positivo" CHECK ("valor" >= 0);
ALTER TABLE "FiscalNumeracao"
  ADD CONSTRAINT "FiscalNumeracao_proximo_faixa" CHECK ("proximoNumero" BETWEEN 1 AND 1000000000),
  ADD CONSTRAINT "FiscalNumeracao_serie_faixa" CHECK ("serie" BETWEEN 0 AND 999);

-- No máximo uma nota viva por conta, e um número usado por uma só nota viva.
CREATE UNIQUE INDEX "NotaFiscal_uma_viva_por_pedido" ON "NotaFiscal" ("pedidoId")
  WHERE "estado" IN ('ENVIADA', 'AUTORIZADA', 'CONTINGENCIA_PENDENTE');
CREATE UNIQUE INDEX "NotaFiscal_numero_vivo" ON "NotaFiscal" ("modelo", "serie", "ambiente", "numero")
  WHERE "estado" IN ('ENVIADA', 'AUTORIZADA', 'CONTINGENCIA_PENDENTE', 'CANCELADA');

-- A nota não se apaga, e o que identifica a nota e o XML assinado não se reescrevem.
CREATE FUNCTION "nota_fiscal_campos_fixos"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."chave" IS DISTINCT FROM OLD."chave" OR NEW."pedidoId" IS DISTINCT FROM OLD."pedidoId"
     OR NEW."serie" IS DISTINCT FROM OLD."serie" OR NEW."numero" IS DISTINCT FROM OLD."numero"
     OR NEW."ambiente" IS DISTINCT FROM OLD."ambiente" OR NEW."xmlAssinadoGz" IS DISTINCT FROM OLD."xmlAssinadoGz"
     OR NEW."valor" IS DISTINCT FROM OLD."valor" OR NEW."tipoEmissao" IS DISTINCT FROM OLD."tipoEmissao" THEN
    RAISE EXCEPTION 'NFC-e: a chave, o número e o XML assinado de uma nota não se reescrevem.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "NotaFiscal_campos_fixos" BEFORE UPDATE ON "NotaFiscal" FOR EACH ROW EXECUTE FUNCTION "nota_fiscal_campos_fixos"();
CREATE TRIGGER "NotaFiscal_sem_delete" BEFORE DELETE ON "NotaFiscal" FOR EACH ROW EXECUTE FUNCTION "pdv_bloquear_alteracao"();
CREATE TRIGGER "NotaFiscal_sem_truncate" BEFORE TRUNCATE ON "NotaFiscal" FOR EACH STATEMENT EXECUTE FUNCTION "pdv_bloquear_alteracao"();
CREATE TRIGGER "NotaFiscalEvento_imutavel" BEFORE UPDATE OR DELETE ON "NotaFiscalEvento" FOR EACH ROW EXECUTE FUNCTION "pdv_bloquear_alteracao"();
CREATE TRIGGER "NotaFiscalEvento_sem_truncate" BEFORE TRUNCATE ON "NotaFiscalEvento" FOR EACH STATEMENT EXECUTE FUNCTION "pdv_bloquear_alteracao"();
CREATE TRIGGER "FiscalLacuna_imutavel" BEFORE UPDATE OR DELETE ON "FiscalLacuna" FOR EACH ROW EXECUTE FUNCTION "pdv_bloquear_alteracao"();
CREATE TRIGGER "FiscalLacuna_sem_truncate" BEFORE TRUNCATE ON "FiscalLacuna" FOR EACH STATEMENT EXECUTE FUNCTION "pdv_bloquear_alteracao"();
CREATE TRIGGER "FiscalNumeracao_sem_delete" BEFORE DELETE ON "FiscalNumeracao" FOR EACH ROW EXECUTE FUNCTION "pdv_bloquear_alteracao"();
CREATE TRIGGER "FiscalNumeracao_sem_truncate" BEFORE TRUNCATE ON "FiscalNumeracao" FOR EACH STATEMENT EXECUTE FUNCTION "pdv_bloquear_alteracao"();
