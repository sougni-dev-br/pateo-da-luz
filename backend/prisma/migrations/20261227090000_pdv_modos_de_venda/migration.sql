-- O gestor escolhe o que a casa usa para abrir conta: mesa, comanda numerada (cartão que o cliente carrega) e balcão.
-- Só acrescenta colunas; quem já usa o PDV continua com mesa e balcão.
ALTER TABLE "PdvConfiguracao"
  ADD COLUMN "usaMesas" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "usaComandas" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "usaBalcao" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "comandaDe" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "comandaAte" INTEGER NOT NULL DEFAULT 300,
  ADD CONSTRAINT "PdvConfiguracao_algum_modo" CHECK ("usaMesas" OR "usaComandas" OR "usaBalcao"),
  ADD CONSTRAINT "PdvConfiguracao_faixa_das_comandas" CHECK ("comandaDe" >= 1 AND "comandaAte" >= "comandaDe" AND "comandaAte" <= 9999);

ALTER TABLE "PdvComanda" ADD COLUMN "cartao" INTEGER;
-- Comanda numerada não é de mesa.
ALTER TABLE "PdvComanda" ADD CONSTRAINT "PdvComanda_cartao_sem_mesa" CHECK ("cartao" IS NULL OR "mesaId" IS NULL);
-- O mesmo cartão não fica aberto duas vezes.
CREATE UNIQUE INDEX "PdvComanda_cartao_aberto" ON "PdvComanda"("cartao") WHERE "cartao" IS NOT NULL AND "status" IN ('ABERTA', 'CONTA_PEDIDA');
