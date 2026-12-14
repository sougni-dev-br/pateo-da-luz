-- PDV: configurações do aparelho por pessoa e posição na mesa no item.
-- Só acrescenta colunas; nada existente é alterado.

ALTER TABLE "PdvPreferencias"
  ADD COLUMN "permanecerNaMesa" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "exibirPosicaoNaMesa" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "PdvItemPedido" ADD COLUMN "posicao" INTEGER;
