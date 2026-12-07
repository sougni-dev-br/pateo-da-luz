-- PDV Fase 1B (b): senha do PDV por pessoa, aparelho pareado com login próprio e modos pessoal/compartilhado.
-- Só toca tabelas do PDV. O token do aparelho e o código de pareamento nunca são gravados: só o hash.

-- ── Senha do PDV: o PIN de supervisor vira a senha de cada pessoa, sem perder os hashes ──
ALTER TABLE "PdvSupervisorPin" RENAME TO "PdvSenha";
ALTER TABLE "PdvSenha" RENAME CONSTRAINT "PdvSupervisorPin_pkey" TO "PdvSenha_pkey";
ALTER TABLE "PdvSenha" RENAME COLUMN "pinHash" TO "senhaHash";
ALTER TABLE "PdvSenha" ADD COLUMN "ativo" BOOLEAN NOT NULL DEFAULT true;

-- ── Modo do terminal ─────────────────────────────────────────────────────────
CREATE TYPE "PdvModoTerminal" AS ENUM ('PESSOAL', 'COMPARTILHADO');
ALTER TABLE "PdvTerminal" ADD COLUMN "modo" "PdvModoTerminal" NOT NULL DEFAULT 'PESSOAL';
ALTER TABLE "PdvTerminal" ADD COLUMN "janelaSegundos" INTEGER NOT NULL DEFAULT 90;
ALTER TABLE "PdvTerminal" ADD CONSTRAINT "PdvTerminal_janela_check" CHECK ("janelaSegundos" BETWEEN 30 AND 900);

