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

## Fase 1B (c): migration `20261213090000_pdv_caixas`

Cria os caixas do turno: `PdvPontoCaixa` (semeado com "Caixa principal"), `PdvCaixa` (um por ponto no modo fixo, um
por pessoa no modo por pessoa), o status `EM_CONFERENCIA` do turno, o troco por pagamento (`PdvPagamento.trocoValor`),
`caixaId` em pagamentos, movimentos, contagens e eventos, e a liberação do dia anterior em `TurnoCaixa`.

**Backfill:** cada turno que já existia ganha um caixa legado `cxl_<turnoId>` (fixo, ponto "Caixa principal";
`CONFERIDO` se o turno estava fechado) e todos os pagamentos, movimentos e contagens dele apontam para esse caixa. O
troco antigo do pedido é distribuído pelos pagamentos em dinheiro aprovados, do último para o primeiro, sem passar do
valor de cada um (mesma regra do código).

**Antes do deploy, em produção (somente leitura):** confirme que nenhum pedido tem troco maior que o total pago em
dinheiro aprovado (senão a CHECK do troco recusa e a migration inteira falha):

```sql
SELECT pe."id", pe."trocoValor", COALESCE(SUM(pg."valor"), 0) AS "dinheiro"
FROM "PdvPedido" pe
LEFT JOIN "PdvPagamento" pg ON pg."pedidoId" = pe."id" AND pg."forma" = 'DINHEIRO' AND pg."status" = 'APROVADO'
WHERE pe."trocoValor" > 0
GROUP BY pe."id", pe."trocoValor"
HAVING pe."trocoValor" > COALESCE(SUM(pg."valor"), 0);
```

Deve voltar vazio.

### Reverter

1. Reverta o código para a Fase 1B (b).
2. Preferível: restaure o `pg_dump` tirado antes do deploy. O SQL abaixo funciona enquanto não houver caixa por pessoa
   nem mais de um caixa por turno (a contagem volta a ser única por turno e forma). Os valores novos dos enums ficam
   sobrando, sem efeito; turno em `EM_CONFERENCIA` precisa voltar a `ABERTO` ou `FECHADO` antes.

```sql
BEGIN;

UPDATE "TurnoCaixa" SET "status" = 'FECHADO' WHERE "status" = 'EM_CONFERENCIA';  -- decida turno a turno, se houver

ALTER TABLE "TurnoCaixaContagem" DROP CONSTRAINT IF EXISTS "TurnoCaixaContagem_valores_check";
ALTER TABLE "TurnoCaixaContagem" ADD CONSTRAINT "TurnoCaixaContagem_valores_check" CHECK ("esperado" >= 0 AND "contado" >= 0);  -- falha com esperado negativo: restaure o dump
DROP INDEX IF EXISTS "TurnoCaixaContagem_caixaId_forma_key";
DROP INDEX IF EXISTS "TurnoCaixaContagem_turnoId_idx";
CREATE UNIQUE INDEX "TurnoCaixaContagem_turnoId_forma_key" ON "TurnoCaixaContagem"("turnoId", "forma");  -- falha com 2 caixas no turno: restaure o dump
ALTER TABLE "TurnoCaixaContagem" DROP COLUMN IF EXISTS "contadoConferencia";
ALTER TABLE "TurnoCaixaContagem" DROP COLUMN IF EXISTS "caixaId";

ALTER TABLE "TurnoCaixaMovimento" DROP COLUMN IF EXISTS "acimaDoEsperado";
ALTER TABLE "TurnoCaixaMovimento" DROP COLUMN IF EXISTS "caixaId";

-- O troco volta a ser do pedido: soma do troco dos pagamentos.
UPDATE "PdvPedido" pe SET "trocoValor" = t."troco"
FROM (SELECT "pedidoId", SUM("trocoValor") AS "troco" FROM "PdvPagamento" GROUP BY "pedidoId") t
WHERE t."pedidoId" = pe."id";
ALTER TABLE "PdvPagamento" DROP CONSTRAINT IF EXISTS "PdvPagamento_troco_check";
ALTER TABLE "PdvPagamento" DROP COLUMN IF EXISTS "trocoValor";
ALTER TABLE "PdvPagamento" DROP COLUMN IF EXISTS "caixaId";

ALTER TABLE "PdvEvento" DROP COLUMN IF EXISTS "caixaId";

ALTER TABLE "TurnoCaixa" DROP CONSTRAINT IF EXISTS "TurnoCaixa_liberacao_check";
ALTER TABLE "TurnoCaixa" DROP COLUMN IF EXISTS "motivoLiberacao";
ALTER TABLE "TurnoCaixa" DROP COLUMN IF EXISTS "liberadoComDiaAbertoPorId";
ALTER TABLE "TurnoCaixa" DROP COLUMN IF EXISTS "modoCaixa";
ALTER TABLE "PdvConfiguracao" DROP COLUMN IF EXISTS "modoCaixa";
ALTER TABLE "PdvTerminal" DROP COLUMN IF EXISTS "pontoCaixaId";

DROP TRIGGER IF EXISTS "PdvCaixa_sem_delete" ON "PdvCaixa";
DROP TRIGGER IF EXISTS "PdvCaixa_sem_truncate" ON "PdvCaixa";
DROP TABLE IF EXISTS "PdvCaixa";
DROP TABLE IF EXISTS "PdvPontoCaixa";
DROP TYPE IF EXISTS "PdvCaixaStatus";
DROP TYPE IF EXISTS "PdvModoCaixa";

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261213090000_pdv_caixas';

COMMIT;
```

