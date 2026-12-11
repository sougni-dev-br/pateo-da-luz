-- Correção do pagamento de conta já fechada (docs/pdv/PLANO_CONTA_FECHADA.md, entrega 1). Só acréscimos.
ALTER TYPE "PdvAjusteTipo" ADD VALUE 'CORRECAO_PAGAMENTO';
ALTER TYPE "PdvEventoTipo" ADD VALUE 'CORRECAO_PAGAMENTO';
ALTER TYPE "PdvMotivoTipo" ADD VALUE 'CORRECAO_PAGAMENTO';
