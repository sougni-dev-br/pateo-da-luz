-- Quem abre o turno: padrão GESTOR (o comportamento de sempre). Só acrescenta colunas com padrão.
CREATE TYPE "PdvQuemAbreTurno" AS ENUM ('GESTOR', 'ATENDENTE', 'ATENDENTE_CONFIRMA');
ALTER TABLE "PdvConfiguracao" ADD COLUMN "quemAbreOTurno" "PdvQuemAbreTurno" NOT NULL DEFAULT 'GESTOR';
ALTER TABLE "TurnoCaixa" ADD COLUMN "regraDeAbertura" "PdvQuemAbreTurno" NOT NULL DEFAULT 'GESTOR';
ALTER TABLE "TurnoCaixa" ADD COLUMN "confirmadoPorId" TEXT;
ALTER TABLE "TurnoCaixa" ADD COLUMN "confirmadoEm" TIMESTAMP(3);
