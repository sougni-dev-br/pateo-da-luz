# Reversão da migration `20261204090000_reservas_eventos`

A migration só acrescenta cinco tabelas de evento e cinco tipos enumerados. Nenhuma tabela existente
muda de estrutura.

Reverter apaga os eventos, itens, parcelas registradas e programações. Fazer `pg_dump` antes e
executar somente com autorização. Para reverter também as migrations anteriores do módulo, reverter
esta primeiro.

```sql
BEGIN;
DROP TABLE "ReservationEventScheduleItem";
DROP TABLE "ReservationEventInstallment";
DROP TABLE "ReservationEventItem";
DROP TABLE "ReservationEventStatusHistory";
DROP TABLE "ReservationEvent";
DROP TYPE "EventInstallmentStatus";
DROP TYPE "EventInstallmentKind";
DROP TYPE "EventItemKind";
DROP TYPE "EventLostReason";
DROP TYPE "EventCommercialStatus";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261204090000_reservas_eventos';
COMMIT;
```

Depois, voltar o backend para o commit anterior a esta etapa.
