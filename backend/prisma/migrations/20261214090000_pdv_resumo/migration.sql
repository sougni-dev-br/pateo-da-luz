-- PDV Fase 1B (d): resumo do turno e do dia (destinatários e situação de cada envio) e limite de alerta da diferença.
-- Só tabelas do PDV. O texto do resumo não é guardado: é montado de novo a partir do banco a cada envio.

ALTER TYPE "PdvEventoTipo" ADD VALUE 'RESUMO_ENVIADO';

CREATE TYPE "PdvCanalResumo" AS ENUM ('AVISO', 'WHATSAPP', 'EMAIL');
CREATE TYPE "PdvResumoTipo" AS ENUM ('TURNO', 'DIA');
CREATE TYPE "PdvEnvioStatus" AS ENUM ('ENVIADO', 'SIMULADO', 'FALHOU', 'PULADO');

-- Diferença de caixa acima deste valor (para mais ou para menos) vira alerta no resumo (D10).
ALTER TABLE "PdvConfiguracao" ADD COLUMN "limiteAlertaDiferenca" DECIMAL(14,2) NOT NULL DEFAULT 5;
ALTER TABLE "PdvConfiguracao" ADD CONSTRAINT "PdvConfiguracao_limiteAlerta_check" CHECK ("limiteAlertaDiferenca" >= 0);

-- Quem recebe o resumo (D9). AVISO: destino é o id do usuário do ERP; WHATSAPP: telefone só com dígitos.
CREATE TABLE "PdvDestinatarioResumo" (
  "id"          TEXT             NOT NULL,
  "nome"        TEXT             NOT NULL,
  "canal"       "PdvCanalResumo" NOT NULL,
  "destino"     TEXT             NOT NULL,
  "recebeTurno" BOOLEAN          NOT NULL DEFAULT true,
  "recebeDia"   BOOLEAN          NOT NULL DEFAULT true,
  "ativo"       BOOLEAN          NOT NULL DEFAULT true,
  "createdAt"   TIMESTAMP(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"   TIMESTAMP(3)     NOT NULL,
  CONSTRAINT "PdvDestinatarioResumo_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PdvDestinatarioResumo_destino_check" CHECK (length(trim("destino")) > 0)
);
CREATE UNIQUE INDEX "PdvDestinatarioResumo_canal_destino_key" ON "PdvDestinatarioResumo"("canal", "destino");

-- Situação de cada envio. chave = resumo (turno ou dia) + destinatário: o envio que deu certo não se repete.
CREATE TABLE "PdvEnvioResumo" (
  "id"              TEXT             NOT NULL,
  "chave"           TEXT             NOT NULL,
  "tipo"            "PdvResumoTipo"  NOT NULL,
  "turnoId"         TEXT,
  "dataOperacional" DATE             NOT NULL,
  "destinatarioId"  TEXT,
  "canal"           "PdvCanalResumo",
  "status"          "PdvEnvioStatus" NOT NULL,
  "tentativas"      INTEGER          NOT NULL DEFAULT 0,
  "erro"            TEXT,
  "enviadoEm"       TIMESTAMP(3),
  "createdAt"       TIMESTAMP(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"       TIMESTAMP(3)     NOT NULL,
  CONSTRAINT "PdvEnvioResumo_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PdvEnvioResumo_turnoId_fkey" FOREIGN KEY ("turnoId") REFERENCES "TurnoCaixa"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "PdvEnvioResumo_destinatarioId_fkey" FOREIGN KEY ("destinatarioId") REFERENCES "PdvDestinatarioResumo"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "PdvEnvioResumo_turno_check" CHECK (("tipo" = 'TURNO') = ("turnoId" IS NOT NULL)),
  -- Sem destinatário só o registro de "pulado" (ninguém cadastrado).
  CONSTRAINT "PdvEnvioResumo_destinatario_check" CHECK ("destinatarioId" IS NOT NULL OR "status" = 'PULADO')
);
CREATE UNIQUE INDEX "PdvEnvioResumo_chave_key" ON "PdvEnvioResumo"("chave");
CREATE INDEX "PdvEnvioResumo_turnoId_idx" ON "PdvEnvioResumo"("turnoId");
CREATE INDEX "PdvEnvioResumo_dataOperacional_idx" ON "PdvEnvioResumo"("dataOperacional");

-- Consulta de rastreabilidade por dia, sem turno escolhido.
CREATE INDEX "PdvEvento_em_idx" ON "PdvEvento"("em");
