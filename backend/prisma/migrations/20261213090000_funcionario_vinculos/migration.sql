-- Vínculos do funcionário com número de registro interno. Só cria: nada é apagado nem alterado.
CREATE TABLE "EmployeeVinculo" (
  "id" TEXT NOT NULL,
  "numero" SERIAL NOT NULL,
  "employeeId" TEXT NOT NULL,
  "atual" BOOLEAN NOT NULL DEFAULT false,
  "companyId" TEXT,
  "matricula" TEXT,
  "admissao" DATE,
  "saida" DATE,
  "motivo" TEXT,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "deletedAt" TIMESTAMP(3),
  "deletedById" TEXT,
  CONSTRAINT "EmployeeVinculo_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "EmployeeVinculo_numero_key" ON "EmployeeVinculo"("numero");
CREATE INDEX "EmployeeVinculo_employeeId_idx" ON "EmployeeVinculo"("employeeId");
-- Um vínculo atual por pessoa.
CREATE UNIQUE INDEX "EmployeeVinculo_atual_uniq" ON "EmployeeVinculo"("employeeId") WHERE "atual" AND "deletedAt" IS NULL;
ALTER TABLE "EmployeeVinculo" ADD CONSTRAINT "EmployeeVinculo_employeeId_fkey"
  FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PayrollItem" ADD COLUMN "vinculoId" TEXT;
CREATE INDEX "PayrollItem_vinculoId_idx" ON "PayrollItem"("vinculoId");
ALTER TABLE "PayrollItem" ADD CONSTRAINT "PayrollItem_vinculoId_fkey"
  FOREIGN KEY ("vinculoId") REFERENCES "EmployeeVinculo"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Quem já está cadastrado ganha o número na ordem de admissão.
INSERT INTO "EmployeeVinculo" ("id", "employeeId", "atual")
SELECT gen_random_uuid()::text, e."id", true
FROM "Employee" e
WHERE e."deletedAt" IS NULL
ORDER BY COALESCE(e."admissaoCarteira"::timestamp, e."admissionDate", e."createdAt"), e."createdAt";
