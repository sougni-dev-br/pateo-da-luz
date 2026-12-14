-- pdv-atualizacao: remocao-liberada só retira um CHECK; o programa anterior nunca grava mesa junto com cartão e segue rodando.
CREATE TYPE "PdvFichaNaMesa" AS ENUM ('NAO', 'IDENTIFICA', 'CONTA_PROPRIA');
ALTER TABLE "PdvConfiguracao" ADD COLUMN "fichaNaMesa" "PdvFichaNaMesa" NOT NULL DEFAULT 'NAO';
ALTER TABLE "PdvItemPedido" ADD COLUMN "ficha" INTEGER;
-- Com "cada ficha paga a sua", a comanda numerada também fica numa mesa. Continua valendo: uma conta aberta por comanda.
ALTER TABLE "PdvComanda" DROP CONSTRAINT "PdvComanda_cartao_sem_mesa";
