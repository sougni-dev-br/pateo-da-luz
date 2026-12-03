-- Eventos feitos juntos (coligação): edições com o mesmo coalitionId.
ALTER TABLE "EventEdition" ADD COLUMN "coalitionId" TEXT;

CREATE INDEX "EventEdition_coalitionId_idx" ON "EventEdition"("coalitionId");
