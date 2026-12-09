-- A SEFAZ respondeu que registrou o cancelamento (135/155/573), mas a consulta pela chave nunca o mostrou:
-- a rotina de reconciliação desiste e registra a ocorrência para o contador conferir. Só acrescenta um valor.
ALTER TYPE "FiscalOcorrenciaTipo" ADD VALUE IF NOT EXISTS 'CANCELAMENTO_NAO_CONFIRMADO';
