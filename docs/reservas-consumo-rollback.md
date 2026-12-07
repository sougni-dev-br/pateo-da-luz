# Reversão da migration `20261203210000_reservas_consumo`

A migration só acrescenta duas tabelas, `ReservationConsumptionItem` e `ReservationPayment`. Nenhuma
tabela existente muda de estrutura.

Reverter apaga o consumo e os pagamentos registrados nas reservas. Fazer `pg_dump` antes e executar
somente com autorização. Para reverter também as migrations anteriores do módulo, reverter esta
primeiro.

```sql
BEGIN;
DROP TABLE "ReservationPayment";
DROP TABLE "ReservationConsumptionItem";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261203210000_reservas_consumo';
COMMIT;
```

Depois, voltar o backend para o commit anterior a esta etapa.