Reverta esta antes da Fase 1B (b).

## Fase 1B (d) — resumo do turno e do dia, rastreabilidade

Migration `20261214090000_pdv_resumo`. Tabelas novas `PdvDestinatarioResumo` e `PdvEnvioResumo`, coluna
`PdvConfiguracao.limiteAlertaDiferenca`, índice `PdvEvento_em_idx` e valor `RESUMO_ENVIADO` no enum `PdvEventoTipo`.
Nada fora do PDV é escrito: o aviso no ERP usa a tabela de notificações que já existe (tipo `ANNOUNCEMENT`).

Antes: `pg_dump` obrigatório. Para desligar sem reverter o banco, basta voltar o código: as tabelas ficam sem uso.

```sql
BEGIN;
DROP INDEX IF EXISTS "PdvEvento_em_idx";
DROP TABLE IF EXISTS "PdvEnvioResumo";
DROP TABLE IF EXISTS "PdvDestinatarioResumo";
ALTER TABLE "PdvConfiguracao" DROP CONSTRAINT IF EXISTS "PdvConfiguracao_limiteAlerta_check";
ALTER TABLE "PdvConfiguracao" DROP COLUMN IF EXISTS "limiteAlertaDiferenca";
DROP TYPE IF EXISTS "PdvEnvioStatus";
DROP TYPE IF EXISTS "PdvResumoTipo";
DROP TYPE IF EXISTS "PdvCanalResumo";
-- Os eventos RESUMO_ENVIADO ficam na trilha (sem exclusão física de histórico).
-- O PostgreSQL não remove valor de enum: 'RESUMO_ENVIADO' continua em "PdvEventoTipo", inofensivo.
-- Recriar o enum sem ele só se for indispensável, e com os eventos desse tipo preservados à parte.
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261214090000_pdv_resumo';
COMMIT;
```

Reverta esta antes da Fase 1B (c).

## Fase 2 (a) — cadastros fiscais (NFC-e), sem emissão

Migration `20261215090000_pdv_fiscal_cadastros`. Tabelas novas `FiscalEmitente`, `FiscalCertificado`, `FiscalProduto`,
`FiscalTributoAproximado` e `PdvCredenciadora`; colunas `PdvPagamento.bandeiraCodigo` e `PdvPagamento.descricaoOutro`;
enums `FiscalAmbiente`, `FiscalCrt` e `TaxaServicoNaNota`; permissão `pdv-fiscal` (ADMIN e GESTAO_COMPLETA FULL,
VISUALIZACAO VIEW). Nenhuma nota é emitida e nada fora do PDV é escrito.

Variáveis novas no servidor: `FISCAL_CHAVE_MESTRA` (32 bytes em base64; cifra certificado, senha e CSC) e
`FISCAL_PRODUCAO_LIBERADA` (só `sim` libera o ambiente de produção). **Guarde a chave mestra fora do servidor**: sem ela,
certificado e CSC gravados não se recuperam (é preciso enviá-los de novo). Trocar a chave pede reenviar os dois.

