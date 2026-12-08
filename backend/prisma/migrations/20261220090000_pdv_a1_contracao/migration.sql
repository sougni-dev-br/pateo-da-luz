-- PDV, fase A1, PR (g): contração (docs/PDV_A1_SEPARACAO_PLANO.md §7). Não apaga nem altera dado: só troca
-- restrições. Antes de aplicar: pg_dump, scripts/pdv-a1-preencher.sql de novo e a conferência (D4 vazia).
-- Reverter: docs/pdv/ROLLBACK.md, seção "Fase A1 (g)".

-- K1. O PdvProduto deixa de depender das tabelas do ERP (o banco da loja não as terá). As colunas ficam como vínculo
--     externo, sem chave estrangeira; os nomes no banco não mudam (D-A1-11).
ALTER TABLE "PdvProduto" DROP CONSTRAINT "PdvProduto_categoriaId_fkey";
ALTER TABLE "PdvProduto" DROP CONSTRAINT "PdvProduto_dishId_fkey";
ALTER TABLE "PdvProduto" DROP CONSTRAINT "PdvProduto_productId_fkey";

-- K2. Categoria do produto e do modificador: a do próprio PDV. NOT VALID e depois VALIDATE, para não travar a tabela
--     enquanto confere as linhas que já existem.
ALTER TABLE "PdvProduto" ADD CONSTRAINT "PdvProduto_categoriaId_fkey"
  FOREIGN KEY ("categoriaId") REFERENCES "PdvCategoria"("id") ON DELETE RESTRICT ON UPDATE RESTRICT NOT VALID;
ALTER TABLE "PdvProduto" VALIDATE CONSTRAINT "PdvProduto_categoriaId_fkey";
ALTER TABLE "PdvModificadorOpcao" ADD CONSTRAINT "PdvModificadorOpcao_categoriaId_fkey"
  FOREIGN KEY ("categoriaId") REFERENCES "PdvCategoria"("id") ON DELETE RESTRICT ON UPDATE RESTRICT NOT VALID;
ALTER TABLE "PdvModificadorOpcao" VALIDATE CONSTRAINT "PdvModificadorOpcao_categoriaId_fkey";

-- K3. Emitente sem empresa do ERP (servidor da loja).
ALTER TABLE "FiscalEmitente" ALTER COLUMN "companyId" DROP NOT NULL;

-- K4. Quem entra no PDV é uma PdvPessoa (D-A1-3). A FK fica do lado da PdvSenha: "zerar senha" (DELETE nela) segue
--     funcionando.
ALTER TABLE "PdvSenha" ADD CONSTRAINT "PdvSenha_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "PdvPessoa"("id") ON DELETE RESTRICT ON UPDATE RESTRICT NOT VALID;
ALTER TABLE "PdvSenha" VALIDATE CONSTRAINT "PdvSenha_userId_fkey";
ALTER TABLE "PdvIdentificacao" ADD CONSTRAINT "PdvIdentificacao_operadorId_fkey"
  FOREIGN KEY ("operadorId") REFERENCES "PdvPessoa"("id") ON DELETE RESTRICT ON UPDATE RESTRICT NOT VALID;
ALTER TABLE "PdvIdentificacao" VALIDATE CONSTRAINT "PdvIdentificacao_operadorId_fkey";

-- K5 (F2) é só no schema.prisma: saem as relações de volta de DishCategory, Dish e Product. Nenhuma coluna do ERP muda.
