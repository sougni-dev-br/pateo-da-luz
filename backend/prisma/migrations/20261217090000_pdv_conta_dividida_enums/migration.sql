-- Conta dividida: valores novos em enums existentes (migration própria: o PostgreSQL não usa um valor novo de enum
-- na mesma transação em que ele foi criado).
ALTER TYPE "PdvPedidoStatus" ADD VALUE IF NOT EXISTS 'DIVIDIDA';
ALTER TYPE "PdvEventoTipo" ADD VALUE IF NOT EXISTS 'CONTA_DIVIDIDA';
ALTER TYPE "PdvEventoTipo" ADD VALUE IF NOT EXISTS 'DIVISAO_DESFEITA';
ALTER TYPE "PdvEventoTipo" ADD VALUE IF NOT EXISTS 'DIVISAO_REFEITA';
ALTER TYPE "PdvEventoTipo" ADD VALUE IF NOT EXISTS 'PARTE_FECHADA';
