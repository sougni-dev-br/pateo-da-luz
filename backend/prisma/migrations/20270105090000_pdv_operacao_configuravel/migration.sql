-- pdv-atualizacao: remocao-liberada só cria travas contra apagar ou alterar sangria; a versão anterior só acrescenta nessa tabela
-- Operação configurável por loja: quem fecha e confere o caixa, e as regras da sangria.
-- Os padrões repetem o comportamento anterior.
CREATE TYPE "PdvFechamentoDoTurno" AS ENUM ('SEPARADO', 'ABRIU_FECHA', 'ABRIU_FECHA_E_CONFERE');
CREATE TYPE "PdvSenhaNaSangria" AS ENUM ('NUNCA', 'ACIMA_DO_VALOR', 'SEMPRE');

ALTER TABLE "PdvConfiguracao"
  ADD COLUMN "quemFechaOCaixa" "PdvFechamentoDoTurno" NOT NULL DEFAULT 'ABRIU_FECHA',
  ADD COLUMN "sangriaAtiva" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "senhaNaSangria" "PdvSenhaNaSangria" NOT NULL DEFAULT 'NUNCA',
  ADD COLUMN "sangriaSemSenhaAte" DECIMAL(14,2) NOT NULL DEFAULT 0;

-- Sangria e suprimento passam a ter a mesma trava dos demais registros do PDV.
CREATE TRIGGER "TurnoCaixaMovimento_imutavel" BEFORE UPDATE OR DELETE ON "TurnoCaixaMovimento" FOR EACH ROW EXECUTE FUNCTION "pdv_bloquear_alteracao"();
CREATE TRIGGER "TurnoCaixaMovimento_sem_truncate" BEFORE TRUNCATE ON "TurnoCaixaMovimento" FOR EACH STATEMENT EXECUTE FUNCTION "pdv_bloquear_alteracao"();
