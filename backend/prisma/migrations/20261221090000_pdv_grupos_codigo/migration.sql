-- PDV: grupos em árvore e código sequencial (decisões do Eli de 08/12). A PdvCategoria vira o "grupo" da venda:
-- ganha grupo de cima (sem limite de níveis), código automático e cor opcional. O código do produto passa a ser
-- automático (1, 2, 3…, nunca reaproveitado); os produtos atuais são renumerados pela ordem de cadastro, e a
-- troca fica na trilha do PDV. O item vendido guarda o código da hora da venda (codigoVendido): nada vendido muda.
-- Reverter: docs/pdv/ROLLBACK.md, seção "Grupos em árvore e código sequencial".

-- G1. Grupo de cima, código e cor.
ALTER TABLE "PdvCategoria" ADD COLUMN "paiId" TEXT;
ALTER TABLE "PdvCategoria" ADD COLUMN "codigo" INTEGER;
ALTER TABLE "PdvCategoria" ADD COLUMN "cor" TEXT;

-- G2. Os grupos que vieram do cardápio do ERP voltam a ser árvore: a subcategoria fica dentro da categoria de cima
--     (mesmo id, D-A1-6) e perde o prefixo "Pai › " no nome, só se o nome ainda for o que a A1 gerou.
UPDATE "PdvCategoria" g
SET "paiId" = p."id",
    "nome" = CASE WHEN g."nome" = dp."name" || ' › ' || dc."name" THEN dc."name" ELSE g."nome" END
FROM "DishCategory" dc
JOIN "DishCategory" dp ON dp."id" = dc."parentId"
JOIN "PdvCategoria" p ON p."id" = dp."id"
WHERE g."categoriaErpId" = dc."id" AND g."categoriaErpId" IS NOT NULL;

-- G3. Código dos grupos: os atuais pela ordem de exibição; os novos, pela sequência.
CREATE SEQUENCE "PdvCategoria_codigo_seq" AS INTEGER OWNED BY "PdvCategoria"."codigo";
UPDATE "PdvCategoria" g SET "codigo" = n.num
FROM (SELECT "id", row_number() OVER (ORDER BY "ordem", "nome", "criadoEm", "id")::int AS num FROM "PdvCategoria") n
WHERE n."id" = g."id";
SELECT setval('"PdvCategoria_codigo_seq"', COALESCE((SELECT max("codigo") FROM "PdvCategoria"), 0) + 1, false);
ALTER TABLE "PdvCategoria" ALTER COLUMN "codigo" SET DEFAULT nextval('"PdvCategoria_codigo_seq"');
ALTER TABLE "PdvCategoria" ALTER COLUMN "codigo" SET NOT NULL;
CREATE UNIQUE INDEX "PdvCategoria_codigo_key" ON "PdvCategoria"("codigo");

CREATE INDEX "PdvCategoria_paiId_idx" ON "PdvCategoria"("paiId");
ALTER TABLE "PdvCategoria" ADD CONSTRAINT "PdvCategoria_paiId_fkey"
  FOREIGN KEY ("paiId") REFERENCES "PdvCategoria"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "PdvCategoria" ADD CONSTRAINT "PdvCategoria_pai_check" CHECK ("paiId" IS NULL OR "paiId" <> "id");
ALTER TABLE "PdvCategoria" ADD CONSTRAINT "PdvCategoria_cor_check" CHECK ("cor" IS NULL OR "cor" ~ '^#[0-9A-F]{6}$');

-- G4. Código do produto: os atuais pela ordem de cadastro. Primeiro um valor provisório (o índice único confere
--     linha a linha), depois o número. A troca de cada produto fica registrada na trilha.
CREATE SEQUENCE "PdvProduto_codigo_seq" AS INTEGER OWNED BY "PdvProduto"."codigo";
CREATE TEMP TABLE pdv_codigo_novo ON COMMIT DROP AS
SELECT "id", "codigo" AS antes, (row_number() OVER (ORDER BY "createdAt", "id"))::text AS depois FROM "PdvProduto";

INSERT INTO "PdvAuditoria" ("id", "em", "acao", "entidade", "entidadeId", "antes", "depois", "origem")
SELECT gen_random_uuid()::text, CURRENT_TIMESTAMP, 'PDV_PRODUTO_CODIGO_RENUMERADO', 'PdvProduto', n."id",
       jsonb_build_object('codigo', n.antes), jsonb_build_object('codigo', n.depois), 'PDV'
FROM pdv_codigo_novo n
WHERE n.antes IS DISTINCT FROM n.depois;

UPDATE "PdvProduto" SET "codigo" = '~' || "id";
UPDATE "PdvProduto" p SET "codigo" = n.depois FROM pdv_codigo_novo n WHERE n."id" = p."id";
SELECT setval('"PdvProduto_codigo_seq"', COALESCE((SELECT max("codigo"::int) FROM "PdvProduto"), 0) + 1, false);
ALTER TABLE "PdvProduto" ALTER COLUMN "codigo" SET DEFAULT (nextval('"PdvProduto_codigo_seq"'))::text;
