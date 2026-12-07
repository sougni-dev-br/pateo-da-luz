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
