-- Fase 2 (c): valores novos em enums existentes. Migration própria porque o PostgreSQL não usa um valor
-- novo de enum na mesma transação em que ele foi criado.
ALTER TYPE "PdvPedidoStatus" ADD VALUE IF NOT EXISTS 'AGUARDANDO_NOTA';
ALTER TYPE "PdvDocumentoTipo" ADD VALUE IF NOT EXISTS 'NFCE';
