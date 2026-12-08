-- PDV, fase A1 (docs/PDV_A1_SEPARACAO_PLANO.md §6.5): conferência de antes e depois das migrations da A1.
-- Só lê: roda inteira numa transação READ ONLY desfeita no fim. Não mostra senha, hash nem token (as impressões
-- digitais são md5 do conteúdo).
--
-- Antes da migration:   psql "<url>" -v ON_ERROR_STOP=1 -v depois=0 -f scripts/pdv-a1-conferencia.sql > antes.txt
-- Depois da migration:  psql "<url>" -v ON_ERROR_STOP=1 -v depois=1 -f scripts/pdv-a1-conferencia.sql > depois.txt
-- D7: as linhas C4 dos dois arquivos têm que ser iguais (o histórico não mudou). D1, D2 e D4 têm que vir vazias
-- (D4: salvo os órfãos de C2); D3 bate com o "sem_usuario_no_erp" de C1; D6 bate com C3.
\set QUIET on
\pset footer off
BEGIN TRANSACTION READ ONLY;
\set QUIET off

\echo '== C1. Ids de pessoa que o PDV usa, e quantos não têm usuário no ERP'
WITH usados AS (
  SELECT DISTINCT id FROM (
    SELECT "abertoPorId" AS id FROM "TurnoCaixa"
    UNION ALL SELECT "fechadoPorId" FROM "TurnoCaixa"
    UNION ALL SELECT "liberadoComDiaAbertoPorId" FROM "TurnoCaixa"
    UNION ALL SELECT "usuarioId" FROM "TurnoCaixaMovimento"
    UNION ALL SELECT "operadorId" FROM "TurnoCaixaMovimento"
    UNION ALL SELECT "responsavelId" FROM "PdvCaixa"
    UNION ALL SELECT "entreguePorId" FROM "PdvCaixa"
    UNION ALL SELECT "conferidoPorId" FROM "PdvCaixa"
    UNION ALL SELECT "pareadoPorId" FROM "PdvAparelho"
    UNION ALL SELECT "revogadoPorId" FROM "PdvAparelho"
    UNION ALL SELECT "criadoPorId" FROM "PdvPareamento"
    UNION ALL SELECT "operadorId" FROM "PdvIdentificacao"
    UNION ALL SELECT "operadorId" FROM "PdvSessao"
    UNION ALL SELECT "abertaPorId" FROM "PdvComanda"
    UNION ALL SELECT "fechadoPorId" FROM "PdvPedido"
    UNION ALL SELECT "lancadoPorId" FROM "PdvItemPedido"
    UNION ALL SELECT "operadorId" FROM "PdvItemPedido"
    UNION ALL SELECT "lancadoPorId" FROM "PdvPagamento"
    UNION ALL SELECT "operadorId" FROM "PdvPagamento"
    UNION ALL SELECT "usuarioId" FROM "PdvAjusteAuditoria"
    UNION ALL SELECT "operadorId" FROM "PdvAjusteAuditoria"
    UNION ALL SELECT "supervisorId" FROM "PdvAjusteAuditoria"
    UNION ALL SELECT "operadorId" FROM "PdvEvento"
    UNION ALL SELECT "supervisorId" FROM "PdvEvento"
    UNION ALL SELECT "depois"->>'pessoa' FROM "PdvEvento" WHERE "tipo"::text LIKE 'SENHA\_%'
    UNION ALL SELECT "userId" FROM "PdvSenha"
    UNION ALL SELECT "atualizadoPorId" FROM "PdvConfiguracao"
    UNION ALL SELECT "atualizadoPorId" FROM "FiscalEmitente"
    UNION ALL SELECT "enviadoPorId" FROM "FiscalCertificado"
    UNION ALL SELECT "conferidoPorId" FROM "FiscalProduto"
    UNION ALL SELECT "emitidaPorId" FROM "NotaFiscal"
    UNION ALL SELECT "autorId" FROM "NotaFiscalEvento"
    UNION ALL SELECT "registradaPorId" FROM "FiscalLacuna"
    UNION ALL SELECT "userId" FROM "AuditLog" WHERE "action" LIKE 'PDV\_%' OR "action" LIKE 'FISCAL\_%'
    UNION ALL SELECT "entityId" FROM "AuditLog" WHERE "action" LIKE 'PDV\_SENHA\_%' AND "entity" = 'PdvSenha'
  ) t
  WHERE id IS NOT NULL AND id <> ''
)
SELECT count(*) AS usados, count(*) FILTER (WHERE u."id" IS NULL) AS sem_usuario_no_erp
FROM usados a LEFT JOIN "User" u ON u."id" = a.id;

