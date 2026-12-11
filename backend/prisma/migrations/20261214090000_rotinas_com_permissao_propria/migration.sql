-- Rotinas do menu que herdavam a permissão de outro módulo ganham liga/desliga próprio
-- em Usuários > Permissões. Cada módulo novo nasce COPIANDO o que o módulo de origem já
-- concede (por perfil e por usuário), então ninguém ganha nem perde acesso nesta migration.
--   cmv-metas             <- cmv-real
--   inventory-conversions <- requisitions
--   ferias, brindes       <- payroll
--   radar-insumos         <- inventory-costs, limitado a quem já via Fichas Técnicas
--                            (a rota do radar sempre passou por "dishes" antes do custo)

WITH origem(novo, antigo) AS (
  VALUES
    ('cmv-metas', 'cmv-real'),
    ('inventory-conversions', 'requisitions'),
    ('ferias', 'payroll'),
    ('brindes', 'payroll')
)
INSERT INTO "RoleMenuPermission" ("id","role","menuId","accessLevel","canView","canCreate","canEdit","canDelete","canApprove","canAdmin","updatedAt")
SELECT gen_random_uuid()::text, p."role", o.novo, p."accessLevel", p."canView", p."canCreate", p."canEdit", p."canDelete", p."canApprove", p."canAdmin", CURRENT_TIMESTAMP
FROM origem o
JOIN "RoleMenuPermission" p ON p."menuId" = o.antigo
ON CONFLICT ("role", "menuId") DO NOTHING;

WITH origem(novo, antigo) AS (
  VALUES
    ('cmv-metas', 'cmv-real'),
    ('inventory-conversions', 'requisitions'),
    ('ferias', 'payroll'),
    ('brindes', 'payroll')
)
INSERT INTO "UserMenuPermission" ("id","userId","menuId","accessLevel","canView","canCreate","canEdit","canDelete","canApprove","canAdmin","updatedAt")
SELECT gen_random_uuid()::text, p."userId", o.novo, p."accessLevel", p."canView", p."canCreate", p."canEdit", p."canDelete", p."canApprove", p."canAdmin", CURRENT_TIMESTAMP
FROM origem o
JOIN "UserMenuPermission" p ON p."menuId" = o.antigo
ON CONFLICT ("userId", "menuId") DO NOTHING;

-- Radar de insumos: só herda de quem tinha custos E via Fichas Técnicas.
INSERT INTO "RoleMenuPermission" ("id","role","menuId","accessLevel","canView","canCreate","canEdit","canDelete","canApprove","canAdmin","updatedAt")
SELECT gen_random_uuid()::text, c."role", 'radar-insumos',
  CASE WHEN d."canView" AND c."canView" THEN c."accessLevel" ELSE 'NONE'::"MenuAccessLevel" END,
  c."canView" AND d."canView", c."canCreate" AND d."canView", c."canEdit" AND d."canView",
  c."canDelete" AND d."canView", c."canApprove" AND d."canView", c."canAdmin" AND d."canView",
  CURRENT_TIMESTAMP
FROM "RoleMenuPermission" c
JOIN "RoleMenuPermission" d ON d."role" = c."role" AND d."menuId" = 'dishes'
WHERE c."menuId" = 'inventory-costs'
ON CONFLICT ("role", "menuId") DO NOTHING;

INSERT INTO "UserMenuPermission" ("id","userId","menuId","accessLevel","canView","canCreate","canEdit","canDelete","canApprove","canAdmin","updatedAt")
SELECT gen_random_uuid()::text, c."userId", 'radar-insumos',
  CASE WHEN COALESCE(du."canView", dr."canView", false) AND c."canView" THEN c."accessLevel" ELSE 'NONE'::"MenuAccessLevel" END,
  c."canView" AND COALESCE(du."canView", dr."canView", false),
  c."canCreate" AND COALESCE(du."canView", dr."canView", false),
  c."canEdit" AND COALESCE(du."canView", dr."canView", false),
  c."canDelete" AND COALESCE(du."canView", dr."canView", false),
  c."canApprove" AND COALESCE(du."canView", dr."canView", false),
  c."canAdmin" AND COALESCE(du."canView", dr."canView", false),
  CURRENT_TIMESTAMP
FROM "UserMenuPermission" c
JOIN "User" u ON u."id" = c."userId"
LEFT JOIN "UserMenuPermission" du ON du."userId" = c."userId" AND du."menuId" = 'dishes'
LEFT JOIN "RoleMenuPermission" dr ON dr."role" = u."role" AND dr."menuId" = 'dishes'
WHERE c."menuId" = 'inventory-costs'
ON CONFLICT ("userId", "menuId") DO NOTHING;
