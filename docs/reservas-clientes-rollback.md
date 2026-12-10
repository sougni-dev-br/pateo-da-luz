# Reversão da migration `20261203150000_reservas_clientes`

A migration só acrescenta: três tabelas (`CustomerSource`, `Customer`, `CustomerConsentEvent`), o
enum `ContactChannel`, as origens de captação e as permissões dos cinco módulos de Reservas &
Eventos. Nenhuma tabela existente muda de estrutura.

Reverter apaga a base de clientes. Fazer `pg_dump` antes e executar somente com autorização.

```sql
BEGIN;
DROP TABLE "CustomerConsentEvent";
DROP TABLE "Customer";
DROP TABLE "CustomerSource";
DROP TYPE "ContactChannel";
DELETE FROM "RoleMenuPermission"
 WHERE "menuId" IN ('reservations', 'reservation-events', 'reservation-events-values', 'customers', 'customers-export');
DELETE FROM "UserMenuPermission"
 WHERE "menuId" IN ('reservations', 'reservation-events', 'reservation-events-values', 'customers', 'customers-export');
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261203150000_reservas_clientes';
COMMIT;
```

Depois, voltar o backend para o commit anterior ao módulo.
