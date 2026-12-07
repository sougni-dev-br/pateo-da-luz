# Reversão da migration `20261203180000_reservas_agenda`

A migration só acrescenta: sete tabelas (`ReservationType`, `ReservationArea`,
`ReservationShiftSetting`, `ReservationSettings`, `ReservationSequence`, `Reservation`,
`ReservationStatusHistory`), os enums `ReservationShift` e `ReservationStatus` e os dados iniciais
(tipos de reserva, turnos e configurações). Nenhuma tabela existente muda de estrutura.

Reverter apaga as reservas e a configuração do módulo. Fazer `pg_dump` antes e executar somente com
autorização. Se for reverter também a base de clientes, reverter esta migration primeiro.

```sql
BEGIN;
DROP TABLE "ReservationStatusHistory";
DROP TABLE "Reservation";
DROP TABLE "ReservationSequence";
DROP TABLE "ReservationSettings";
DROP TABLE "ReservationShiftSetting";
DROP TABLE "ReservationArea";
DROP TABLE "ReservationType";
DROP TYPE "ReservationStatus";
DROP TYPE "ReservationShift";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261203180000_reservas_agenda';
COMMIT;
```

Depois, voltar o backend para o commit anterior a esta etapa.