\echo '== C2. Categorias de modificador que não existem mais no ERP (o modificador não tem FK)'
SELECT m."categoriaId" FROM "PdvModificadorOpcao" m
LEFT JOIN "DishCategory" c ON c."id" = m."categoriaId"
WHERE m."categoriaId" IS NOT NULL AND c."id" IS NULL
ORDER BY 1;

\echo '== C3. Linhas do PDV e do fiscal no AuditLog'
SELECT count(*) AS linhas FROM "AuditLog" WHERE "action" LIKE 'PDV\_%' OR "action" LIKE 'FISCAL\_%';

\echo '== C3b. Nome em branco em usuário ou categoria do ERP (tem que vir vazio: a migration recusa nome em branco)'
SELECT 'User' AS tabela, "id" FROM "User" WHERE btrim(coalesce("name", '')) = ''
UNION ALL SELECT 'DishCategory', "id" FROM "DishCategory" WHERE btrim(coalesce("name", '')) = ''
ORDER BY 1, 2;

\echo '== C4. Impressão digital das tabelas que já existiam (tem que ser igual antes e depois)'
SELECT 'AuditLog (PDV_ e FISCAL_)' AS tabela, count(*) AS linhas,
       coalesce(md5(string_agg(t::text, '|' ORDER BY t."id")), 'vazia') AS digital
FROM "AuditLog" t WHERE t."action" LIKE 'PDV\_%' OR t."action" LIKE 'FISCAL\_%';
-- PdvSenha e PdvAparelho sem as colunas que mudam com o uso normal.
SELECT 'PdvSenha' AS tabela, count(*) AS linhas,
       coalesce(md5(string_agg(concat_ws('~', t."userId", t."senhaHash", t."ativo"), '|' ORDER BY t."userId")), 'vazia') AS digital
FROM "PdvSenha" t;
SELECT 'PdvAparelho' AS tabela, count(*) AS linhas,
       coalesce(md5(string_agg(concat_ws('~', t."id", t."terminalId", t."nome", t."tokenHash", t."pareadoEm", t."pareadoPorId",
         t."revogadoEm", t."revogadoPorId", t."motivoRevogacao"), '|' ORDER BY t."id")), 'vazia') AS digital
FROM "PdvAparelho" t;
-- As demais tabelas do PDV e do fiscal que existem neste banco, inteiras.
SELECT format(
  'SELECT %L AS tabela, count(*) AS linhas, coalesce(md5(string_agg(t::text, %L ORDER BY t::text)), %L) AS digital FROM %I t',
  table_name, '|', 'vazia', table_name)
FROM information_schema.tables
WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'
  AND (table_name LIKE 'Pdv%' OR table_name LIKE 'TurnoCaixa%' OR table_name LIKE 'Fiscal%' OR table_name LIKE 'NotaFiscal%')
  AND table_name NOT IN ('PdvSenha', 'PdvAparelho',
                         'PdvPessoa', 'PdvPapel', 'PdvPapelPermissao', 'PdvPessoaPermissao', 'PdvCategoria', 'PdvAuditoria', 'PdvCodigoSenha')
ORDER BY table_name
\gexec

