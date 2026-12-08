-- Fase 2 (c): tipos de evento da trilha do PDV para a nota fiscal da conta.
ALTER TYPE "PdvEventoTipo" ADD VALUE IF NOT EXISTS 'CONTA_AGUARDANDO_NOTA';
ALTER TYPE "PdvEventoTipo" ADD VALUE IF NOT EXISTS 'NOTA_AUTORIZADA';
ALTER TYPE "PdvEventoTipo" ADD VALUE IF NOT EXISTS 'NOTA_REJEITADA';
