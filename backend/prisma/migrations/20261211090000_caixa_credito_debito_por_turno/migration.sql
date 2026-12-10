-- Crédito e débito separados por turno no Caixa Operacional Diário. Hoje cada turno só tem
-- "Cartão" (shift1Card/shift2Card), que continua sendo gravado como crédito + débito.
-- Só acrescenta colunas opcionais: nada é apagado nem alterado. NULL = dia gravado antes
-- da separação existir; a tela mostra o "Cartão" junto, sem inventar a divisão.
ALTER TABLE "RevenueEntry" ADD COLUMN "shift1Credit" DECIMAL(14,2);
ALTER TABLE "RevenueEntry" ADD COLUMN "shift1Debit" DECIMAL(14,2);
ALTER TABLE "RevenueEntry" ADD COLUMN "shift2Credit" DECIMAL(14,2);
ALTER TABLE "RevenueEntry" ADD COLUMN "shift2Debit" DECIMAL(14,2);
