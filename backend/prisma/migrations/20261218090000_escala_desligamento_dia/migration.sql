-- Fotografia da escala de quem é desligado: só uma tabela nova (nenhuma tabela existente é alterada).
CREATE TABLE "EscalaDesligamentoDia" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "situacao" TEXT NOT NULL,
    "origem" TEXT NOT NULL,
    "snapshotAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "snapshotById" TEXT NOT NULL,
    CONSTRAINT "EscalaDesligamentoDia_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "EscalaDesligamentoDia_employeeId_date_key" ON "EscalaDesligamentoDia"("employeeId", "date");
CREATE INDEX "EscalaDesligamentoDia_employeeId_idx" ON "EscalaDesligamentoDia"("employeeId");

ALTER TABLE "EscalaDesligamentoDia" ADD CONSTRAINT "EscalaDesligamentoDia_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
