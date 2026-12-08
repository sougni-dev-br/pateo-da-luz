-- PDV, fase A1: valores novos de PdvEventoTipo. Migration própria porque o PostgreSQL não usa um valor novo de enum
-- na mesma transação em que ele foi criado. Ainda sem uso: os eventos de pessoa e de código de senha chegam nos
-- PRs (d) e (f) da A1.
ALTER TYPE "PdvEventoTipo" ADD VALUE IF NOT EXISTS 'PESSOA_CRIADA';
ALTER TYPE "PdvEventoTipo" ADD VALUE IF NOT EXISTS 'PESSOA_ALTERADA';
ALTER TYPE "PdvEventoTipo" ADD VALUE IF NOT EXISTS 'PESSOA_DESLIGADA';
ALTER TYPE "PdvEventoTipo" ADD VALUE IF NOT EXISTS 'PESSOA_RELIGADA';
ALTER TYPE "PdvEventoTipo" ADD VALUE IF NOT EXISTS 'PAPEL_ALTERADO';
ALTER TYPE "PdvEventoTipo" ADD VALUE IF NOT EXISTS 'CODIGO_SENHA_GERADO';
ALTER TYPE "PdvEventoTipo" ADD VALUE IF NOT EXISTS 'CODIGO_SENHA_USADO';
ALTER TYPE "PdvEventoTipo" ADD VALUE IF NOT EXISTS 'CODIGO_SENHA_FALHOU';
