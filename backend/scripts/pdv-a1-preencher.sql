-- PDV, fase A1: preenchimento de pessoas, categorias e auditoria. É o mesmo SQL da migration
-- 20261218090100_pdv_a1_separacao (um teste confere que os dois não se separam).
-- Roda de novo, sem duplicar, antes dos PRs (d), (e) e (g) da A1, para cobrir o que foi gravado no meio do caminho.
-- Depois da contração (PR (g)) não rode mais: ele copiaria de novo categorias do cardápio do ERP para a PdvCategoria.
-- Só no banco local e com autorização; em produção, entra no checklist do dia (R-A1-7). pg_dump antes.
--   psql "<url do banco>" -v ON_ERROR_STOP=1 -f scripts/pdv-a1-preencher.sql
BEGIN;

-- 0. Antes do corpo (que é igual ao da migration e não muda): a auditoria gravada a partir do PR (d), em que o
--    AuditLog.userId é a conta do ERP e a pessoa, quando difere, está em newValue.pessoaDoPdv. O fiscal (até o PR (g))
--    ainda grava o id da pessoa em userId: o JOIN com PdvPessoa acha a conta dela. Para as linhas anteriores ao (d),
--    dá o mesmo resultado que o passo 4, que depois as ignora pelo ON CONFLICT. Do PR (e) em diante, o PDV grava na
--    PdvAuditoria e copia no AuditLog com o mesmo id, e as duas consultas as ignoram (D-A1-13).
INSERT INTO "PdvAuditoria" ("id", "em", "pessoaId", "usuarioErpId", "acao", "entidade", "entidadeId",
                            "antes", "depois", "ip", "navegador", "origem", "copiadaParaErpEm")
SELECT l."id", l."createdAt",
       COALESCE(NULLIF(l."newValue"->>'pessoaDoPdv', ''), NULLIF(l."userId", '')),
       -- userId que é pessoa do PDV: vale o vínculo dela (null para pessoa só do PDV); senão, é a conta do ERP.
       CASE WHEN p."id" IS NOT NULL THEN p."usuarioErpId" ELSE NULLIF(l."userId", '') END,
       l."action", l."entity", l."entityId",
       l."previousValue", l."newValue", l."ipAddress", l."userAgent", 'AUDITLOG', l."createdAt"
FROM "AuditLog" l
LEFT JOIN "PdvPessoa" p ON p."id" = l."userId"
WHERE l."action" LIKE 'PDV\_%' OR l."action" LIKE 'FISCAL\_%'
ON CONFLICT DO NOTHING;

-- ── Preenchimento da A1 (docs/PDV_A1_SEPARACAO_PLANO.md §6.2) ── início
-- Idempotente: todo INSERT usa ON CONFLICT DO NOTHING. Nenhuma linha que já existe é alterada.

-- 1. Pessoas: uma por id de pessoa que o PDV já usa, com o mesmo id do usuário do ERP (D-A1-1).
--    Entra ativa: o desligamento no ERP chega pela ponte e não é gravado aqui (§4.1, D-A1-14).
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
    UNION ALL SELECT "criadaPorId" FROM "PdvDivisao"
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
INSERT INTO "PdvPessoa" ("id", "nome", "ativo", "usuarioErpId", "origem", "criadoEm", "atualizadoEm")
SELECT u."id", u."name", true, u."id", 'MIGRACAO_A1', now(), now()
FROM "User" u JOIN usados a ON a.id = u."id"
ON CONFLICT DO NOTHING;

-- 2. Id usado sem usuário no ERP: pessoa inativa, sem vínculo, para o histórico ter nome (D-A1-2).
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
    UNION ALL SELECT "criadaPorId" FROM "PdvDivisao"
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
INSERT INTO "PdvPessoa" ("id", "nome", "ativo", "usuarioErpId", "origem", "criadoEm", "atualizadoEm")
SELECT a.id, 'Pessoa sem cadastro no ERP', false, NULL, 'MIGRACAO_A1', now(), now()
FROM usados a LEFT JOIN "User" u ON u."id" = a.id
WHERE u."id" IS NULL
ON CONFLICT DO NOTHING;

-- 3. Categorias: as usadas e todas as ativas, salão e delivery, com o mesmo id; subcategoria com o nome do pai (D-A1-6).
INSERT INTO "PdvCategoria" ("id", "nome", "ordem", "ativa", "categoriaErpId", "criadoEm", "atualizadoEm")
SELECT c."id",
       CASE WHEN p."id" IS NULL THEN c."name" ELSE p."name" || ' › ' || c."name" END,
       c."sortOrder", c."isActive", c."id", now(), now()
FROM "DishCategory" c
LEFT JOIN "DishCategory" p ON p."id" = c."parentId"
WHERE c."isActive"
   OR c."id" IN (SELECT "categoriaId" FROM "PdvProduto"
                 UNION SELECT "categoriaId" FROM "PdvModificadorOpcao" WHERE "categoriaId" IS NOT NULL)
ON CONFLICT DO NOTHING;

-- 4. Auditoria: cópia das linhas do PDV e do fiscal que estão no AuditLog, com o mesmo id (D-A1-8).
--    O AuditLog não é alterado. Até o PR (d), o userId dessas linhas é o id de quem agiu: serve de pessoa e de vínculo.
INSERT INTO "PdvAuditoria" ("id", "em", "pessoaId", "usuarioErpId", "acao", "entidade", "entidadeId",
                            "antes", "depois", "ip", "navegador", "origem", "copiadaParaErpEm")
SELECT l."id", l."createdAt", NULLIF(l."userId", ''), NULLIF(l."userId", ''), l."action", l."entity", l."entityId",
       l."previousValue", l."newValue", l."ipAddress", l."userAgent", 'AUDITLOG', l."createdAt"
FROM "AuditLog" l
WHERE l."action" LIKE 'PDV\_%' OR l."action" LIKE 'FISCAL\_%'
ON CONFLICT DO NOTHING;
-- ── Preenchimento da A1 ── fim

COMMIT;
