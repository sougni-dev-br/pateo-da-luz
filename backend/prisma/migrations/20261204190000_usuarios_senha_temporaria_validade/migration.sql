-- Prazo da senha temporária. Nulo nas senhas já existentes: ninguém é afetado ao publicar.
ALTER TABLE "User" ADD COLUMN "temporaryPasswordExpiresAt" TIMESTAMP(3);

-- A tela de Usuários procura tentativas recentes por tipo de evento.
CREATE INDEX "AuditLog_action_createdAt_idx" ON "AuditLog"("action", "createdAt");