\if :depois
\echo '== D1. Id usado que não virou pessoa (tem que vir vazio)'
WITH usados AS (
  SELECT DISTINCT id FROM (
    SELECT "abertoPorId" AS id FROM "TurnoCaixa"
    UNION ALL SELECT "fechadoPorId" FROM "TurnoCaixa"
    UNION ALL SELECT "liberadoComDiaAbertoPorId" FROM "TurnoCaixa"
    UNION ALL SELECT "usuarioId" FROM "TurnoCaixaMovimento"
    UNION ALL SELECT "operadorId" FROM "TurnoCaixaMovimento"
    UNION ALL SELECT "responsavelId" FROM "PdvCaixa"
    UNION ALL SELECT "entreguePorId" FROM "PdvCaixa"
    UNION ALL SELECT "conferidoPorId" FROM "PdvCaixa"
    UNION ALL SELECT "pareadoPorId" FROM "PdvAparelho"
    UNION ALL SELECT "revogadoPorId" FROM "PdvAparelho"
    UNION ALL SELECT "criadoPorId" FROM "PdvPareamento"
    UNION ALL SELECT "operadorId" FROM "PdvIdentificacao"
    UNION ALL SELECT "operadorId" FROM "PdvSessao"
    UNION ALL SELECT "abertaPorId" FROM "PdvComanda"
    UNION ALL SELECT "fechadoPorId" FROM "PdvPedido"
    UNION ALL SELECT "lancadoPorId" FROM "PdvItemPedido"
    UNION ALL SELECT "operadorId" FROM "PdvItemPedido"
    UNION ALL SELECT "lancadoPorId" FROM "PdvPagamento"
    UNION ALL SELECT "operadorId" FROM "PdvPagamento"
    UNION ALL SELECT "usuarioId" FROM "PdvAjusteAuditoria"
    UNION ALL SELECT "operadorId" FROM "PdvAjusteAuditoria"
    UNION ALL SELECT "supervisorId" FROM "PdvAjusteAuditoria"
    UNION ALL SELECT "operadorId" FROM "PdvEvento"
    UNION ALL SELECT "supervisorId" FROM "PdvEvento"
    UNION ALL SELECT "depois"->>'pessoa' FROM "PdvEvento" WHERE "tipo"::text LIKE 'SENHA\_%'
    UNION ALL SELECT "userId" FROM "PdvSenha"
    UNION ALL SELECT "atualizadoPorId" FROM "PdvConfiguracao"
    UNION ALL SELECT "atualizadoPorId" FROM "FiscalEmitente"
    UNION ALL SELECT "enviadoPorId" FROM "FiscalCertificado"
    UNION ALL SELECT "conferidoPorId" FROM "FiscalProduto"
    UNION ALL SELECT "emitidaPorId" FROM "NotaFiscal"
    UNION ALL SELECT "autorId" FROM "NotaFiscalEvento"
    UNION ALL SELECT "registradaPorId" FROM "FiscalLacuna"
    UNION ALL SELECT "userId" FROM "AuditLog" WHERE "action" LIKE 'PDV\_%' OR "action" LIKE 'FISCAL\_%'
    UNION ALL SELECT "entityId" FROM "AuditLog" WHERE "action" LIKE 'PDV\_SENHA\_%' AND "entity" = 'PdvSenha'
  ) t
  WHERE id IS NOT NULL AND id <> ''
)
SELECT a.id FROM usados a LEFT JOIN "PdvPessoa" p ON p."id" = a.id WHERE p."id" IS NULL ORDER BY 1;

\echo '== D2. Pessoa migrada com nome, ativo ou vínculo diferente do ERP (tem que vir vazio)'
SELECT p."id" FROM "PdvPessoa" p JOIN "User" u ON u."id" = p."id"
WHERE p."origem" = 'MIGRACAO_A1'
  AND (p."nome" <> u."name" OR p."ativo" <> u."isActive" OR p."usuarioErpId" IS DISTINCT FROM u."id")
ORDER BY 1;

\echo '== D3. Pessoas sem cadastro no ERP (bate com sem_usuario_no_erp de C1)'
SELECT count(*) AS sem_cadastro FROM "PdvPessoa" WHERE "origem" = 'MIGRACAO_A1' AND "usuarioErpId" IS NULL;

\echo '== D4. Categoria usada que não existe no PDV (vazio, salvo os órfãos de C2)'
SELECT x.id FROM (SELECT "categoriaId" AS id FROM "PdvProduto"
                  UNION SELECT "categoriaId" FROM "PdvModificadorOpcao" WHERE "categoriaId" IS NOT NULL) x
LEFT JOIN "PdvCategoria" c ON c."id" = x.id WHERE c."id" IS NULL ORDER BY 1;

\echo '== D5. Nomes de categoria repetidos (para decidir se renomeia)'
SELECT "nome", count(*) AS quantas FROM "PdvCategoria" GROUP BY "nome" HAVING count(*) > 1 ORDER BY 1;

\echo '== D6. Auditoria copiada (bate com C3)'
SELECT count(*) AS copiadas FROM "PdvAuditoria" WHERE "origem" = 'AUDITLOG';
\endif

ROLLBACK;