Antes: `pg_dump` obrigatório. Para desligar sem reverter o banco, basta voltar o código: as tabelas ficam sem uso e o
pagamento continua gravando como antes (as colunas novas aceitam nulo).

```sql
BEGIN;
-- As travas recusam apagar emitente e certificado; os gatilhos saem antes das tabelas.
DROP TRIGGER IF EXISTS "FiscalEmitente_sem_delete" ON "FiscalEmitente";
DROP TRIGGER IF EXISTS "FiscalEmitente_sem_truncate" ON "FiscalEmitente";
DROP TRIGGER IF EXISTS "FiscalCertificado_sem_delete" ON "FiscalCertificado";
DROP TRIGGER IF EXISTS "FiscalCertificado_sem_truncate" ON "FiscalCertificado";
DROP TABLE IF EXISTS "FiscalProduto";
DROP TABLE IF EXISTS "FiscalTributoAproximado";
DROP TABLE IF EXISTS "FiscalCertificado";
DROP TABLE IF EXISTS "FiscalEmitente";
DROP TABLE IF EXISTS "PdvCredenciadora";
-- Os pagamentos guardam a bandeira e o CNPJ da credenciadora em colunas que já existiam; só os códigos novos saem.
ALTER TABLE "PdvPagamento" DROP CONSTRAINT IF EXISTS "PdvPagamento_bandeiraCodigo_formato";
ALTER TABLE "PdvPagamento" DROP COLUMN IF EXISTS "bandeiraCodigo";
ALTER TABLE "PdvPagamento" DROP COLUMN IF EXISTS "descricaoOutro";
DROP TYPE IF EXISTS "FiscalAmbiente";
DROP TYPE IF EXISTS "FiscalCrt";
DROP TYPE IF EXISTS "TaxaServicoNaNota";
DELETE FROM "RoleMenuPermission" WHERE "menuId" = 'pdv-fiscal';
DELETE FROM "UserMenuPermission" WHERE "menuId" = 'pdv-fiscal';
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261215090000_pdv_fiscal_cadastros';
COMMIT;
```

Reverta esta antes da Fase 1B (d). Atenção: `DROP COLUMN "descricaoOutro"` perde a descrição dos pagamentos "outro"
já feitos; se houver algum, exporte antes (`SELECT id, "descricaoOutro" FROM "PdvPagamento" WHERE "descricaoOutro" IS NOT NULL`).

## Fase 2 (b) — motor da NFC-e (montar, chave, QR Code, assinar, validar), sem rede

**Sem migration e sem rota nova.** O motor (`backend/src/modules/fiscal/nfce/`) ainda não é chamado por nenhuma
tela nem rota: quem passa a usá-lo é o PR (c). Reverter é só código:

1. Reverter o commit do PR (b) (ou não mesclar a branch `feat/pdv-fase-2-b`).
2. Saem junto os pacotes `xml-crypto`, `xmllint-wasm` e `node-forge` (`backend/package.json` e `package-lock.json`)
   e os XSD oficiais em `backend/src/modules/fiscal/xsd/PL_010i_v1.02/`.
3. Nada no banco muda; nenhum dado precisa ser exportado.

Atenção: os `.xsd` ficam em `src/` e o `tsc` não os copia para `dist/`. O validador procura em `src/` quando roda
de `dist/` — o Render clona o repositório inteiro, então a pasta existe lá. Se o deploy um dia passar a levar só o
`dist/`, copiar a pasta `xsd/` no build.

## Fase 2 (c) — NFC-e emitida no fechamento da conta

Migrations `20261216090000_pdv_fiscal_notas_enums`, `20261216090100_pdv_fiscal_notas` e `20261216090200_pdv_eventos_nota`.
Tabelas novas `FiscalNumeracao`, `NotaFiscal`, `NotaFiscalEvento` e `FiscalLacuna` (com travas: nota, evento e lacuna não
se apagam; chave, número e XML assinado não se reescrevem); coluna `PdvConfiguracao.emitirNfce` (padrão `false`); enums
`NotaEstado`, `NotaTipoEmissao`, `NotaEventoTipo` e `LacunaMotivo`; valores novos `AGUARDANDO_NOTA` (status do pedido),
`NFCE` (documento) e três tipos de evento da trilha do PDV.

