-- Onde a loja deixa, quem abriu o caixa confere o próprio. A trava continua: a mesma pessoa só entrega e confere
-- com a marca da regra gravada no caixa, e só sendo a responsável por ele.
ALTER TABLE "PdvCaixa" ADD COLUMN "conferenciaPropria" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "PdvCaixa" DROP CONSTRAINT "PdvCaixa_conferencia_check";
ALTER TABLE "PdvCaixa" ADD CONSTRAINT "PdvCaixa_conferencia_check" CHECK (
  "status" <> 'CONFERIDO'
  OR ("conferidoEm" IS NOT NULL AND "conferidoPorId" IS NOT NULL
      AND ("legado" OR "conferidoPorId" <> "entreguePorId" OR ("conferenciaPropria" AND "conferidoPorId" = "responsavelId")))
);
