-- PDV, fase A1 (docs/PDV_A1_SEPARACAO_PLANO.md §4 e §6): pessoas, papéis, permissões, categorias, auditoria e
-- código de cadastro de senha próprios do PDV, e o preenchimento a partir do que o PDV já usa do ERP.
-- Só acrescenta: nenhuma coluna existente muda, nada é apagado, nenhuma linha que já existe é alterada, nenhuma FK
-- nova em tabela existente (isso fica na contração, §7). As FKs abaixo são só entre as tabelas novas.

CREATE TABLE "PdvPessoa" (
    "id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "papelId" TEXT,
    "codigoOperador" TEXT,
    "usuarioErpId" TEXT,
    "origem" TEXT NOT NULL,
    "desativadaEm" TIMESTAMP(3),
    "desativadaPorId" TEXT,
    "motivoDesativacao" TEXT,
    "criadoPorId" TEXT,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PdvPessoa_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PdvPapel" (
    "id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "descricao" TEXT,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "tudo" BOOLEAN NOT NULL DEFAULT false,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PdvPapel_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PdvPapelPermissao" (
    "id" TEXT NOT NULL,
    "papelId" TEXT NOT NULL,
    "chave" TEXT NOT NULL,
    "ver" BOOLEAN NOT NULL DEFAULT false,
    "criar" BOOLEAN NOT NULL DEFAULT false,
    "editar" BOOLEAN NOT NULL DEFAULT false,
    "excluir" BOOLEAN NOT NULL DEFAULT false,
    "aprovar" BOOLEAN NOT NULL DEFAULT false,
    "administrar" BOOLEAN NOT NULL DEFAULT false,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PdvPapelPermissao_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PdvPessoaPermissao" (
    "id" TEXT NOT NULL,
    "pessoaId" TEXT NOT NULL,
    "chave" TEXT NOT NULL,
    "ver" BOOLEAN NOT NULL DEFAULT false,
    "criar" BOOLEAN NOT NULL DEFAULT false,
    "editar" BOOLEAN NOT NULL DEFAULT false,
    "excluir" BOOLEAN NOT NULL DEFAULT false,
    "aprovar" BOOLEAN NOT NULL DEFAULT false,
    "administrar" BOOLEAN NOT NULL DEFAULT false,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PdvPessoaPermissao_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PdvCategoria" (
    "id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "ordem" INTEGER NOT NULL DEFAULT 0,
    "ativa" BOOLEAN NOT NULL DEFAULT true,
    "categoriaErpId" TEXT,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PdvCategoria_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PdvAuditoria" (
    "id" TEXT NOT NULL,
    "em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "pessoaId" TEXT,
    "usuarioErpId" TEXT,
    "acao" TEXT NOT NULL,
    "entidade" TEXT NOT NULL,
    "entidadeId" TEXT,
    "antes" JSONB,
    "depois" JSONB,
    "ip" TEXT,
    "navegador" TEXT,
    "origem" TEXT NOT NULL,
    "copiadaParaErpEm" TIMESTAMP(3),

    CONSTRAINT "PdvAuditoria_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PdvCodigoSenha" (
    "id" TEXT NOT NULL,
    "pessoaId" TEXT NOT NULL,
    "codigoHash" TEXT NOT NULL,
    "criadoPorId" TEXT NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiraEm" TIMESTAMP(3) NOT NULL,
    "usadoEm" TIMESTAMP(3),
    "usadoNoAparelhoId" TEXT,
    "canceladoEm" TIMESTAMP(3),

    CONSTRAINT "PdvCodigoSenha_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PdvPessoa_codigoOperador_key" ON "PdvPessoa"("codigoOperador");

CREATE UNIQUE INDEX "PdvPessoa_usuarioErpId_key" ON "PdvPessoa"("usuarioErpId");

CREATE INDEX "PdvPessoa_papelId_idx" ON "PdvPessoa"("papelId");

CREATE INDEX "PdvPessoa_ativo_idx" ON "PdvPessoa"("ativo");

CREATE UNIQUE INDEX "PdvPapel_nome_key" ON "PdvPapel"("nome");

CREATE UNIQUE INDEX "PdvPapelPermissao_papelId_chave_key" ON "PdvPapelPermissao"("papelId", "chave");

CREATE UNIQUE INDEX "PdvPessoaPermissao_pessoaId_chave_key" ON "PdvPessoaPermissao"("pessoaId", "chave");

CREATE UNIQUE INDEX "PdvCategoria_categoriaErpId_key" ON "PdvCategoria"("categoriaErpId");

CREATE INDEX "PdvCategoria_ativa_ordem_idx" ON "PdvCategoria"("ativa", "ordem");

CREATE INDEX "PdvAuditoria_acao_em_idx" ON "PdvAuditoria"("acao", "em");

CREATE INDEX "PdvAuditoria_entidade_entidadeId_idx" ON "PdvAuditoria"("entidade", "entidadeId");

CREATE INDEX "PdvAuditoria_pessoaId_em_idx" ON "PdvAuditoria"("pessoaId", "em");

CREATE UNIQUE INDEX "PdvCodigoSenha_codigoHash_key" ON "PdvCodigoSenha"("codigoHash");

CREATE INDEX "PdvCodigoSenha_pessoaId_idx" ON "PdvCodigoSenha"("pessoaId");

ALTER TABLE "PdvPessoa" ADD CONSTRAINT "PdvPessoa_papelId_fkey" FOREIGN KEY ("papelId") REFERENCES "PdvPapel"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "PdvPapelPermissao" ADD CONSTRAINT "PdvPapelPermissao_papelId_fkey" FOREIGN KEY ("papelId") REFERENCES "PdvPapel"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "PdvPessoaPermissao" ADD CONSTRAINT "PdvPessoaPermissao_pessoaId_fkey" FOREIGN KEY ("pessoaId") REFERENCES "PdvPessoa"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "PdvCodigoSenha" ADD CONSTRAINT "PdvCodigoSenha_pessoaId_fkey" FOREIGN KEY ("pessoaId") REFERENCES "PdvPessoa"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "PdvCodigoSenha" ADD CONSTRAINT "PdvCodigoSenha_usadoNoAparelhoId_fkey" FOREIGN KEY ("usadoNoAparelhoId") REFERENCES "PdvAparelho"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ── Regras que o Prisma não expressa ──
ALTER TABLE "PdvPessoa" ADD CONSTRAINT "PdvPessoa_nome_check" CHECK (btrim("nome") <> '');
ALTER TABLE "PdvPessoa" ADD CONSTRAINT "PdvPessoa_origem_check" CHECK ("origem" IN ('MIGRACAO_A1', 'PDV', 'VINCULO_ERP'));
ALTER TABLE "PdvPessoa" ADD CONSTRAINT "PdvPessoa_codigoOperador_check" CHECK ("codigoOperador" IS NULL OR "codigoOperador" ~ '^[0-9]{6,}$');
ALTER TABLE "PdvPapel" ADD CONSTRAINT "PdvPapel_nome_check" CHECK (btrim("nome") <> '');
ALTER TABLE "PdvPapelPermissao" ADD CONSTRAINT "PdvPapelPermissao_chave_check"
  CHECK ("chave" IN ('pdv', 'pdv-turno', 'pdv-supervisao', 'pdv-cadastros', 'pdv-fiscal'));
ALTER TABLE "PdvPessoaPermissao" ADD CONSTRAINT "PdvPessoaPermissao_chave_check"
  CHECK ("chave" IN ('pdv', 'pdv-turno', 'pdv-supervisao', 'pdv-cadastros', 'pdv-fiscal'));
ALTER TABLE "PdvCategoria" ADD CONSTRAINT "PdvCategoria_nome_check" CHECK (btrim("nome") <> '');
ALTER TABLE "PdvAuditoria" ADD CONSTRAINT "PdvAuditoria_origem_check" CHECK ("origem" IN ('PDV', 'AUDITLOG'));
ALTER TABLE "PdvCodigoSenha" ADD CONSTRAINT "PdvCodigoSenha_validade_check" CHECK ("expiraEm" > "criadoEm");

-- ── Travas: pessoa, papel, categoria e código nunca se apagam (o histórico aponta para eles) ──
CREATE TRIGGER "PdvPessoa_sem_delete" BEFORE DELETE ON "PdvPessoa" FOR EACH ROW EXECUTE FUNCTION "pdv_bloquear_alteracao"();
CREATE TRIGGER "PdvPessoa_sem_truncate" BEFORE TRUNCATE ON "PdvPessoa" FOR EACH STATEMENT EXECUTE FUNCTION "pdv_bloquear_alteracao"();
CREATE TRIGGER "PdvPapel_sem_delete" BEFORE DELETE ON "PdvPapel" FOR EACH ROW EXECUTE FUNCTION "pdv_bloquear_alteracao"();
CREATE TRIGGER "PdvPapel_sem_truncate" BEFORE TRUNCATE ON "PdvPapel" FOR EACH STATEMENT EXECUTE FUNCTION "pdv_bloquear_alteracao"();
CREATE TRIGGER "PdvCategoria_sem_delete" BEFORE DELETE ON "PdvCategoria" FOR EACH ROW EXECUTE FUNCTION "pdv_bloquear_alteracao"();
CREATE TRIGGER "PdvCategoria_sem_truncate" BEFORE TRUNCATE ON "PdvCategoria" FOR EACH STATEMENT EXECUTE FUNCTION "pdv_bloquear_alteracao"();
CREATE TRIGGER "PdvCodigoSenha_sem_delete" BEFORE DELETE ON "PdvCodigoSenha" FOR EACH ROW EXECUTE FUNCTION "pdv_bloquear_alteracao"();
CREATE TRIGGER "PdvCodigoSenha_sem_truncate" BEFORE TRUNCATE ON "PdvCodigoSenha" FOR EACH STATEMENT EXECUTE FUNCTION "pdv_bloquear_alteracao"();

-- ── PdvAuditoria: só inclusão. O único UPDATE aceito marca a cópia no AuditLog (vazio → preenchido), sem mexer no resto ──
CREATE FUNCTION "pdv_auditoria_so_marca_copia"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."copiadaParaErpEm" IS NULL AND NEW."copiadaParaErpEm" IS NOT NULL
     AND (NEW."id", NEW."em", NEW."pessoaId", NEW."usuarioErpId", NEW."acao", NEW."entidade", NEW."entidadeId",
          NEW."antes", NEW."depois", NEW."ip", NEW."navegador", NEW."origem")
     IS NOT DISTINCT FROM
         (OLD."id", OLD."em", OLD."pessoaId", OLD."usuarioErpId", OLD."acao", OLD."entidade", OLD."entidadeId",
          OLD."antes", OLD."depois", OLD."ip", OLD."navegador", OLD."origem") THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'PDV: a auditoria do PDV não se reescreve; só se marca a cópia no AuditLog.' USING ERRCODE = 'P0001';
END;
$$;

CREATE TRIGGER "PdvAuditoria_so_marca_copia" BEFORE UPDATE ON "PdvAuditoria" FOR EACH ROW EXECUTE FUNCTION "pdv_auditoria_so_marca_copia"();
CREATE TRIGGER "PdvAuditoria_sem_delete" BEFORE DELETE ON "PdvAuditoria" FOR EACH ROW EXECUTE FUNCTION "pdv_bloquear_alteracao"();
CREATE TRIGGER "PdvAuditoria_sem_truncate" BEFORE TRUNCATE ON "PdvAuditoria" FOR EACH STATEMENT EXECUTE FUNCTION "pdv_bloquear_alteracao"();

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