**Desligar sem reverter nada:** em PDV > Fiscal, botão "Desligar emissão" (ou
`UPDATE "PdvConfiguracao" SET "emitirNfce" = false`). A conta volta a fechar sem nota, como antes. Contas que já estão
"esperando a nota" continuam assim até o "Reenviar a nota" resolver.

Variável nova, só para teste local: `FISCAL_SEFAZ_SIMULADA` (`autorizar`, `rejeitar` ou `sem-resposta`). Só funciona em
homologação e fora de `NODE_ENV=production`; **nunca configurar no Render**.

Backups locais tirados antes desta fase (pasta `backups-pdv-local`): `pdv_limpo_antes_fase2c_202612072224.dump`,
`pdv_teste_antes_fase2c_202612072224.dump` e `pdv_limpo_antes_validacao_fase2c_202612072259.dump`.

Reverter o banco (pg_dump antes; **só se nenhuma nota tiver sido autorizada em produção** — nota autorizada é documento
fiscal e o XML tem de ser guardado por 5 anos: exporte `NotaFiscal` inteira antes):

```sql
BEGIN;
-- Contas esperando nota voltam a abertas (o enum não perde o valor, mas nada mais o usa).
UPDATE "PdvPedido" SET "status" = 'ABERTO' WHERE "status" = 'AGUARDANDO_NOTA';
DROP TRIGGER IF EXISTS "NotaFiscal_campos_fixos" ON "NotaFiscal";
DROP TRIGGER IF EXISTS "NotaFiscal_sem_delete" ON "NotaFiscal";
DROP TRIGGER IF EXISTS "NotaFiscal_sem_truncate" ON "NotaFiscal";
DROP TRIGGER IF EXISTS "NotaFiscalEvento_imutavel" ON "NotaFiscalEvento";
DROP TRIGGER IF EXISTS "NotaFiscalEvento_sem_truncate" ON "NotaFiscalEvento";
DROP TRIGGER IF EXISTS "FiscalLacuna_imutavel" ON "FiscalLacuna";
DROP TRIGGER IF EXISTS "FiscalLacuna_sem_truncate" ON "FiscalLacuna";
DROP TRIGGER IF EXISTS "FiscalNumeracao_sem_delete" ON "FiscalNumeracao";
DROP TRIGGER IF EXISTS "FiscalNumeracao_sem_truncate" ON "FiscalNumeracao";
DROP FUNCTION IF EXISTS "nota_fiscal_campos_fixos"();
DROP TABLE IF EXISTS "NotaFiscalEvento";
DROP TABLE IF EXISTS "NotaFiscal";
DROP TABLE IF EXISTS "FiscalLacuna";
DROP TABLE IF EXISTS "FiscalNumeracao";
ALTER TABLE "PdvConfiguracao" DROP COLUMN IF EXISTS "emitirNfce";
DROP TYPE IF EXISTS "NotaEstado";
DROP TYPE IF EXISTS "NotaTipoEmissao";
DROP TYPE IF EXISTS "NotaEventoTipo";
DROP TYPE IF EXISTS "LacunaMotivo";
DELETE FROM "_prisma_migrations" WHERE "migration_name" IN
  ('20261216090000_pdv_fiscal_notas_enums', '20261216090100_pdv_fiscal_notas', '20261216090200_pdv_eventos_nota');
COMMIT;
```

O PostgreSQL não remove valor de enum: `AGUARDANDO_NOTA`, `NFCE` e os três tipos de evento ficam no banco sem uso, o
que não atrapalha o código antigo. Se precisar removê-los mesmo, recriar o tipo (procedimento à parte, com o contador
de dependências em mãos). Reverta esta fase antes da Fase 2 (a).

## Fase A1 (b) — ponte com o ERP, sem migration

Só código: todo acesso do `pdv/` ao ERP (sessão, usuários, permissões, categorias, ficha técnica, insumo, `AuditLog`,
avisos e WhatsApp) passa a ir por `backend/src/modules/pdv/erp/`. O comportamento é o mesmo; nenhum banco muda, nenhuma
variável de ambiente nova. `fiscal/` não foi tocado.

**Reverter:** `git revert` do commit deste PR. Não há SQL a rodar nem backup a restaurar. Reverta este PR antes dos PRs
(c) em diante da A1, se eles já tiverem entrado.

