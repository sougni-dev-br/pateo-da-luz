-- Relatórios, PR 2 (docs/pdv/PLANO_RELATORIOS.md §3.3): saber se o número de pessoas foi informado. Só acréscimo.
ALTER TABLE "PdvComanda" ADD COLUMN "pessoasInformadas" BOOLEAN NOT NULL DEFAULT false;

-- Contas antigas: informado quem teve alguém mudando o número na trilha. Balcão ainda aberto na hora da atualização
-- também, para não ser perguntado (balcão vale 1).
UPDATE "PdvComanda" c SET "pessoasInformadas" = true
 WHERE EXISTS (SELECT 1 FROM "PdvEvento" e WHERE e."comandaId" = c."id" AND e."tipo" = 'PESSOAS')
    OR (c."mesaId" IS NULL AND c."cartao" IS NULL AND c."status" <> 'FECHADA');
