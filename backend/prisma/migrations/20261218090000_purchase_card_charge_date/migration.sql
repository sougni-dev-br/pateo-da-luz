-- Data em que o cartao cobrou a compra (pagamento por link etc.); a fatura passa a seguir esta data quando preenchida.
ALTER TABLE "Purchase" ADD COLUMN "cardChargeDate" TIMESTAMP(3);
