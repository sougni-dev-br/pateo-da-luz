-- Relatórios do PDV, PR 1 (docs/pdv/PLANO_RELATORIOS.md §6). Só acréscimos: colunas nulas, nada é removido.
-- Para desfazer: voltar o código; as colunas podem ficar sem uso.
CREATE TYPE "PdvSetor" AS ENUM ('BAR', 'COZINHA', 'OUTROS');

ALTER TABLE "PdvCategoria" ADD COLUMN "setor" "PdvSetor";

ALTER TABLE "PdvItemPedido"
  ADD COLUMN "categoriaId" TEXT,
  ADD COLUMN "setor" "PdvSetor";

ALTER TABLE "PdvItemPedido"
  ADD CONSTRAINT "PdvItemPedido_categoriaId_fkey" FOREIGN KEY ("categoriaId") REFERENCES "PdvCategoria"("id")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

-- O que já foi lançado recebe o grupo atual do produto. O setor fica vazio: nenhum grupo tinha setor.
UPDATE "PdvItemPedido" i SET "categoriaId" = p."categoriaId" FROM "PdvProduto" p WHERE p."id" = i."produtoId";
