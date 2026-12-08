-- Fase 2 (a): cadastros fiscais da NFC-e. Nada aqui emite nota.
-- Segredos (certificado, senha, CSC) ficam cifrados com FISCAL_CHAVE_MESTRA; o banco nunca vê o valor puro.

-- CreateEnum
CREATE TYPE "FiscalAmbiente" AS ENUM ('HOMOLOGACAO', 'PRODUCAO');

-- CreateEnum
CREATE TYPE "FiscalCrt" AS ENUM ('SIMPLES', 'SIMPLES_EXCESSO', 'NORMAL', 'MEI');

-- CreateEnum
CREATE TYPE "TaxaServicoNaNota" AS ENUM ('FORA_DA_NOTA', 'OUTRAS_DESPESAS');

-- AlterTable
ALTER TABLE "PdvPagamento" ADD COLUMN     "bandeiraCodigo" TEXT,
ADD COLUMN     "descricaoOutro" TEXT;

-- CreateTable
CREATE TABLE "FiscalEmitente" (
    "id" TEXT NOT NULL DEFAULT 'unico',
    "companyId" TEXT NOT NULL,
    "cnpj" TEXT NOT NULL,
    "inscricaoEstadual" TEXT NOT NULL,
    "razaoSocial" TEXT NOT NULL,
    "nomeFantasia" TEXT,
    "logradouro" TEXT NOT NULL,
    "numero" TEXT NOT NULL,
    "complemento" TEXT,
    "bairro" TEXT NOT NULL,
    "codigoMunicipio" TEXT NOT NULL,
    "municipio" TEXT NOT NULL,
    "uf" TEXT NOT NULL DEFAULT 'SP',
    "cep" TEXT NOT NULL,
    "telefone" TEXT,
    "crt" "FiscalCrt" NOT NULL,
    "ambiente" "FiscalAmbiente" NOT NULL DEFAULT 'HOMOLOGACAO',
    "serieNfce" INTEGER NOT NULL DEFAULT 1,
    "taxaServicoNaNota" "TaxaServicoNaNota" NOT NULL DEFAULT 'FORA_DA_NOTA',
    "idCscHomologacao" TEXT,
    "cscHomologacaoCifrado" TEXT,
    "idCscProducao" TEXT,
    "cscProducaoCifrado" TEXT,
    "atualizadoPorId" TEXT NOT NULL,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FiscalEmitente_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FiscalCertificado" (
    "id" TEXT NOT NULL,
    "pfxCifrado" TEXT NOT NULL,
    "senhaCifrada" TEXT NOT NULL,
    "titular" TEXT NOT NULL,
    "cnpj" TEXT NOT NULL,
    "validoDe" TIMESTAMP(3) NOT NULL,
    "validoAte" TIMESTAMP(3) NOT NULL,
    "impressaoDigital" TEXT NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "enviadoPorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FiscalCertificado_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FiscalProduto" (
    "id" TEXT NOT NULL,
    "pdvProdutoId" TEXT NOT NULL,
    "ncm" TEXT,
    "cest" TEXT,
    "cfop" TEXT,
    "origem" INTEGER,
    "cstIcms" TEXT,
    "csosn" TEXT,
    "cClassTrib" TEXT,
    "cstIbsCbs" TEXT,
    "conferidoPorId" TEXT NOT NULL,
    "conferidoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FiscalProduto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FiscalTributoAproximado" (
    "id" TEXT NOT NULL,
    "ncm" TEXT NOT NULL,
    "ex" TEXT NOT NULL DEFAULT '',
    "aliquotaFederalNacional" DECIMAL(7,2) NOT NULL,
    "aliquotaFederalImportado" DECIMAL(7,2) NOT NULL,
    "aliquotaEstadual" DECIMAL(7,2) NOT NULL,
    "aliquotaMunicipal" DECIMAL(7,2) NOT NULL,
    "vigenciaInicio" DATE NOT NULL,
    "vigenciaFim" DATE NOT NULL,
    "versao" TEXT NOT NULL,
    "fonte" TEXT NOT NULL,
    "importadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FiscalTributoAproximado_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PdvCredenciadora" (
    "id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "cnpj" TEXT NOT NULL,
    "padrao" BOOLEAN NOT NULL DEFAULT false,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PdvCredenciadora_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FiscalCertificado_impressaoDigital_key" ON "FiscalCertificado"("impressaoDigital");

-- CreateIndex
CREATE UNIQUE INDEX "FiscalProduto_pdvProdutoId_key" ON "FiscalProduto"("pdvProdutoId");

-- CreateIndex
CREATE INDEX "FiscalTributoAproximado_versao_idx" ON "FiscalTributoAproximado"("versao");

-- CreateIndex
CREATE UNIQUE INDEX "FiscalTributoAproximado_ncm_ex_versao_key" ON "FiscalTributoAproximado"("ncm", "ex", "versao");

-- CreateIndex
CREATE UNIQUE INDEX "PdvCredenciadora_cnpj_key" ON "PdvCredenciadora"("cnpj");

-- AddForeignKey
ALTER TABLE "FiscalProduto" ADD CONSTRAINT "FiscalProduto_pdvProdutoId_fkey" FOREIGN KEY ("pdvProdutoId") REFERENCES "PdvProduto"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Regras de formato -----------------------------------------------------------------------------

ALTER TABLE "PdvPagamento"
  ADD CONSTRAINT "PdvPagamento_bandeiraCodigo_formato" CHECK ("bandeiraCodigo" IS NULL OR "bandeiraCodigo" ~ '^\d{2}$');

ALTER TABLE "FiscalEmitente"
  ADD CONSTRAINT "FiscalEmitente_linha_unica" CHECK ("id" = 'unico'),
  ADD CONSTRAINT "FiscalEmitente_cnpj_formato" CHECK ("cnpj" ~ '^\d{14}$'),
  ADD CONSTRAINT "FiscalEmitente_ie_formato" CHECK ("inscricaoEstadual" ~ '^\d{2,14}$'),
  ADD CONSTRAINT "FiscalEmitente_municipio_formato" CHECK ("codigoMunicipio" ~ '^\d{7}$'),
  ADD CONSTRAINT "FiscalEmitente_uf_formato" CHECK ("uf" ~ '^[A-Z]{2}$'),
  ADD CONSTRAINT "FiscalEmitente_cep_formato" CHECK ("cep" ~ '^\d{8}$'),
  ADD CONSTRAINT "FiscalEmitente_serie_faixa" CHECK ("serieNfce" BETWEEN 0 AND 889);

ALTER TABLE "FiscalCertificado"
  ADD CONSTRAINT "FiscalCertificado_cnpj_formato" CHECK ("cnpj" ~ '^\d{14}$'),
  ADD CONSTRAINT "FiscalCertificado_validade" CHECK ("validoAte" > "validoDe");

-- Só um certificado ativo por vez.
CREATE UNIQUE INDEX "FiscalCertificado_um_ativo" ON "FiscalCertificado" ("ativo") WHERE "ativo" = true;

ALTER TABLE "FiscalProduto"
  ADD CONSTRAINT "FiscalProduto_ncm_formato" CHECK ("ncm" IS NULL OR "ncm" ~ '^\d{8}$'),
  ADD CONSTRAINT "FiscalProduto_cest_formato" CHECK ("cest" IS NULL OR "cest" ~ '^\d{7}$'),
  ADD CONSTRAINT "FiscalProduto_cfop_formato" CHECK ("cfop" IS NULL OR "cfop" ~ '^5\d{3}$'),
  ADD CONSTRAINT "FiscalProduto_origem_faixa" CHECK ("origem" IS NULL OR "origem" BETWEEN 0 AND 8),
  ADD CONSTRAINT "FiscalProduto_cst_formato" CHECK ("cstIcms" IS NULL OR "cstIcms" ~ '^\d{2}$'),
  ADD CONSTRAINT "FiscalProduto_csosn_formato" CHECK ("csosn" IS NULL OR "csosn" ~ '^\d{3}$'),
  ADD CONSTRAINT "FiscalProduto_cclasstrib_formato" CHECK ("cClassTrib" IS NULL OR "cClassTrib" ~ '^\d{6}$'),
  ADD CONSTRAINT "FiscalProduto_cst_ibscbs_formato" CHECK ("cstIbsCbs" IS NULL OR "cstIbsCbs" ~ '^\d{3}$'),
  ADD CONSTRAINT "FiscalProduto_cst_ou_csosn" CHECK ("cstIcms" IS NULL OR "csosn" IS NULL);

ALTER TABLE "FiscalTributoAproximado"
  ADD CONSTRAINT "FiscalTributoAproximado_ncm_formato" CHECK ("ncm" ~ '^\d{8}$'),
  ADD CONSTRAINT "FiscalTributoAproximado_aliquotas" CHECK (
    "aliquotaFederalNacional" >= 0 AND "aliquotaFederalImportado" >= 0
    AND "aliquotaEstadual" >= 0 AND "aliquotaMunicipal" >= 0),
  ADD CONSTRAINT "FiscalTributoAproximado_vigencia" CHECK ("vigenciaFim" >= "vigenciaInicio");

ALTER TABLE "PdvCredenciadora"
  ADD CONSTRAINT "PdvCredenciadora_cnpj_formato" CHECK ("cnpj" ~ '^\d{14}$');

-- Só uma credenciadora padrão.
CREATE UNIQUE INDEX "PdvCredenciadora_uma_padrao" ON "PdvCredenciadora" ("padrao") WHERE "padrao" = true;

-- Emitente e certificados não se apagam: trocar é desativar e enviar outro.
CREATE TRIGGER "FiscalEmitente_sem_delete" BEFORE DELETE ON "FiscalEmitente" FOR EACH ROW EXECUTE FUNCTION pdv_bloquear_alteracao();
CREATE TRIGGER "FiscalEmitente_sem_truncate" BEFORE TRUNCATE ON "FiscalEmitente" FOR EACH STATEMENT EXECUTE FUNCTION pdv_bloquear_alteracao();
CREATE TRIGGER "FiscalCertificado_sem_delete" BEFORE DELETE ON "FiscalCertificado" FOR EACH ROW EXECUTE FUNCTION pdv_bloquear_alteracao();
CREATE TRIGGER "FiscalCertificado_sem_truncate" BEFORE TRUNCATE ON "FiscalCertificado" FOR EACH STATEMENT EXECUTE FUNCTION pdv_bloquear_alteracao();

-- Permissões ------------------------------------------------------------------------------------
-- pdv-fiscal: ver = notas e DANFE; editar = cadastro fiscal do produto;
-- aprovar = cancelar/reenviar/baixar XML (fases seguintes); admin = emitente, certificado, CSC, tributos.
INSERT INTO "RoleMenuPermission"
  ("id", "role", "menuId", "accessLevel", "canView", "canCreate", "canEdit", "canDelete", "canApprove", "canAdmin", "updatedAt")
VALUES
  (gen_random_uuid()::text, 'ADMIN',           'pdv-fiscal', 'FULL', true, true,  true,  true,  true,  true,  CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'GESTAO_COMPLETA', 'pdv-fiscal', 'FULL', true, true,  true,  true,  true,  true,  CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'VISUALIZACAO',    'pdv-fiscal', 'VIEW', true, false, false, false, false, false, CURRENT_TIMESTAMP)
ON CONFLICT ("role", "menuId") DO NOTHING;