-- ── Aparelho pareado ─────────────────────────────────────────────────────────
CREATE TABLE "PdvAparelho" (
  "id" TEXT NOT NULL,
  "terminalId" TEXT NOT NULL,
  "nome" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "pareadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "pareadoPorId" TEXT NOT NULL,
  "ultimoUsoEm" TIMESTAMP(3),
  "ultimoIp" TEXT,
  "ultimoNavegador" TEXT,
  "revogadoEm" TIMESTAMP(3),
  "revogadoPorId" TEXT,
  "motivoRevogacao" TEXT,
  CONSTRAINT "PdvAparelho_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PdvAparelho_revogacao_check" CHECK ("revogadoEm" IS NULL OR ("revogadoPorId" IS NOT NULL AND "motivoRevogacao" IS NOT NULL))
);
CREATE UNIQUE INDEX "PdvAparelho_tokenHash_key" ON "PdvAparelho"("tokenHash");
CREATE INDEX "PdvAparelho_terminalId_idx" ON "PdvAparelho"("terminalId");
ALTER TABLE "PdvAparelho" ADD CONSTRAINT "PdvAparelho_terminalId_fkey" FOREIGN KEY ("terminalId") REFERENCES "PdvTerminal"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ── Código de pareamento (uso único, 10 minutos) ─────────────────────────────
CREATE TABLE "PdvPareamento" (
  "id" TEXT NOT NULL,
  "terminalId" TEXT NOT NULL,
  "codigoHash" TEXT NOT NULL,
  "criadoPorId" TEXT NOT NULL,
  "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiraEm" TIMESTAMP(3) NOT NULL,
  "usadoEm" TIMESTAMP(3),
  "canceladoEm" TIMESTAMP(3),
  "aparelhoId" TEXT,
  CONSTRAINT "PdvPareamento_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PdvPareamento_codigoHash_key" ON "PdvPareamento"("codigoHash");
-- Um código pendente por terminal: gerar outro cancela o anterior.
CREATE UNIQUE INDEX "PdvPareamento_terminal_pendente_key" ON "PdvPareamento"("terminalId") WHERE "usadoEm" IS NULL AND "canceladoEm" IS NULL;
ALTER TABLE "PdvPareamento" ADD CONSTRAINT "PdvPareamento_terminalId_fkey" FOREIGN KEY ("terminalId") REFERENCES "PdvTerminal"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "PdvPareamento" ADD CONSTRAINT "PdvPareamento_aparelhoId_fkey" FOREIGN KEY ("aparelhoId") REFERENCES "PdvAparelho"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ── Sessão do aparelho: é do aparelho, não da pessoa ─────────────────────────
ALTER TABLE "PdvSessao" ADD COLUMN "aparelhoId" TEXT;
ALTER TABLE "PdvSessao" ALTER COLUMN "operadorId" DROP NOT NULL;
ALTER TABLE "PdvSessao" ADD CONSTRAINT "PdvSessao_dono_check" CHECK ("operadorId" IS NOT NULL OR "aparelhoId" IS NOT NULL);
ALTER TABLE "PdvSessao" ADD CONSTRAINT "PdvSessao_aparelhoId_fkey" FOREIGN KEY ("aparelhoId") REFERENCES "PdvAparelho"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
CREATE INDEX "PdvSessao_aparelhoId_idx" ON "PdvSessao"("aparelhoId");

-- ── Quem está lançando agora em cada sessão do aparelho ──────────────────────
CREATE TABLE "PdvIdentificacao" (
  "id" TEXT NOT NULL,
  "sessaoId" TEXT NOT NULL,
  "aparelhoId" TEXT NOT NULL,
  "operadorId" TEXT NOT NULL,
  "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiraEm" TIMESTAMP(3),
  "revogadaEm" TIMESTAMP(3),
  "motivoFim" TEXT,
  CONSTRAINT "PdvIdentificacao_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PdvIdentificacao_sessao_ativa_key" ON "PdvIdentificacao"("sessaoId") WHERE "revogadaEm" IS NULL;
CREATE INDEX "PdvIdentificacao_operadorId_idx" ON "PdvIdentificacao"("operadorId");
ALTER TABLE "PdvIdentificacao" ADD CONSTRAINT "PdvIdentificacao_sessaoId_fkey" FOREIGN KEY ("sessaoId") REFERENCES "PdvSessao"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "PdvIdentificacao" ADD CONSTRAINT "PdvIdentificacao_aparelhoId_fkey" FOREIGN KEY ("aparelhoId") REFERENCES "PdvAparelho"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ── Trilha: aparelho em cada evento; eventos de acesso sem pessoa ─────────────
ALTER TABLE "PdvEvento" ADD COLUMN "aparelhoId" TEXT;
ALTER TABLE "PdvEvento" ADD CONSTRAINT "PdvEvento_aparelhoId_fkey" FOREIGN KEY ("aparelhoId") REFERENCES "PdvAparelho"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
CREATE INDEX "PdvEvento_aparelhoId_em_idx" ON "PdvEvento"("aparelhoId", "em");
ALTER TABLE "PdvEvento" ALTER COLUMN "operadorId" DROP NOT NULL;

ALTER TYPE "PdvEventoTipo" ADD VALUE 'PAREAMENTO_GERADO';
ALTER TYPE "PdvEventoTipo" ADD VALUE 'PAREAMENTO_FALHOU';
ALTER TYPE "PdvEventoTipo" ADD VALUE 'APARELHO_PAREADO';
ALTER TYPE "PdvEventoTipo" ADD VALUE 'APARELHO_REVOGADO';
ALTER TYPE "PdvEventoTipo" ADD VALUE 'IDENTIFICACAO';
ALTER TYPE "PdvEventoTipo" ADD VALUE 'IDENTIFICACAO_ENCERRADA';
ALTER TYPE "PdvEventoTipo" ADD VALUE 'SENHA_DEFINIDA';
ALTER TYPE "PdvEventoTipo" ADD VALUE 'SENHA_FALHOU';
ALTER TYPE "PdvEventoTipo" ADD VALUE 'SENHA_BLOQUEADA';
ALTER TYPE "PdvEventoTipo" ADD VALUE 'SENHA_LIBERADA';
ALTER TYPE "PdvEventoTipo" ADD VALUE 'SENHA_ZERADA';

-- Só o pareamento com código errado e a sessão aberta pelo próprio aparelho não têm pessoa (CHECK em texto: o
-- valor novo do enum não pode ser usado nesta mesma transação).
ALTER TABLE "PdvEvento" ADD CONSTRAINT "PdvEvento_operador_check"
  CHECK ("operadorId" IS NOT NULL OR "tipo"::text = 'PAREAMENTO_FALHOU'
         OR ("tipo"::text IN ('SESSAO_ABERTA', 'SESSAO_ENCERRADA') AND "aparelhoId" IS NOT NULL));

-- O aparelho, o código e a identificação não se apagam: revogar e encerrar deixam rastro.
CREATE TRIGGER "PdvAparelho_sem_delete" BEFORE DELETE ON "PdvAparelho" FOR EACH ROW EXECUTE FUNCTION pdv_bloquear_alteracao();
CREATE TRIGGER "PdvAparelho_sem_truncate" BEFORE TRUNCATE ON "PdvAparelho" FOR EACH STATEMENT EXECUTE FUNCTION pdv_bloquear_alteracao();
CREATE TRIGGER "PdvIdentificacao_sem_delete" BEFORE DELETE ON "PdvIdentificacao" FOR EACH ROW EXECUTE FUNCTION pdv_bloquear_alteracao();
CREATE TRIGGER "PdvIdentificacao_sem_truncate" BEFORE TRUNCATE ON "PdvIdentificacao" FOR EACH STATEMENT EXECUTE FUNCTION pdv_bloquear_alteracao();
