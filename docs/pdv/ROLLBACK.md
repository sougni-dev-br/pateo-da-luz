# PDV — Fase 1: como reverter

A Fase 1 **não foi para produção**. A migration `20261210090000_pdv_nucleo` só foi aplicada no banco local de teste.
Este roteiro existe para o dia em que ela for aplicada em algum banco e precisar sair.

## O que a migration cria

- 18 tabelas: `TurnoCaixa`, `TurnoCaixaMovimento`, `TurnoCaixaContagem`, `PdvTerminal`, `PdvSessao`, `PdvMesa`,
  `PdvComanda`, `PdvPedido`, `PdvItemPedido`, `PdvItemModificador`, `PdvModificadorOpcao`, `PdvPagamento`,
  `PdvAjusteAuditoria`, `PdvSupervisorPin`, `PdvProduto`, `PdvTabelaPreco`, `PdvTabelaPrecoItem`, `PdvConfiguracao`.
- 15 enums: `TurnoCaixaStatus`, `TurnoCaixaMovimentoTipo`, `PdvTerminalTipo`, `PdvComandaStatus`, `PdvPedidoStatus`,
  `PdvPedidoOrigem`, `PdvDocumentoTipo`, `PdvDescontoTipo`, `PdvConsumidorTipo`, `PdvItemStatus`, `PdvUnidade`,
  `PdvProdutoTipo`, `PdvFormaPagamento`, `PdvPagamentoStatus`, `PdvAjusteTipo`.
- Linhas em `RoleMenuPermission` com `menuId` `pdv`, `pdv-turno`, `pdv-supervisao` e `pdv-cadastros`.

Não altera nenhuma tabela existente, não cria função, trigger nem sequência.
Agile, faturamento do dia, Caixa Operacional Diário, estoque, DRE e Cartões não são tocados.

## Reverter o código

```powershell
git revert <commits da Fase 1>
```

Os commits estão listados no PR. Sem a migration aplicada, reverter o código basta.

## Reverter o banco (só se a migration tiver sido aplicada)

1. **pg_dump antes de qualquer coisa** (obrigatório em produção; recomendado em qualquer banco):

```powershell
pg_dump --format=custom --file=antes-rollback-pdv.dump "<REDACTED: DATABASE_URL>"
```

2. Rodar numa transação:

```sql
BEGIN;

DELETE FROM "UserMenuPermission" WHERE "menuId" IN ('pdv', 'pdv-turno', 'pdv-supervisao', 'pdv-cadastros');
DELETE FROM "RoleMenuPermission" WHERE "menuId" IN ('pdv', 'pdv-turno', 'pdv-supervisao', 'pdv-cadastros');

DROP TABLE IF EXISTS
  "PdvItemModificador", "PdvPagamento", "PdvAjusteAuditoria", "PdvItemPedido", "PdvPedido", "PdvComanda",
  "PdvSessao", "PdvTerminal", "PdvMesa", "PdvModificadorOpcao", "PdvTabelaPrecoItem", "PdvTabelaPreco",
  "PdvProduto", "PdvSupervisorPin", "PdvConfiguracao",
  "TurnoCaixaContagem", "TurnoCaixaMovimento", "TurnoCaixa"
  CASCADE;

DROP TYPE IF EXISTS
  "TurnoCaixaStatus", "TurnoCaixaMovimentoTipo", "PdvTerminalTipo", "PdvComandaStatus", "PdvPedidoStatus",
  "PdvPedidoOrigem", "PdvDocumentoTipo", "PdvDescontoTipo", "PdvConsumidorTipo", "PdvItemStatus", "PdvUnidade",
  "PdvProdutoTipo", "PdvFormaPagamento", "PdvPagamentoStatus", "PdvAjusteTipo";

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261210090000_pdv_nucleo';

COMMIT;
```

3. Conferir que nada sobrou:

```sql
SELECT tablename FROM pg_tables WHERE tablename ILIKE 'pdv%' OR tablename ILIKE 'turnocaixa%';
SELECT typname FROM pg_type WHERE typname ILIKE 'pdv%' OR typname ILIKE 'turnocaixa%';
```

As duas consultas devem voltar vazias.

## Atenção

Reverter o banco **apaga as vendas do PDV** gravadas nessas tabelas. Hoje isso não tem efeito fiscal nem
contábil, porque o PDV ainda não emite nota e não grava em faturamento nem DRE. A partir da Fase 2 (NFC-e) isso
muda: venda com nota autorizada não pode ser apagada, e este roteiro deixa de valer sem uma revisão.

## Fase 1B (a): migration `20261211090000_pdv_operadores`

Aplicada **só nos bancos locais** (`pdv_limpo` e `pdv_teste`). Cria o enum `PdvIdentificacaoForma`, o enum
`PdvEventoTipo`, a tabela `PdvEvento`, a coluna `operadorId` em `PdvItemPedido`, `PdvPagamento`,
`PdvAjusteAuditoria` e `TurnoCaixaMovimento`, a função `pdv_bloquear_alteracao` e as triggers que a usam.

**Reverta antes da Fase 1** (as triggers impedem o `DROP` só de linhas, não de tabelas, mas a ordem evita
surpresas). `pg_dump` antes, como acima. Depois, numa transação:

