-- Comanda de transferência: item já impresso que mudou de mesa. Só acrescenta um valor ao enum.
ALTER TYPE "PdvImpressaoTipo" ADD VALUE IF NOT EXISTS 'TRANSFERENCIA';
