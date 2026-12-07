-- PDV Fase 1B (c): caixas fixos ou por pessoa, entrega às cegas, conferência por outra pessoa e turno em conferência.
-- Só tabelas do PDV. Nada aqui toca o faturamento do dia, o Caixa Operacional Diário, o estoque ou a DRE.

-- ── Enums ───────────────────────────────────────────────────────────────────
-- EM_CONFERENCIA: vendas encerradas, caixas sendo conferidos. O valor novo não é usado nesta migration.
ALTER TYPE "TurnoCaixaStatus" ADD VALUE 'EM_CONFERENCIA';
ALTER TYPE "PdvEventoTipo" ADD VALUE 'CAIXA_ABERTO';
ALTER TYPE "PdvEventoTipo" ADD VALUE 'CAIXA_ENTREGUE';
ALTER TYPE "PdvEventoTipo" ADD VALUE 'CAIXA_CONFERIDO';
ALTER TYPE "PdvEventoTipo" ADD VALUE 'VENDAS_ENCERRADAS';
ALTER TYPE "PdvEventoTipo" ADD VALUE 'DIA_ANTERIOR_LIBERADO';

CREATE TYPE "PdvModoCaixa" AS ENUM ('FIXO', 'POR_PESSOA');
CREATE TYPE "PdvCaixaStatus" AS ENUM ('ABERTO', 'ENTREGUE', 'CONFERIDO');