```sql
BEGIN;

DROP TRIGGER IF EXISTS "PdvEvento_imutavel" ON "PdvEvento";
DROP TRIGGER IF EXISTS "PdvEvento_sem_truncate" ON "PdvEvento";
DROP TRIGGER IF EXISTS "PdvAjusteAuditoria_imutavel" ON "PdvAjusteAuditoria";
DROP TRIGGER IF EXISTS "PdvAjusteAuditoria_sem_truncate" ON "PdvAjusteAuditoria";
DROP TRIGGER IF EXISTS "PdvPedido_sem_delete" ON "PdvPedido";
DROP TRIGGER IF EXISTS "PdvPedido_sem_truncate" ON "PdvPedido";
DROP TRIGGER IF EXISTS "PdvItemPedido_sem_delete" ON "PdvItemPedido";
DROP TRIGGER IF EXISTS "PdvItemPedido_sem_truncate" ON "PdvItemPedido";
DROP TRIGGER IF EXISTS "PdvPagamento_sem_delete" ON "PdvPagamento";
DROP TRIGGER IF EXISTS "PdvPagamento_sem_truncate" ON "PdvPagamento";
DROP FUNCTION IF EXISTS "pdv_bloquear_alteracao"();

DROP TABLE IF EXISTS "PdvEvento";

ALTER TABLE "PdvItemPedido" DROP COLUMN IF EXISTS "operadorId";
ALTER TABLE "PdvPagamento" DROP COLUMN IF EXISTS "operadorId";
ALTER TABLE "PdvAjusteAuditoria" DROP COLUMN IF EXISTS "operadorId";
ALTER TABLE "TurnoCaixaMovimento" DROP COLUMN IF EXISTS "operadorId";

DROP TYPE IF EXISTS "PdvEventoTipo", "PdvIdentificacaoForma";

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261211090000_pdv_operadores';

COMMIT;
```

A trilha (`PdvEvento`) se perde nessa reversão: exporte-a antes se ela tiver valor (`pg_dump --table='"PdvEvento"'`).

## Fase 1B (b): migration `20261212090000_pdv_aparelhos`

Aplicada **só nos bancos locais** (`pdv_limpo` e `pdv_teste`), com `pg_dump` dos dois **antes** de aplicar.
Renomeia `PdvSupervisorPin` → `PdvSenha` (`pinHash` → `senhaHash`, mais a coluna `ativo`), cria o enum
`PdvModoTerminal`, as colunas `modo` e `janelaSegundos` em `PdvTerminal`, as tabelas `PdvAparelho`,
`PdvPareamento` e `PdvIdentificacao`, a coluna `aparelhoId` em `PdvSessao` e `PdvEvento`, torna `operadorId`
opcional nessas duas e acrescenta 11 valores a `PdvEventoTipo`.

**Caminho recomendado: restaurar o `pg_dump` de antes.** Dois motivos impedem uma reversão limpa só com SQL:

- o PostgreSQL não remove valores de um enum (`PdvEventoTipo` fica com os 11 valores novos);
- `PdvEvento` é imutável (trigger da Fase 1B (a)): eventos sem pessoa (`PAREAMENTO_FALHOU`, sessão do aparelho)
  não podem ser apagados, e com eles `operadorId` não volta a `NOT NULL`.

Se o banco não tiver nenhum aparelho pareado nem evento novo, a reversão por SQL abaixo funciona (numa transação,
`pg_dump` antes). Os valores do enum ficam sobrando, sem efeito.

```sql
BEGIN;

DROP TRIGGER IF EXISTS "PdvAparelho_sem_delete" ON "PdvAparelho";
DROP TRIGGER IF EXISTS "PdvAparelho_sem_truncate" ON "PdvAparelho";
DROP TRIGGER IF EXISTS "PdvIdentificacao_sem_delete" ON "PdvIdentificacao";
DROP TRIGGER IF EXISTS "PdvIdentificacao_sem_truncate" ON "PdvIdentificacao";

ALTER TABLE "PdvEvento" DROP CONSTRAINT IF EXISTS "PdvEvento_operador_check";
ALTER TABLE "PdvEvento" DROP COLUMN IF EXISTS "aparelhoId";
ALTER TABLE "PdvEvento" ALTER COLUMN "operadorId" SET NOT NULL;   -- falha se houver evento sem pessoa: restaure o dump

DROP TABLE IF EXISTS "PdvIdentificacao";
DROP TABLE IF EXISTS "PdvPareamento";

ALTER TABLE "PdvSessao" DROP CONSTRAINT IF EXISTS "PdvSessao_dono_check";
ALTER TABLE "PdvSessao" DROP COLUMN IF EXISTS "aparelhoId";
ALTER TABLE "PdvSessao" ALTER COLUMN "operadorId" SET NOT NULL;   -- falha se houver sessão de aparelho: restaure o dump

DROP TABLE IF EXISTS "PdvAparelho";

ALTER TABLE "PdvTerminal" DROP CONSTRAINT IF EXISTS "PdvTerminal_janela_check";
ALTER TABLE "PdvTerminal" DROP COLUMN IF EXISTS "janelaSegundos";
ALTER TABLE "PdvTerminal" DROP COLUMN IF EXISTS "modo";
DROP TYPE IF EXISTS "PdvModoTerminal";

ALTER TABLE "PdvSenha" DROP COLUMN IF EXISTS "ativo";
ALTER TABLE "PdvSenha" RENAME COLUMN "senhaHash" TO "pinHash";
ALTER TABLE "PdvSenha" RENAME CONSTRAINT "PdvSenha_pkey" TO "PdvSupervisorPin_pkey";
ALTER TABLE "PdvSenha" RENAME TO "PdvSupervisorPin";

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261212090000_pdv_aparelhos';

COMMIT;
```

Depois da reversão, os aparelhos pareados perdem o acesso (o token não existe mais) e as senhas do PDV voltam a ser
os PINs de supervisor de antes. Reverta esta antes da Fase 1B (a).