## Fase A1 (c) — tabelas novas do PDV, preenchimento e papéis

Duas migrations aditivas: `20261218090000_pdv_a1_enums` (oito valores novos em `PdvEventoTipo`) e
`20261218090100_pdv_a1_separacao` (tabelas `PdvPessoa`, `PdvPapel`, `PdvPapelPermissao`, `PdvPessoaPermissao`,
`PdvCategoria`, `PdvAuditoria` e `PdvCodigoSenha`, com travas, e o preenchimento delas). Nenhuma tabela que já existia
muda; o `@map` de `PdvSenha.pessoaId`, `PdvProduto.pratoErpId` e `PdvProduto.produtoErpId` só renomeia no código. Nenhum
serviço lê as tabelas novas neste PR. O script `backend/scripts/pdv-a1-papeis.ts --aplicar` grava papéis e ajustes
só nas tabelas novas.

### Reverter

1. Reverter antes o código dos PRs (d) em diante da A1, se já tiverem entrado, e depois o deste PR (`git revert`).
   **Mas manter no `enum PdvEventoTipo` do `schema.prisma` os oito valores novos** (`PESSOA_CRIADA`, `PESSOA_ALTERADA`,
   `PESSOA_DESLIGADA`, `PESSOA_RELIGADA`, `PAPEL_ALTERADO`, `CODIGO_SENHA_GERADO`, `CODIGO_SENHA_USADO`,
   `CODIGO_SENHA_FALHOU`). A partir do (d) o PDV grava eventos com eles; o `PdvEvento` não aceita DELETE, e o Prisma
   sem esses valores falha ao ler a linha ("Value not found in enum"), derrubando a trilha e a rastreabilidade.
2. `pg_dump`. Pessoas, papéis, categorias e códigos criados **depois** desta migration se perdem no passo 4.
3. Antes de apagar, salvar o que não tem cópia em outro lugar:

```sql
-- Ids de pessoa usados que não existem no ERP (rode a união do scripts/pdv-a1-preencher.sql, passo 2, como SELECT).
-- Auditoria do PDV que ainda não foi para o AuditLog:
INSERT INTO "AuditLog" ("id", "userId", "action", "entity", "entityId", "ipAddress", "userAgent", "previousValue", "newValue", "createdAt")
SELECT a."id", a."usuarioErpId", a."acao", a."entidade", a."entidadeId", a."ip", a."navegador", a."antes", a."depois", a."em"
FROM "PdvAuditoria" a
WHERE a."origem" = 'PDV' AND a."copiadaParaErpEm" IS NULL
ON CONFLICT DO NOTHING;
```

4. Numa transação:

```sql
BEGIN;
DROP TABLE IF EXISTS "PdvCodigoSenha";
DROP TABLE IF EXISTS "PdvAuditoria";
DROP TABLE IF EXISTS "PdvPessoaPermissao";
DROP TABLE IF EXISTS "PdvPapelPermissao";
DROP TABLE IF EXISTS "PdvPessoa";
DROP TABLE IF EXISTS "PdvPapel";
DROP TABLE IF EXISTS "PdvCategoria";
DROP FUNCTION IF EXISTS "pdv_auditoria_so_marca_copia"();
DELETE FROM "_prisma_migrations" WHERE "migration_name" IN
  ('20261218090000_pdv_a1_enums', '20261218090100_pdv_a1_separacao');
COMMIT;
```

`DROP TABLE` leva as triggers da própria tabela. A função `pdv_bloquear_alteracao()` é das Fases 1B e 2 e **fica**.
Os oito valores novos de `PdvEventoTipo` ficam no banco (o PostgreSQL não remove valor de enum) e, como dito no passo
1, ficam também no `schema.prisma`; enquanto nenhuma linha os usar, não atrapalham. Para tirá-los do banco, só
restaurando o `pg_dump`. O `AuditLog` e as tabelas antigas não foram alterados, então
não há o que desfazer neles. O script de papéis não precisa de reversão à parte: as linhas dele somem no passo 4.

**Conferência:** `psql -v depois=0 -f backend/scripts/pdv-a1-conferencia.sql` antes de aplicar e `-v depois=1` depois;
as linhas C4 das duas saídas têm de ser iguais (as tabelas antigas não mudaram).
