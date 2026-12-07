-- Avisos: guarda todos os módulos de um aviso em grupo, para encerrá-lo quando o acesso é retirado.
-- Acrescenta uma coluna e a preenche nos avisos antigos de um módulo só.
ALTER TABLE "Notification" ADD COLUMN "moduleKeys" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- Avisos já gravados que citam com certeza um módulo só. Nos grupos antigos só o primeiro módulo foi
-- guardado: preencher com ele daria o grupo por lido enquanto a pessoa ainda vê os outros.
UPDATE "Notification" SET "moduleKeys" = ARRAY["moduleKey"]
WHERE "moduleKey" IS NOT NULL AND "type" = 'MODULE_RELEASED'
  AND "title" IN ('Novo módulo liberado', 'Novo módulo no sistema');
