-- Contingência offline da NFC-e (Fase 2 (e), D-F2-11 revisada): valores novos de enum, numa migration só deles
-- (o PostgreSQL não usa um valor de enum na mesma transação em que ele nasce; o índice vem na próxima).
ALTER TYPE "NotaEstado" ADD VALUE IF NOT EXISTS 'SUBSTITUIDA';
ALTER TYPE "PdvEventoTipo" ADD VALUE IF NOT EXISTS 'NOTA_CONTINGENCIA';
ALTER TYPE "FiscalOcorrenciaTipo" ADD VALUE IF NOT EXISTS 'ORIGINAL_AUTORIZADA_NA_CONTINGENCIA';
ALTER TYPE "FiscalOcorrenciaTipo" ADD VALUE IF NOT EXISTS 'CONTINGENCIA_RECUSADA';