-- ── Pontos de caixa fixos ───────────────────────────────────────────────────
CREATE TABLE "PdvPontoCaixa" (
  "id"        TEXT         NOT NULL,
  "nome"      TEXT         NOT NULL,
  "ativo"     BOOLEAN      NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PdvPontoCaixa_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PdvPontoCaixa_nome_key" ON "PdvPontoCaixa"("nome");
INSERT INTO "PdvPontoCaixa" ("id", "nome", "ativo", "updatedAt") VALUES ('ponto_caixa_principal', 'Caixa principal', true, CURRENT_TIMESTAMP);

-- ── Caixa (gaveta) de um turno ──────────────────────────────────────────────
CREATE TABLE "PdvCaixa" (
  "id"                     TEXT             NOT NULL,
  "turnoId"                TEXT             NOT NULL,
  "modo"                   "PdvModoCaixa"   NOT NULL,
  "pontoCaixaId"           TEXT,
  "responsavelId"          TEXT             NOT NULL,
  "fundoTroco"             DECIMAL(14,2)    NOT NULL,
  "status"                 "PdvCaixaStatus" NOT NULL DEFAULT 'ABERTO',
  "legado"                 BOOLEAN          NOT NULL DEFAULT false,
  "observacao"             TEXT,
  "abertoEm"               TIMESTAMP(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "entregueEm"             TIMESTAMP(3),
  "entreguePorId"          TEXT,
  "conferidoEm"            TIMESTAMP(3),
  "conferidoPorId"         TEXT,
  "justificativaDiferenca" TEXT,
  CONSTRAINT "PdvCaixa_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PdvCaixa_turnoId_fkey" FOREIGN KEY ("turnoId") REFERENCES "TurnoCaixa"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "PdvCaixa_pontoCaixaId_fkey" FOREIGN KEY ("pontoCaixaId") REFERENCES "PdvPontoCaixa"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  -- Caixa fixo tem ponto; caixa por pessoa não.
  CONSTRAINT "PdvCaixa_modo_ponto_check" CHECK (("modo" = 'FIXO') = ("pontoCaixaId" IS NOT NULL)),
  CONSTRAINT "PdvCaixa_fundo_check" CHECK ("fundoTroco" >= 0),
  CONSTRAINT "PdvCaixa_entrega_check" CHECK ("status" = 'ABERTO' OR ("entregueEm" IS NOT NULL AND "entreguePorId" IS NOT NULL)),
  -- Quem confere não é quem entregou (só o caixa legado, criado por esta migration, escapa).
  CONSTRAINT "PdvCaixa_conferencia_check" CHECK (
    "status" <> 'CONFERIDO'
    OR ("conferidoEm" IS NOT NULL AND "conferidoPorId" IS NOT NULL AND ("legado" OR "conferidoPorId" <> "entreguePorId"))
  )
);
CREATE INDEX "PdvCaixa_turnoId_idx" ON "PdvCaixa"("turnoId");
CREATE UNIQUE INDEX "PdvCaixa_fixo_key" ON "PdvCaixa"("turnoId", "pontoCaixaId") WHERE "modo" = 'FIXO';
CREATE UNIQUE INDEX "PdvCaixa_pessoa_key" ON "PdvCaixa"("turnoId", "responsavelId") WHERE "modo" = 'POR_PESSOA';
CREATE TRIGGER "PdvCaixa_sem_delete" BEFORE DELETE ON "PdvCaixa" FOR EACH ROW EXECUTE FUNCTION pdv_bloquear_alteracao();
CREATE TRIGGER "PdvCaixa_sem_truncate" BEFORE TRUNCATE ON "PdvCaixa" FOR EACH STATEMENT EXECUTE FUNCTION pdv_bloquear_alteracao();

-- ── Colunas novas ───────────────────────────────────────────────────────────
ALTER TABLE "PdvTerminal" ADD COLUMN "pontoCaixaId" TEXT;
ALTER TABLE "PdvTerminal" ADD CONSTRAINT "PdvTerminal_pontoCaixaId_fkey" FOREIGN KEY ("pontoCaixaId") REFERENCES "PdvPontoCaixa"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "PdvConfiguracao" ADD COLUMN "modoCaixa" "PdvModoCaixa" NOT NULL DEFAULT 'FIXO';

ALTER TABLE "TurnoCaixa" ADD COLUMN "modoCaixa" "PdvModoCaixa" NOT NULL DEFAULT 'FIXO';
ALTER TABLE "TurnoCaixa" ADD COLUMN "liberadoComDiaAbertoPorId" TEXT;
ALTER TABLE "TurnoCaixa" ADD COLUMN "motivoLiberacao" TEXT;
ALTER TABLE "TurnoCaixa" ADD CONSTRAINT "TurnoCaixa_liberacao_check" CHECK (("liberadoComDiaAbertoPorId" IS NULL) = ("motivoLiberacao" IS NULL));

ALTER TABLE "PdvPagamento" ADD COLUMN "caixaId" TEXT;
ALTER TABLE "PdvPagamento" ADD COLUMN "trocoValor" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "PdvPagamento" ADD CONSTRAINT "PdvPagamento_caixaId_fkey" FOREIGN KEY ("caixaId") REFERENCES "PdvCaixa"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
-- Troco só em dinheiro e nunca maior que o próprio pagamento.
ALTER TABLE "PdvPagamento" ADD CONSTRAINT "PdvPagamento_troco_check" CHECK ("trocoValor" >= 0 AND "trocoValor" <= "valor" AND ("trocoValor" = 0 OR "forma" = 'DINHEIRO'));

ALTER TABLE "TurnoCaixaMovimento" ADD COLUMN "caixaId" TEXT;
ALTER TABLE "TurnoCaixaMovimento" ADD COLUMN "acimaDoEsperado" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "TurnoCaixaMovimento" ADD CONSTRAINT "TurnoCaixaMovimento_caixaId_fkey" FOREIGN KEY ("caixaId") REFERENCES "PdvCaixa"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "TurnoCaixaContagem" ADD COLUMN "caixaId" TEXT;
ALTER TABLE "TurnoCaixaContagem" ADD COLUMN "contadoConferencia" DECIMAL(14,2);
ALTER TABLE "TurnoCaixaContagem" ADD CONSTRAINT "TurnoCaixaContagem_caixaId_fkey" FOREIGN KEY ("caixaId") REFERENCES "PdvCaixa"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "PdvEvento" ADD COLUMN "caixaId" TEXT;
ALTER TABLE "PdvEvento" ADD CONSTRAINT "PdvEvento_caixaId_fkey" FOREIGN KEY ("caixaId") REFERENCES "PdvCaixa"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
CREATE INDEX "PdvEvento_caixaId_em_idx" ON "PdvEvento"("caixaId", "em");

-- ── Preenchimento dos dados da Fase 1 ───────────────────────────────────────
UPDATE "PdvTerminal" SET "pontoCaixaId" = 'ponto_caixa_principal';

-- Cada turno existente ganha um caixa fixo legado no "Caixa principal". Turno fechado: caixa conferido por quem fechou.
INSERT INTO "PdvCaixa" (
  "id", "turnoId", "modo", "pontoCaixaId", "responsavelId", "fundoTroco", "status", "legado", "abertoEm",
  "entregueEm", "entreguePorId", "conferidoEm", "conferidoPorId"
)
SELECT
  'cxl_' || t."id", t."id", 'FIXO', 'ponto_caixa_principal', t."abertoPorId", t."fundoTroco",
  CASE WHEN t."status" = 'FECHADO' THEN 'CONFERIDO'::"PdvCaixaStatus" ELSE 'ABERTO'::"PdvCaixaStatus" END,
  true, t."abertoEm",
  CASE WHEN t."status" = 'FECHADO' THEN COALESCE(t."fechadoEm", t."updatedAt") END,
  CASE WHEN t."status" = 'FECHADO' THEN COALESCE(t."fechadoPorId", t."abertoPorId") END,
  CASE WHEN t."status" = 'FECHADO' THEN COALESCE(t."fechadoEm", t."updatedAt") END,
  CASE WHEN t."status" = 'FECHADO' THEN COALESCE(t."fechadoPorId", t."abertoPorId") END
FROM "TurnoCaixa" t;

UPDATE "PdvPagamento" pg SET "caixaId" = 'cxl_' || pe."turnoId" FROM "PdvPedido" pe WHERE pe."id" = pg."pedidoId";
UPDATE "TurnoCaixaMovimento" SET "caixaId" = 'cxl_' || "turnoId";
UPDATE "TurnoCaixaContagem" SET "caixaId" = 'cxl_' || "turnoId";

-- O troco do pedido vai para os pagamentos em dinheiro aprovados, do último para o primeiro, sem passar do valor
-- de cada um (a mesma regra de redistribuirTroco): o troco antigo podia somar mais que o último pagamento.
WITH ordenados AS (
  SELECT x."id", x."valor", pe."trocoValor" AS "troco",
         COALESCE(SUM(x."valor") OVER (
           PARTITION BY x."pedidoId" ORDER BY x."lancadoEm" DESC, x."id" DESC
           ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
         ), 0) AS "antes"
  FROM "PdvPagamento" x
  JOIN "PdvPedido" pe ON pe."id" = x."pedidoId"
  WHERE pe."trocoValor" > 0 AND x."forma" = 'DINHEIRO' AND x."status" = 'APROVADO'
)
UPDATE "PdvPagamento" pg SET "trocoValor" = LEAST(o."valor", GREATEST(o."troco" - o."antes", 0))
FROM ordenados o
WHERE pg."id" = o."id" AND o."troco" > o."antes";

ALTER TABLE "PdvPagamento" ALTER COLUMN "caixaId" SET NOT NULL;
ALTER TABLE "TurnoCaixaMovimento" ALTER COLUMN "caixaId" SET NOT NULL;
ALTER TABLE "TurnoCaixaContagem" ALTER COLUMN "caixaId" SET NOT NULL;
CREATE INDEX "PdvPagamento_caixaId_idx" ON "PdvPagamento"("caixaId");
CREATE INDEX "TurnoCaixaMovimento_caixaId_idx" ON "TurnoCaixaMovimento"("caixaId");

-- A contagem passa a ser por caixa.
DROP INDEX "TurnoCaixaContagem_turnoId_forma_key";
CREATE UNIQUE INDEX "TurnoCaixaContagem_caixaId_forma_key" ON "TurnoCaixaContagem"("caixaId", "forma");
CREATE INDEX "TurnoCaixaContagem_turnoId_idx" ON "TurnoCaixaContagem"("turnoId");

-- Com a sangria acima do esperado aceita (e marcada), o esperado em dinheiro pode ficar negativo; a contagem, não.
ALTER TABLE "TurnoCaixaContagem" DROP CONSTRAINT "TurnoCaixaContagem_valores_check";
ALTER TABLE "TurnoCaixaContagem" ADD CONSTRAINT "TurnoCaixaContagem_valores_check" CHECK ("contado" >= 0 AND ("contadoConferencia" IS NULL OR "contadoConferencia" >= 0));
