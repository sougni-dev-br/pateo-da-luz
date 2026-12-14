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

**Reverter, nesta ordem:**

1. **Frontend primeiro.** As telas novas dependem de `GET /pdv/eu`. Sem ele (backend antigo), a rota cai no
   `requireMenuAccess` e os botões do PDV quebram. Reverta o frontend deste PR, gere o build e publique no SiteGround
   (DEPLOY.md) antes de mexer no backend.
2. **Depois o backend:** `git revert` do commit deste PR. Não há SQL a rodar.

Efeitos do revert:

- Quem decide a permissão no `/pdv` volta a ser o ERP (perfil e ajustes do ERP). O que foi mudado na aba "Pessoas e
  papéis" deixa de valer; o que foi mudado nas permissões do ERP enquanto o (d) estava no ar passa a valer.
- **Pessoa desligada só no PDV** (por exemplo, alguém que saiu com a conta do ERP ainda ativa) **volta a ter acesso**,
  porque o ERP volta a decidir. Antes de reverter, desligue essas contas no ERP. Para listar:

```sql
SELECT p."id", p."nome", u."id" AS "contaDoErp" FROM "PdvPessoa" p
JOIN "User" u ON u."id" = p."usuarioErpId"
WHERE p."ativo" = false AND u."isActive" = true;
```

- **Pessoa vinculada durante o (d)** (`origem = 'VINCULO_ERP'`, id diferente da conta) perde o acesso ao PDV pelo
  código antigo, que procura a senha e o histórico pelo id da conta: a senha dela fica no id da pessoa, e ela precisa
  definir outra. O que ela lançou fica no histórico com o id da pessoa, que não existe em `User`: o código antigo
  mostra "Pessoa removida" no lugar do nome. Pessoa **só do PDV** não chega a lançar no (d) (sem senha até o PR (f)).
  Para listar as duas antes de reverter:

```sql
SELECT p."id", p."nome", p."origem" FROM "PdvPessoa" p
LEFT JOIN "User" u ON u."id" = p."id"
WHERE u."id" IS NULL AND p."origem" IN ('PDV', 'VINCULO_ERP');
```

- O `AuditLog` do ERP fica correto nos dois sentidos: desde o (d), `userId` é sempre a conta do ERP da pessoa (null
  para pessoa só do PDV), e o id da pessoa, quando difere, vai em `newValue.pessoaDoPdv`.

Reverta este PR antes do (c), se os dois forem revertidos.

## Fase A1 (e) — trilha própria, espelho de categorias e resumo, sem migration

Só código do backend; as telas não mudam. O que muda:

- toda ação de gestão do PDV grava na `PdvAuditoria` (na transação da ação, quando há uma) e é copiada no `AuditLog`
  do ERP **com o mesmo id** (D-A1-7, D-A1-13). Se a cópia falhar, a ação vale, `copiadaParaErpEm` fica vazio e a
  próxima ação (não leitura) no PDV tenta de novo;
- o PDV lê as categorias só da `PdvCategoria`, espelho das categorias do ERP com o mesmo id: ao abrir os cadastros e
  antes de salvar produto ou modificador, cria a nova, acerta nome, ordem e ativa e desativa a que sumiu do ERP;
- o resumo conta as autoaprovações recusadas na `PdvAuditoria` (o histórico veio do `AuditLog` no preenchimento);
- `scripts/pdv-a1-preencher.sql` ganhou um passo 0, antes do corpo igual ao da migration, para copiar à
  `PdvAuditoria` as linhas gravadas no (d) (conta do ERP em `userId`, pessoa em `newValue.pessoaDoPdv`) e as do fiscal.

**Antes de subir:** rodar de novo `scripts/pdv-a1-preencher.sql` (R-A1-11), com `pg_dump` antes. Sem isso, as
autoaprovações recusadas gravadas entre o (c) e o (e) não entram na contagem do resumo.

**Reverter:** `git revert` do commit deste PR. Não há SQL a rodar e não há tela a publicar. Antes, confira que não
ficou cópia pendente: o código antigo grava direto no `AuditLog` e não copia as linhas que o (e) deixou sem cópia, e
a tela de auditoria do ERP ficaria sem elas.

```sql
SELECT "id", "em", "acao", "entidade", "entidadeId" FROM "PdvAuditoria"
WHERE "origem" = 'PDV' AND "copiadaParaErpEm" IS NULL ORDER BY "em";
```

Se houver linhas, faça uma ação qualquer de gestão no PDV (a cópia roda ao terminar) e confira de novo. Depois do
revert:

- as linhas da `PdvAuditoria` ficam (só inclusão, por trigger) e não atrapalham o código antigo, que não as lê;
- o resumo volta a contar no `AuditLog`, que tem a cópia de tudo o que o (e) gravou;
- as categorias voltam a ser lidas do ERP; a `PdvCategoria` fica como estava.

Reverta este PR antes do (d), se os dois forem revertidos.

## Fase A1 (f) — gestão no aparelho sem o ERP e código de cadastro de senha, sem migration

Backend e telas. O que muda:

- **Gestão no aparelho** (`/pdv-aparelho/gestao`, `pdv.gestao.ts`): quem administra os cadastros do PDV escolhe o
  nome e digita a senha do PDV; nome e senha vão em toda requisição (cabeçalhos `X-Pdv-Gestor` e
  `X-Pdv-Gestor-Senha`) e o servidor confere senha, ativo efetivo, "pdv-cadastros" administrar e a regra da rota a
  cada ação. Abre o turno, mostra o Turno do caixa e os cadastros (sem o fiscal, que muda no (g)). A tela guarda nome
  e senha só em memória e sai sozinha depois de 90 segundos parada ou quando a tela fica oculta;
- **código de cadastro de senha** (§8.4): o gestor gera em Pessoas e papéis (no ERP ou na gestão do aparelho) para
  quem está ativo, ainda sem senha e sem poder de aprovar nem administrar; a pessoa usa na própria entrada da grade do aparelho
  (`POST /pdv-aparelho/codigo-senha`). Grava em `PdvCodigoSenha` (só o hash) e os eventos `CODIGO_SENHA_*`;
  a primeira identificação depois do uso mostra o aviso, e a lista de Pessoas e papéis mostra "senha definida por
  código" até a pessoa trocar; zerar ou definir a senha e desligar a pessoa cancelam o código pendente;
- `pdv.routes.ts` agrupou as rotas de gestão em `registrarGestao` (mesmas rotas e regras no `/pdv`);
  `pareamento.limite.ts` passou a servir também ao código (teto de 5 erros por aparelho em 10 minutos).

**Reverter:** primeiro o frontend (publicar o build anterior), depois `git revert` do commit deste PR no backend. Não
há SQL a rodar. Com o backend antigo e as telas novas, o botão "Gestão" e o cadastro por código só dariam erro.
Depois do revert:

- as senhas definidas por código continuam valendo (ficam na `PdvSenha`, como qualquer outra);
- os códigos ainda não usados deixam de valer (a rota some); as linhas da `PdvCodigoSenha` ficam (o banco recusa
  apagar) e não atrapalham o código antigo, que não as lê;
- quem ficou sem senha volta a defini-la só pelo ERP, em PDV › Turno do caixa.

Reverta este PR antes do (e), se os dois forem revertidos.
## Conta dividida — um cupom fiscal por pessoa

Migrations `20261217090000_pdv_conta_dividida_enums`, `20261217090100_pdv_conta_dividida` e
`20261217090200_pdv_parte_ordem_viva`. Tabelas novas `PdvDivisao`, `PdvParte` e `PdvParteItem` (com travas: parte e
divisão não se apagam; valor e ordem da parte e as frações dos itens não se reescrevem); colunas `parteId` em
`NotaFiscal` e `PdvPagamento`; enums `PdvDivisaoEstado` e `PdvParteStatus`; valores novos `DIVIDIDA` (status do pedido)
e quatro tipos de evento da trilha (`CONTA_DIVIDIDA`, `DIVISAO_DESFEITA`, `DIVISAO_REFEITA`, `PARTE_FECHADA`). O índice
"uma nota viva por conta" passa a valer só para nota sem parte, e entra outro igual por parte.

**Desligar sem reverter nada:** não há chave; quem não usa "Dividir em N" não passa por nada disto. Contas já divididas
e sem pagamento voltam inteiras com "Desfazer a divisão".

Backups locais tirados antes (pasta `backups-pdv-local`): `pdv_limpo_antes_conta_dividida_202612072332.dump` e
`pdv_teste_antes_conta_dividida_202612072332.dump`.

Reverter o código: `git revert` do commit da conta dividida. Se o banco ficar, o código antigo ignora as tabelas novas,
mas **uma conta com status `DIVIDIDA` fica presa** (o código antigo não a mostra nem fecha): resolva antes (feche as
partes ou desfaça a divisão).

Reverter o banco (pg_dump antes; **só se nenhuma parte tiver nota autorizada em produção** — nota autorizada é documento
fiscal: exporte `NotaFiscal` e `PdvParte` inteiras antes; e nenhuma conta pode estar `DIVIDIDA`):

```sql
BEGIN;
-- Pré-condições: as duas contagens têm de dar zero.
-- SELECT count(*) FROM "PdvPedido" WHERE "status" = 'DIVIDIDA';
-- SELECT count(*) FROM "NotaFiscal" WHERE "parteId" IS NOT NULL;
DROP TRIGGER IF EXISTS "NotaFiscal_parte_fixa" ON "NotaFiscal";
DROP FUNCTION IF EXISTS "nota_fiscal_parte_fixa"();
DROP INDEX IF EXISTS "NotaFiscal_uma_viva_por_parte";
DROP INDEX IF EXISTS "NotaFiscal_uma_viva_por_pedido";
CREATE UNIQUE INDEX "NotaFiscal_uma_viva_por_pedido" ON "NotaFiscal" ("pedidoId")
  WHERE "estado" IN ('ENVIADA', 'AUTORIZADA', 'CONTINGENCIA_PENDENTE');
ALTER TABLE "NotaFiscal" DROP COLUMN IF EXISTS "parteId";
-- Pagamentos de parte voltam a ser da conta (o valor e a conta continuam os mesmos).
ALTER TABLE "PdvPagamento" DROP COLUMN IF EXISTS "parteId";
DROP TRIGGER IF EXISTS "PdvParteItem_imutavel" ON "PdvParteItem";
DROP TRIGGER IF EXISTS "PdvParteItem_sem_truncate" ON "PdvParteItem";
DROP TRIGGER IF EXISTS "PdvParte_campos_fixos" ON "PdvParte";
DROP TRIGGER IF EXISTS "PdvParte_sem_delete" ON "PdvParte";
DROP TRIGGER IF EXISTS "PdvParte_sem_truncate" ON "PdvParte";
DROP TRIGGER IF EXISTS "PdvDivisao_sem_delete" ON "PdvDivisao";
DROP TRIGGER IF EXISTS "PdvDivisao_sem_truncate" ON "PdvDivisao";
DROP FUNCTION IF EXISTS "pdv_parte_campos_fixos"();
DROP TABLE IF EXISTS "PdvParteItem";
DROP TABLE IF EXISTS "PdvParte";
DROP TABLE IF EXISTS "PdvDivisao";
DROP TYPE IF EXISTS "PdvParteStatus";
DROP TYPE IF EXISTS "PdvDivisaoEstado";
-- Os valores novos de enum (DIVIDIDA e os quatro eventos) ficam: o PostgreSQL não remove valor de enum, e os eventos
-- já gravados na trilha continuam válidos.
DELETE FROM "_prisma_migrations" WHERE "migration_name" IN
  ('20261217090000_pdv_conta_dividida_enums', '20261217090100_pdv_conta_dividida', '20261217090200_pdv_parte_ordem_viva');
COMMIT;
```

## Mesas de 1 a 100 e cadastro em lote

**O que mudou:** o número da mesa passou a ir de 1 a 100 (antes, até 9999), na tela e no servidor. Entrou a rota
`POST /pdv/cadastros/mesas/lote` (`{ de, ate, capacidade? }`), que cria só as mesas que faltam na faixa e grava uma linha
`PDV_MESAS_CRIADAS_EM_LOTE` na trilha do PDV (`PdvAuditoria`, copiada depois no AuditLog do ERP com o mesmo id). Depois da
junção com a A1, a rota fica em `registrarGestao` e existe também na gestão do aparelho. Em Cadastros do PDV › Mesas, botão "Cadastrar várias".

**Banco:** nenhuma migration. Nada a desfazer no banco.

**Reverter:** `git revert` do commit deste PR. As mesas criadas em lote são mesas comuns e continuam válidas; para tirar
alguma de circulação, desative-a (não há exclusão física).

**Antes de publicar:** conferir que não há mesa acima de 100 (`SELECT numero FROM "PdvMesa" WHERE numero > 100;`). Se houver,
ela não pode mais ser editada pela tela: renumere antes.

## Tela inicial do PDV

**O que mudou:** `/pdv` passou a ser a tela inicial (blocos PDV, Caixa, Cadastros, Pessoas e papéis, Configurações e Fiscal, cada
um conforme a permissão da pessoa do PDV, lida em `GET /pdv/eu`). A venda (turno → terminal → mapa de mesas → conta) foi para `/pdv/vender`. A seção "PDV" do menu abre para
quem tem qualquer permissão do PDV; a nova seção oculta "pdv-vender" exige a permissão "pdv".

**Banco e backend:** nada mudou.

**Reverter:** `git revert` do commit deste PR. Links salvos para `/pdv/vender` deixam de existir e caem na tela de entrada do
ERP; `/pdv` volta a abrir a venda.

## Caixa › Cupons — NFC-e do dia com reimpressão

**O que mudou:** nova aba "Cupons" no Caixa (`/pdv/turno?aba=cupons`). Lista as NFC-e de um dia operacional (uma por conta ou
pessoa; quando a mesma conta teve uma recusada e depois uma autorizada, aparece a autorizada), com número/série, hora, turno,
mesa/comanda, consumidor mascarado (só os 2 últimos dígitos do CPF/CNPJ), valor e situação, mais os totais do dia. O cupom
autorizado pode ser reimpresso.

**Banco:** nada mudou (sem migration). **Backend:** duas rotas só de leitura, `GET /pdv/turno/cupons?dia=` e
`GET /pdv/turno/cupons/:id/danfe`, sob a permissão "pdv-turno" (em `registrarGestao`: também na gestão do aparelho). Nenhuma escrita em nota, pedido, faturamento ou estoque.

**Reverter:** `git revert` do commit deste PR. A aba some e as duas rotas passam a responder 404; nada a desfazer no banco.

## Teclado numérico na tela

**O que mudou:** teclado numérico na tela, para terminal de toque. No mapa de mesas, um painel "Mesa nº" com teclado
abre a mesa pelo número (como tocar nela). No pagamento (conta inteira e cada parte da conta dividida), o teclado
preenche o campo "Valor (R$)"; registrar continua sendo o botão "Registrar…". Abaixo de 900 px de largura o teclado
some (o celular já tem teclado numérico). A atualização automática do mapa deixou de travar os toques nas mesas.

**Banco e backend:** nada mudou.

**Reverter:** `git revert` do commit deste PR. As telas voltam a aceitar só o teclado físico; nada a desfazer no banco.

## Fase A1 (g) — contração e fiscal pela ponte

Uma migration de contração, `20261220090000_pdv_a1_contracao`. Ela não apaga nem altera dados, só troca restrições:

- **K1:** `PdvProduto` perde as FKs para `DishCategory`, `Dish` e `Product`. As colunas `categoriaId`, `dishId` e `productId` ficam, e os nomes delas no banco não mudam.
- **K2:** `PdvProduto.categoriaId` e `PdvModificadorOpcao.categoriaId` passam a ter FK para `PdvCategoria`, com `NOT VALID` seguido de `VALIDATE`.
- **K3:** `FiscalEmitente.companyId` deixa de ser `NOT NULL`. No Prisma, o campo se chama `empresaErpId`.
- **K4:** `PdvSenha.userId` e `PdvIdentificacao.operadorId` passam a ter FK para `PdvPessoa`.
- **K5 (F2):** saem do `schema.prisma` as relações de volta `pdvProdutos` e `pdvProdutosNativos` de `DishCategory`, `Dish` e `Product`. Nenhuma coluna do ERP muda.

O que muda no código:

- `fiscal/` deixa de importar `security/` e de ler `Company`:
  - as empresas vêm de `ponte().empresasAtivas()` e `ponte().empresaAtiva()`;
  - a trilha do fiscal vai para a `PdvAuditoria`, com cópia no `AuditLog`;
  - o teste de fronteira passa a cobrir `fiscal/`.
- O espelho das categorias do ERP **parou**. O PDV cria e altera as próprias categorias (aba Categorias, `POST/PUT /pdv/cadastros/categorias`). Uma categoria nova no cardápio do ERP não aparece mais no PDV.
- A tela fiscal decide os botões por `GET /pdv/eu`.
- Sem ERP, o emitente fica sem empresa.

### Antes de aplicar

1. Fazer o `pg_dump`.
2. Rodar `scripts/pdv-a1-preencher.sql` de novo.
3. Rodar a conferência. D1, D2 e D4 têm de vir vazias, e nenhum produto, modificador, senha ou identificação pode ficar sem a categoria ou a pessoa correspondente no PDV. Se ficar, o `VALIDATE` falha e a migration inteira volta.

### Reverter

1. `pg_dump`.
2. Conferir antes:
   - todo `PdvProduto.categoriaId` precisa existir em `DishCategory`;
   - todo `dishId` precisa existir em `Dish`;
   - todo `productId` precisa existir em `Product`;
   - nenhum `FiscalEmitente.companyId` pode estar vazio.

   Uma categoria criada só no PDV depois da contração impede recolocar a FK do ERP. Liste os produtos dela e decida caso a caso: criar a categoria no ERP com o mesmo id, ou trocar a categoria do produto.

   ```sql
   SELECT p."id", p."codigo", p."categoriaId" FROM "PdvProduto" p WHERE NOT EXISTS (SELECT 1 FROM "DishCategory" c WHERE c."id" = p."categoriaId");
   SELECT count(*) FROM "FiscalEmitente" WHERE "companyId" IS NULL;
   ```

3. Rodar numa transação. Os nomes das restrições são os que a migration criou:

   ```sql
   BEGIN;
   ALTER TABLE "PdvProduto" DROP CONSTRAINT "PdvProduto_categoriaId_fkey";
   ALTER TABLE "PdvModificadorOpcao" DROP CONSTRAINT "PdvModificadorOpcao_categoriaId_fkey";
   ALTER TABLE "PdvSenha" DROP CONSTRAINT "PdvSenha_userId_fkey";
   ALTER TABLE "PdvIdentificacao" DROP CONSTRAINT "PdvIdentificacao_operadorId_fkey";
   ALTER TABLE "PdvProduto" ADD CONSTRAINT "PdvProduto_categoriaId_fkey" FOREIGN KEY ("categoriaId") REFERENCES "DishCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
   ALTER TABLE "PdvProduto" ADD CONSTRAINT "PdvProduto_dishId_fkey" FOREIGN KEY ("dishId") REFERENCES "Dish"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
   ALTER TABLE "PdvProduto" ADD CONSTRAINT "PdvProduto_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
   ALTER TABLE "FiscalEmitente" ALTER COLUMN "companyId" SET NOT NULL;
   DELETE FROM "_prisma_migrations" WHERE "migration_name" LIKE '%\_pdv\_a1\_contracao';
   COMMIT;
   ```

   Este SQL foi usado de verdade em 08/12/2026 nos bancos locais compartilhados (`pdv_limpo` e `pdv_teste`) e deixou as restrições como eram antes da contração.

4. `git revert` do commit deste PR: telas, backend e `schema.prisma`, que volta a declarar as relações com o ERP.
5. Com o código antigo, o espelho das categorias volta a rodar ao abrir os cadastros. As categorias criadas só no PDV continuam na `PdvCategoria`, sem `categoriaErpId`. O espelho não as desativa, porque só mexe nas que têm vínculo com o ERP.

Reverta este PR antes do (f), se os dois forem revertidos.

## Grupos em árvore e código sequencial

Migration `20261221090000_pdv_grupos_codigo`. Vem depois da contração (A1 (g)).

**O que muda no banco**

- A `PdvCategoria` vira o "grupo" da venda e ganha três colunas:
  - `paiId`: o grupo de cima, com FK para a própria tabela;
  - `codigo`: automático, pela sequência `PdvCategoria_codigo_seq`, com índice único;
  - `cor`: opcional, `#RRGGBB`.
- As subcategorias que vieram do cardápio do ERP ficam dentro da categoria de cima. Perdem o prefixo "Pai › " no nome, mas só se o nome ainda for o que a A1 gerou.
- O `PdvProduto.codigo` passa a ser automático, pela sequência `PdvProduto_codigo_seq`. Os produtos que já existiam são renumerados pela ordem de cadastro.
- Cada troca de código fica na trilha, numa linha `PDV_PRODUTO_CODIGO_RENUMERADO` com o código de antes e o de depois.
- O item vendido guarda o código da hora da venda (`codigoVendido`), então venda e nota já emitidas não mudam.

**O que muda nas telas**

- Cadastros: a aba "Categorias" vira "Grupos". O grupo tem grupo de cima, ordem e cor, e o código não se digita.
- Venda: os grupos aparecem como blocos coloridos com páginas. A busca aceita `3*12`, e o Enter com número só lança o código exato.
- O atalho do produto agora precisa ter letra, porque número sozinho é código.

### Antes de aplicar

`pg_dump`.

### Reverter

1. `pg_dump`.
2. Trazer de volta os códigos antigos e tirar as colunas novas, numa transação. Isto vale para produtos e grupos criados depois da migration também:
   - o produto novo fica com o número que recebeu;
   - o grupo novo fica sem grupo de cima;
   - antes de tudo, olhar a primeira consulta abaixo: ela mostra se algum código antigo colide com um código novo.

   ```sql
   -- Colisão: código antigo que hoje pertence a outro produto. Tem de vir vazia; se não vier, decidir caso a caso.
   SELECT a."entidadeId", a."antes"->>'codigo' AS antigo FROM "PdvAuditoria" a
   JOIN "PdvProduto" o ON o."codigo" = a."antes"->>'codigo' AND o."id" <> a."entidadeId"
   WHERE a."acao" = 'PDV_PRODUTO_CODIGO_RENUMERADO';

   BEGIN;
   ALTER TABLE "PdvProduto" ALTER COLUMN "codigo" DROP DEFAULT;
   UPDATE "PdvProduto" p SET "codigo" = '~' || p."id"
   FROM "PdvAuditoria" a WHERE a."acao" = 'PDV_PRODUTO_CODIGO_RENUMERADO' AND a."entidadeId" = p."id";
   UPDATE "PdvProduto" p SET "codigo" = a."antes"->>'codigo'
   FROM "PdvAuditoria" a WHERE a."acao" = 'PDV_PRODUTO_CODIGO_RENUMERADO' AND a."entidadeId" = p."id";
   DROP SEQUENCE "PdvProduto_codigo_seq";
   -- Nome de volta com o caminho, como a A1 gerava (só um nível, como no ERP).
   UPDATE "PdvCategoria" g SET "nome" = p."nome" || ' › ' || g."nome"
   FROM "PdvCategoria" p WHERE p."id" = g."paiId" AND g."categoriaErpId" IS NOT NULL;
   ALTER TABLE "PdvCategoria" DROP CONSTRAINT "PdvCategoria_paiId_fkey";
   ALTER TABLE "PdvCategoria" DROP CONSTRAINT "PdvCategoria_pai_check";
   ALTER TABLE "PdvCategoria" DROP CONSTRAINT "PdvCategoria_cor_check";
   DROP INDEX "PdvCategoria_paiId_idx";
   DROP INDEX "PdvCategoria_codigo_key";
   ALTER TABLE "PdvCategoria" DROP COLUMN "paiId", DROP COLUMN "codigo", DROP COLUMN "cor";
   DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261221090000_pdv_grupos_codigo';
   COMMIT;
   ```

   - O `DROP COLUMN "codigo"` também apaga a sequência `PdvCategoria_codigo_seq`, porque ela pertence à coluna.
   - As linhas da trilha ficam, porque a trilha não se apaga.

3. `git revert` do commit deste PR: telas, backend e `schema.prisma`. O código antigo volta a pedir o código do produto no cadastro e a aceitar atalho só com número.

## Mesas até 999 e preferências do operador

**O que mudou:**
- O número da mesa passou de 1 a 100 para 1 a 999, na tela e no servidor (só validação; o banco nunca teve trava de faixa).
- Cada pessoa do PDV ganhou preferências de tela, guardadas por pessoa e válidas no ERP e em qualquer aparelho onde ela se identificar. A primeira é "Mostrar as mesas livres no mapa": desligada, o mapa mostra só as mesas ocupadas, e a mesa livre continua abrindo pelo número digitado.
- Rotas novas: `GET /pdv/preferencias` e `POST /pdv/preferencias` (`{ mostrarMesasLivres? }`), também em `/pdv-aparelho`. O POST pede a permissão "pdv" de criar, a mesma de abrir mesa. A preferência é só aparência: não vai à trilha e não muda venda, caixa nem permissão.

**Banco:** migration `20261222090000_pdv_preferencias`, que cria a tabela `PdvPreferencias` (chave = pessoa do PDV, chave estrangeira com RESTRICT). Ela só acrescenta; não altera nem renumera nada que já existe.

**Antes de aplicar:** pg_dump do banco.

**Reverter:**

1. Conferir se há mesa acima de 100 (essas mesas não poderiam mais ser editadas pela tela depois de voltar o código):

   ```sql
   SELECT numero FROM "PdvMesa" WHERE numero > 100 ORDER BY numero;
   ```

   Se houver, desative ou renumere essas mesas antes. Elas continuam no banco: não há exclusão física de mesa.

2. Tirar a tabela de preferências (as preferências salvas se perdem; todos voltam ao padrão, que mostra todas as mesas):

   ```sql
   BEGIN;
   DROP TABLE "PdvPreferencias";
   DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261222090000_pdv_preferencias';
   COMMIT;
   ```

3. `git revert` do commit deste PR.

## Atalhos F3 e F9 e conta à esquerda no lançamento

**O que mudou:** na tela da conta (lançamento), a conta e os totais passaram para a esquerda e os produtos (grupos, busca, rascunho) para a direita, como no caixa que a equipe já usa. Entraram duas teclas que valem até dentro do campo de busca:
- **F3** volta ao mapa de mesas. Com item no rascunho, não sai: avisa para lançar ou tirar os itens antes, e o aviso some quando o rascunho esvazia. No painel de pagamento volta à conta, como o Esc. Com uma ação em andamento (pré-conta imprimindo, lançamento), não faz nada.
- **F9** leva à busca de produto e seleciona o que estava digitado. A tecla "/" faz o mesmo e, por isso, também passou a selecionar o texto.

O aviso de erro da conta passou a rolar para a vista quando aparece. No celular nada muda: continuam as abas Produtos e Conta.

**Banco e backend:** nada mudou.

**Reverter:** `git revert` do commit deste PR.

## Fase 2 (d): notas no Caixa (XML, reenviar, pendências)

**O que mudou:** a aba Turno do caixa › Cupons ganhou três coisas:
- **Reenviar** na linha do cupom aguardando a SEFAZ ou recusado (permissão de movimentar o caixa). É o mesmo reenvio da tela da conta: consulta a SEFAZ e, se preciso, gera de novo com o mesmo número. O cupom denegado não tem esse botão: é com o contador.
- **XML** na linha do cupom autorizado, só pelo login do ERP e com a permissão do Fiscal (aprovar, como pede o §8.3 do plano). Cada download fica na trilha (`PDV_NOTA_XML_BAIXADO`), porque o XML traz o CPF/CNPJ inteiro do consumidor.
- **Pendências:** contas (e partes) esperando a nota em outros dias, inclusive a de nota denegada (com botão para abrir o dia), as lacunas registradas da numeração (com o motivo) e, em vermelho, número reservado sem nota e sem motivo, o que não deveria acontecer.

Rotas novas: `GET /pdv/turno/cupons/pendencias`, `POST /pdv/turno/cupons/:id/reenviar` e `GET /pdv/fiscal/notas/:id/xml`. A lista de cupons passou a trazer a chave de acesso.

**Banco:** nenhuma migration. Só leitura, mais a linha da trilha a cada XML baixado.

**Reverter:** `git revert` do commit deste PR. As linhas `PDV_NOTA_XML_BAIXADO` que ficarem na trilha são histórico e permanecem.

## Fase 2 (e): exportação do mês para o contador

**O que mudou:** a tela Fiscal do PDV ganhou a aba **Exportação para o contador**. Ela só aparece para quem tem a permissão do Fiscal de aprovar (§8.3 do plano: o XML traz o CPF/CNPJ inteiro). A pessoa escolhe o mês (vem sugerido o anterior) e baixa `nfce-AAAA-MM.zip` com:
- o XML (`nfeProc`) de cada NFC-e autorizada com emissão no mês, no fuso de Brasília. Fica em `producao/` ou, se for de homologação, em `homologacao-sem-valor-fiscal/`;
- `notas-AAAA-MM.csv`: todas as notas do mês (autorizadas, recusadas, denegadas, canceladas…), com situação, valor, protocolo e motivo. Usa separador ";" e acentos que o Excel abre direto;
- `lacunas-AAAA-MM.csv`: os números pulados registrados no mês, com o motivo.

Rota nova: `GET /pdv/fiscal/exportacao?mes=AAAA-MM`. Cada exportação fica na trilha (`PDV_NOTAS_EXPORTADAS`, com as contagens). O zip é montado pelo próprio sistema (`backend/src/modules/fiscal/zip.ts`), sem pacote novo.

**Banco:** nenhuma migration. Só leitura, mais a linha da trilha a cada exportação.

**Reverter:** `git revert` do commit deste PR. As linhas `PDV_NOTAS_EXPORTADAS` que ficarem na trilha são histórico e permanecem.

## Fase 2 (e): cancelamento da NFC-e e ocorrências fiscais

**O que mudou:**
- Caixa › Cupons ganhou dois botões, só para quem tem o Fiscal de aprovar e só pelo login do ERP:
  - **Cancelar:** aparece nos 30 minutos seguintes à autorização. Pede justificativa (15 a 255 letras, que vai à SEFAZ) e PIN de supervisor, que não pode ser quem pede.
  - **Ocorrência:** aparece depois do prazo e na conta dividida.
- O cancelamento manda o evento 110111 à SEFAZ. O evento é assinado e conferido no esquema oficial `Evento_Canc_PL_v1.01`, guardado em `backend/src/modules/fiscal/xsd/`. O envio acontece fora de qualquer transação do banco.
- Só se a SEFAZ registrar o evento, numa transação só:
  - a nota vira `CANCELADA`, com o protocolo e o XML do cancelamento (`procEventoNFe`);
  - a conta vira `CANCELADO`;
  - os pagamentos de caixa ainda aberto são estornados;
  - se o caixa já tinha sido entregue, o pagamento fica como está e nasce uma ocorrência `CANCELAMENTO_COM_CAIXA_ENTREGUE` para a conferência;
  - a trilha recebe o ajuste `CANCELAMENTO_NOTA` e o evento `NOTA_CANCELADA`.
- Se a SEFAZ recusar ou não responder, nada muda no PDV. Duplicidade (573) se resolve pela consulta da chave.
- Se a SEFAZ registrou e o PDV caiu antes de gravar, a nota guarda o evento registrado. O cancelamento se conclui pela consulta na próxima ação sobre a nota, mesmo depois dos 30 minutos, ou pela rotina em segundo plano que já roda a cada minuto junto com a recuperação das notas. A conclusão fica marcada na trilha como `reconciliado`.
- Depois dos 30 minutos o PDV não cancela. Registra a ocorrência `CANCELAMENTO_FORA_DO_PRAZO`, com motivo e supervisor, para o contador decidir (D-F2-6). Vai para a trilha como `PDV_OCORRENCIA_FISCAL`.
- O zip do mês para o contador passa a levar:
  - o XML de cada nota cancelada mais o XML do cancelamento (`NFCe-<chave>-cancelamento.xml`);
  - as colunas de cancelamento na planilha de notas;
  - a planilha `ocorrencias-AAAA-MM.csv`.
- Rotas novas: `POST /pdv/fiscal/notas/:id/cancelar` e `POST /pdv/fiscal/notas/:id/ocorrencia`. Exigem o Fiscal de aprovar e têm regra igual em `permissoes.ts` e em `menu-permissions.ts`.
- O endereço do serviço de eventos de SP (`/ws/NFeRecepcaoEvento4.asmx`) foi conferido na tabela da sped-nfe. A conferência definitiva é no primeiro envio de homologação.

**Banco:** migration `20261223090000_pdv_fiscal_cancelamento`:
- valores novos de enum: `PdvAjusteTipo.CANCELAMENTO_NOTA` e `PdvEventoTipo.NOTA_CANCELADA`;
- tipo `FiscalOcorrenciaTipo`;
- cinco colunas novas, todas opcionais, na `NotaFiscal`: `canceladaEm`, `protocoloCancelamento`, `xmlCancelamentoGz`, `canceladaPorId` e `cancelamentoSupervisorId`;
- gatilho `NotaFiscal_cancelamento_fixo`: só a nota autorizada vira cancelada, e o cancelamento gravado não se desfaz;
- tabela `FiscalOcorrencia`, só de inclusão (gatilhos com `pdv_bloquear_alteracao`).

E a migration `20261223090100_pdv_fiscal_cancelamento_nao_confirmado`, que só acrescenta o valor `CANCELAMENTO_NAO_CONFIRMADO` ao `FiscalOcorrenciaTipo`. Esse valor é usado quando a SEFAZ responde que registrou o cancelamento e a consulta nunca o confirma: depois de 12 consultas espaçadas (de 1 minuto até 6 horas), a rotina desiste e entrega o caso ao contador, uma vez só.

Ela só acrescenta. Por enquanto foi aplicada apenas nos bancos locais (`pdv_juncao_teste` e `pdv_grupos_dev`).

**Antes de aplicar:** pg_dump do banco.

**Reverter:**

1. Ver se já houve cancelamento ou ocorrência:

   ```sql
   SELECT count(*) FROM "NotaFiscal" WHERE "canceladaEm" IS NOT NULL;
   SELECT count(*) FROM "FiscalOcorrencia";
   ```

   Se algum for maior que zero **em produção**, não apague colunas nem a tabela. O cancelamento já está na SEFAZ e não se desfaz, e esses dados são do contador. Faça só o passo 3: o código antigo ignora as colunas e a tabela a mais.

2. Sem nenhum cancelamento nem ocorrência, para tirar a estrutura:

   ```sql
   BEGIN;
   DROP TRIGGER "NotaFiscal_cancelamento_fixo" ON "NotaFiscal";
   DROP FUNCTION "nota_fiscal_cancelamento_fixo"();
   DROP TABLE "FiscalOcorrencia";
   DROP TYPE "FiscalOcorrenciaTipo";
   ALTER TABLE "NotaFiscal"
     DROP COLUMN "canceladaEm", DROP COLUMN "protocoloCancelamento", DROP COLUMN "xmlCancelamentoGz",
     DROP COLUMN "canceladaPorId", DROP COLUMN "cancelamentoSupervisorId";
   DELETE FROM "_prisma_migrations" WHERE "migration_name" IN ('20261223090000_pdv_fiscal_cancelamento', '20261223090100_pdv_fiscal_cancelamento_nao_confirmado');
   COMMIT;
   ```

   Os valores de enum `CANCELAMENTO_NOTA` e `NOTA_CANCELADA` ficam: o Postgres não remove valor de enum sem recriar o tipo, e sem uso eles não atrapalham. A migration usa `ADD VALUE IF NOT EXISTS` e pode ser reaplicada depois.

3. `git revert` dos commits deste PR. Os XSDs de `Evento_Canc_PL_v1.01` podem ficar: o código antigo não os lê.

## Fase 2 (e): contingência offline da NFC-e

**O que muda:** quando a SEFAZ não responde nem à autorização nem à consulta, a conta fecha com a NFC-e em contingência (tpEmis 9), com o cupom impresso com o aviso "EMITIDA EM CONTINGÊNCIA / Pendente de autorização". Se a tentativa já tinha sido transmitida, ela fica `SUBSTITUIDA` e a contingência leva o próximo número (D-F2-11 revisada em 09/12). A rotina de 60 s transmite as contingências e resolve as tentativas substituídas: a que não chegou vira lacuna; a que passou vira ocorrência para o contador (cancelamento por substituição, 110112, em até 168 h).

**Migrations:** `20261224090000_pdv_fiscal_contingencia_tipos` (valores novos nos enums `NotaEstado`, `PdvEventoTipo` e `FiscalOcorrenciaTipo`) e `20261224090100_pdv_fiscal_contingencia_indices` (índice `NotaFiscal_numero_vivo` passa a incluir `SUBSTITUIDA`; índice novo em `substituiNotaId`).

**Reverter:**

1. Ver se já houve contingência:

   ```sql
   SELECT "estado", count(*) FROM "NotaFiscal" WHERE "tipoEmissao" = 'CONTINGENCIA_OFFLINE' OR "estado" = 'SUBSTITUIDA' GROUP BY 1;
   SELECT "tipo", count(*) FROM "FiscalOcorrencia" WHERE "tipo" IN ('ORIGINAL_AUTORIZADA_NA_CONTINGENCIA', 'CONTINGENCIA_RECUSADA') GROUP BY 1;
   ```

   Se houver `CONTINGENCIA_PENDENTE` **em produção**, não reverta antes de transmitir: o código antigo não transmite contingência e a nota passaria do prazo (fim do dia útil seguinte). Espere a rotina zerar as pendentes e as `SUBSTITUIDA`. Notas e ocorrências já gravadas ficam: são do contador.

2. Sem nenhuma contingência, para voltar o índice ao que era:

   ```sql
   BEGIN;
   DROP INDEX "NotaFiscal_numero_vivo";
   CREATE UNIQUE INDEX "NotaFiscal_numero_vivo" ON "NotaFiscal" ("modelo", "serie", "ambiente", "numero")
     WHERE "estado" IN ('ENVIADA', 'AUTORIZADA', 'CONTINGENCIA_PENDENTE', 'CANCELADA');
   DROP INDEX "NotaFiscal_substituiNotaId_idx";
   DELETE FROM "_prisma_migrations" WHERE "migration_name" IN ('20261224090000_pdv_fiscal_contingencia_tipos', '20261224090100_pdv_fiscal_contingencia_indices');
   COMMIT;
   ```

   Os valores de enum (`SUBSTITUIDA`, `NOTA_CONTINGENCIA`, `ORIGINAL_AUTORIZADA_NA_CONTINGENCIA`, `CONTINGENCIA_RECUSADA`) ficam: o Postgres não remove valor de enum sem recriar o tipo, e sem uso eles não atrapalham. A migration usa `ADD VALUE IF NOT EXISTS` e pode ser reaplicada.

3. `git revert` dos commits deste PR. Sem a contingência, a falta de resposta da SEFAZ volta a deixar a conta "aguardando nota", como antes.

## Venda em tela cheia, só o digitador, e aviso ao vivo

**O que muda:** em `/pdv/vender` a venda ocupa a tela inteira (sem o menu lateral e o topo do ERP). A tela de mesas mostra só o teclado "Mesa nº", mais "Balcão" e "Ver mesas (N abertas)". A grade de mesas e as comandas de balcão abrem em "Ver mesas". Os atalhos (Início, Turno, Cadastros, Fiscal, Sair do terminal) foram para o menu ☰. Saiu o botão Atualizar: o servidor avisa as telas a cada gravação (`GET /pdv/ao-vivo` e `/pdv-aparelho/ao-vivo`, Server-Sent Events). O mapa e a conta aberta são relidos na hora. A releitura de segurança passou de 15 s para 60 s.

**Banco:** nada muda (sem migration).

**Sinais de problema:**
- a tela não muda quando outra pessoa lança. Provavelmente um proxy está segurando o fluxo de eventos; a releitura de 60 s e a volta à janela continuam valendo. A rota manda `X-Accel-Buffering: no` e um comentário a cada 25 s;
- a tela de venda fica por cima de algum diálogo do ERP. A tela usa z-index 90 e os diálogos 100.

**Como reverter:** `git revert` do commit. Não há dado a desfazer. Em várias instâncias do backend, o aviso só chega às telas ligadas à mesma instância que gravou (o canal fica na memória). Hoje é uma instância só, e no servidor da loja também será.
## Comandas de produção e de cancelamento por ambiente

**O que muda:**
- Cadastros do PDV ganham a aba "Ambientes de produção" (Cozinha, Bar…), cada um com a térmica da rede local (IPv4 privado, porta 9100–9109). O botão "Testar impressão" vai direto à impressora.
- Cada produto pode ter "Produção" ligada e um ambiente.
- Lançar o item é enviar: a comanda entra na fila (`PdvImpressao`) na mesma transação e sai logo depois do commit. Uma rotina de 15 s tenta de novo o que falhou.
- Cancelar item já impresso na cozinha é perda e sai a comanda de cancelamento. Se a comanda ainda não tinha saído (térmica fora, sem impressora), o item é retirado dela e fica só cancelado. Uma comanda sem itens fica `DESCARTADA`.
- Item que muda de mesa (transferir item, mudar de mesa, juntar contas): se a comanda já saiu, o ambiente que fez o prato recebe a comanda de transferência "DE … PARA …"; se ainda não saiu, ela é refeita com a mesa de destino.
- A conta mostra a comanda que não saiu, com "Reimprimir". Uma comanda já impressa sai como 2ª via.
- O envio pela rede só liga com `PDV_IMPRESSAO_REDE=1`. O programa da loja (`loja.js`) já assume `1` quando a variável não existe; o ERP na nuvem nunca a define. Em desenvolvimento, `PDV_IMPRESSORA_SIMULADA=<pasta>` grava cada comanda como .txt. Sem nenhuma das duas, a rotina nem roda e o envio falha com aviso na conta.

**Migrations (só criam, nada existente muda de valor):**
- `20261225090000_pdv_producao_impressao`: tabelas `PdvAmbienteProducao` e `PdvImpressao`; colunas `producaoAtiva` e `ambienteProducaoId` em `PdvProduto`.
- `20261225090100_pdv_producao_imprimindo`: valores `IMPRIMINDO` e `DESCARTADA` no enum e coluna `itemIds`.
- `20261225090200_pdv_producao_transferencia`: valor `TRANSFERENCIA` no enum do tipo.

**Reverter:**

1. Desligar sem reverter código: pôr `PDV_IMPRESSAO_REDE=0` no `loja.env` e reiniciar o serviço. Com `NODE_ENV=production` o programa recusa subir assim: desligue então pela opção "Produção" dos produtos. Nada sai na térmica e a conta avisa "não saiu". Para parar também o aviso, desligar "Produção" nos produtos:

   ```sql
   UPDATE "PdvProduto" SET "producaoAtiva" = false WHERE "producaoAtiva";
   ```

2. Reverter de vez: `git revert` dos commits deste PR. Depois, para remover o que as migrations criaram (a fila só tem comandas, nada fiscal nem financeiro):

   ```sql
   BEGIN;
   DROP TABLE "PdvImpressao";
   ALTER TABLE "PdvProduto" DROP CONSTRAINT "PdvProduto_ambienteProducaoId_fkey";
   DROP INDEX "PdvProduto_ambienteProducaoId_idx";
   ALTER TABLE "PdvProduto" DROP COLUMN "ambienteProducaoId", DROP COLUMN "producaoAtiva";
   DROP TABLE "PdvAmbienteProducao";
   DROP TYPE "PdvImpressaoStatus";
   DROP TYPE "PdvImpressaoTipo";
   DELETE FROM "_prisma_migrations" WHERE "migration_name" IN ('20261225090000_pdv_producao_impressao', '20261225090100_pdv_producao_imprimindo', '20261225090200_pdv_producao_transferencia');
   COMMIT;
   ```

   Antes, faça o `pg_dump` (obrigatório em produção). Itens já marcados como `PERDA` continuam perda: o cancelamento aconteceu depois de a comanda sair.

## Cancelamento por substituição (110112)
- **O que é:** `POST /pdv/fiscal/notas/:id/cancelar-substituicao` (pdv-fiscal, aprovar) cancela a nota original que a SEFAZ autorizou sem resposta quando a venda também saiu em contingência. Exige o PIN de um supervisor (outra pessoa). Na tela: Caixa › Cupons, nas pendências, botão "Cancelar a nº N por substituição". Só o Caixa chama; a rotina em segundo plano nunca envia o evento.
- **Migration** `20261226090000_pdv_fiscal_substituicao_cancelamento`: só substitui a função do gatilho `nota_fiscal_cancelamento_fixo` para aceitar a nota SUBSTITUIDA autorizada (com protocolo). Sem tabela nem coluna nova.
- **Desfazer a migration:** recriar a função com a condição antiga (`OLD."estado" <> 'AUTORIZADA'`), do arquivo `20261223090000_pdv_fiscal_cancelamento`. Nota já cancelada por substituição continua cancelada (o evento está na SEFAZ).
- **Desligar sem desfazer:** remover a rota (o botão passa a dar erro) ou não dar "pdv-fiscal aprovar" a ninguém; nada mais envia o evento.

## Cancelamento do cupom de uma parte (conta dividida)
- **O que é:** o mesmo `POST /pdv/fiscal/notas/:id/cancelar` passa a aceitar a nota de uma parte: cancela só ela, a parte volta a aberta com os pagamentos como estão e a conta fechada reabre (só com o turno aberto). Plano: `docs/PDV_CANCELAMENTO_PARTE_PLANO.md`.
- **Sem migration.** Reverter o código basta. Conta que estiver reaberta na hora da reversão continua "dividida" e fecha normalmente pela parte; antes de reverter, feche as partes reabertas (o código antigo não aceita o segundo fechamento da conta).

## Fase A1 (h) — fiscal na gestão do aparelho, sem migration

Backend e telas. O que muda:

- as rotas do fiscal (`/fiscal/...`) passaram para `registrarGestao` em `pdv.routes.ts`. No `/pdv` ficam as mesmas
  rotas, com as mesmas regras. Na gestão do aparelho (`/pdv-aparelho/gestao/fiscal/...`) valem as regras de toda a
  gestão: senha do gestor a cada ação, "pdv-cadastros" administrar e a regra da rota (`pdv-fiscal`: ver, editar no
  cadastro fiscal do produto, administrar no resto);
- o cliente `api/pdvFiscal.ts` usa o mesmo caminho das outras chamadas do PDV: no aparelho, com o gestor, vai para
  `/pdv-aparelho/gestao`. A gestão do aparelho ganhou a aba "Fiscal". Sem ERP, a escolha de empresa some (A1 (g)).

**Reverter:** primeiro o frontend (publicar o build anterior), depois `git revert` do commit deste PR no backend. Não
há SQL a rodar. Com o backend antigo e as telas novas, a aba "Fiscal" da gestão do aparelho só daria 404. O que já
foi salvo pela gestão do aparelho (emitente, certificado, CSC, credenciadoras) fica, e o ERP continua a ler e a
editar como antes.

Reverta este PR antes do (g), se os dois forem revertidos.

## Modos de venda: mesa, comanda numerada e balcão (`20261227090000_pdv_modos_de_venda`)

Só acrescenta colunas em `PdvConfiguracao` e `PdvComanda`, três `CHECK` e um índice único parcial. Para voltar o código,
não é preciso mexer no banco. Para remover também as colunas (antes, feche as comandas numeradas abertas):

```sql
DROP INDEX IF EXISTS "PdvComanda_cartao_aberto";
ALTER TABLE "PdvComanda" DROP CONSTRAINT IF EXISTS "PdvComanda_cartao_sem_mesa", DROP COLUMN IF EXISTS "cartao";
ALTER TABLE "PdvConfiguracao"
  DROP CONSTRAINT IF EXISTS "PdvConfiguracao_algum_modo",
  DROP CONSTRAINT IF EXISTS "PdvConfiguracao_faixa_das_comandas",
  DROP COLUMN IF EXISTS "usaMesas", DROP COLUMN IF EXISTS "usaComandas", DROP COLUMN IF EXISTS "usaBalcao",
  DROP COLUMN IF EXISTS "comandaDe", DROP COLUMN IF EXISTS "comandaAte";
```

## Grupo e setor no item vendido (`20261228090000_pdv_grupo_setor_no_item`)

Só acrescenta o tipo `PdvSetor`, a coluna `PdvCategoria.setor` e as colunas `categoriaId` e `setor` em `PdvItemPedido`.
Para voltar o código, não é preciso mexer no banco; as vendas feitas nesse intervalo ficam sem grupo e setor gravados.
Para remover também as colunas (perde o grupo e o setor já gravados):

```sql
ALTER TABLE "PdvItemPedido"
  DROP CONSTRAINT IF EXISTS "PdvItemPedido_categoriaId_fkey",
  DROP COLUMN IF EXISTS "categoriaId", DROP COLUMN IF EXISTS "setor";
ALTER TABLE "PdvCategoria" DROP COLUMN IF EXISTS "setor";
DROP TYPE IF EXISTS "PdvSetor";
```

## Pessoas informadas (`20261229090000_pdv_pessoas_informadas`)

Só acrescenta a coluna `PdvComanda.pessoasInformadas` (e marca as contas em que alguém mudou o número de pessoas).
Para voltar o código, não é preciso mexer no banco. Para remover a coluna (perde a marca):

```sql
ALTER TABLE "PdvComanda" DROP COLUMN IF EXISTS "pessoasInformadas";
```

## Motivos, cortesia e produto esgotado (`20261230090000_pdv_motivos_cortesia_esgotado`)

Acrescenta a tabela `PdvMotivo` (com 16 motivos iniciais), as colunas `PdvAjusteAuditoria.motivoId`,
`PdvItemPedido.cortesia` e `PdvProduto.esgotadoEm`, e o valor `CORTESIA` em dois enums. Para voltar o código, não é
preciso mexer no banco: as colunas novas têm valor padrão ou aceitam vazio. Só há uma exceção: se alguma cortesia já
tiver sido registrada, o código anterior não conhece o valor `CORTESIA` e falha ao ler o histórico e a trilha dessas
contas; nesse caso, não volte o código sem antes decidir o que fazer com esses registros (a trilha não se apaga).

Para remover o que foi criado (faça `pg_dump` antes; apaga a marca de cortesia, de esgotado e o vínculo com o motivo,
mas o texto do motivo continua em cada ajuste). Os valores `CORTESIA` ficam nos enums: o PostgreSQL não os remove.

```sql
BEGIN;
ALTER TABLE "PdvAjusteAuditoria" DROP COLUMN IF EXISTS "motivoId";
ALTER TABLE "PdvItemPedido" DROP COLUMN IF EXISTS "cortesia";
ALTER TABLE "PdvProduto" DROP COLUMN IF EXISTS "esgotadoEm";
DROP TABLE IF EXISTS "PdvMotivo";
DROP TYPE IF EXISTS "PdvMotivoTipo";
COMMIT;
```

## Maquininhas (`20261231090000_pdv_maquininhas`)

Só acréscimos: a tabela `PdvMaquininha` e a coluna `PdvPagamento.maquininhaId`. Voltar o código para a versão
anterior não exige mexer no banco: o código antigo ignora as duas. Para desligar só o uso, desative as maquininhas no
cadastro; o pagamento volta a perguntar a credenciadora, como antes.

Para desfazer o banco (perde em qual aparelho cada pagamento passou; faça backup antes):

```sql
ALTER TABLE "PdvPagamento" DROP COLUMN "maquininhaId";
DROP TABLE "PdvMaquininha";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261231090000_pdv_maquininhas';
```

## Permissão dos relatórios (`20270101090000_pdv_relatorios_permissao`)

Só alarga a restrição das duas tabelas de permissão para aceitar a chave `pdv-relatorios`; nenhuma linha muda. Voltar o
código não exige mexer no banco: o código antigo ignora as linhas da chave nova.

Para desfazer a restrição, apague antes as permissões já dadas com essa chave (faça `pg_dump` antes):

```sql
BEGIN;
DELETE FROM "PdvPapelPermissao" WHERE "chave" = 'pdv-relatorios';
DELETE FROM "PdvPessoaPermissao" WHERE "chave" = 'pdv-relatorios';
ALTER TABLE "PdvPapelPermissao" DROP CONSTRAINT "PdvPapelPermissao_chave_check";
ALTER TABLE "PdvPapelPermissao" ADD CONSTRAINT "PdvPapelPermissao_chave_check"
  CHECK ("chave" IN ('pdv', 'pdv-turno', 'pdv-supervisao', 'pdv-cadastros', 'pdv-fiscal'));
ALTER TABLE "PdvPessoaPermissao" DROP CONSTRAINT "PdvPessoaPermissao_chave_check";
ALTER TABLE "PdvPessoaPermissao" ADD CONSTRAINT "PdvPessoaPermissao_chave_check"
  CHECK ("chave" IN ('pdv', 'pdv-turno', 'pdv-supervisao', 'pdv-cadastros', 'pdv-fiscal'));
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20270101090000_pdv_relatorios_permissao';
COMMIT;
```

## Correção de pagamento de conta fechada (`20270102090000_pdv_correcao_de_pagamento` e `20270102090100_pdv_motivos_da_correcao`)

A primeira acrescenta o valor `CORRECAO_PAGAMENTO` a três enums (`PdvAjusteTipo`, `PdvEventoTipo`, `PdvMotivoTipo`);
a segunda cadastra quatro motivos desse tipo.

**Atenção ao voltar o código:** mantenha o valor `CORRECAO_PAGAMENTO` nos três enums do `schema.prisma`. Um programa
gerado sem ele falha ao ler os motivos (a tela de venda não abre) e o histórico das contas corrigidas. Mantido o valor,
o banco não precisa de mudança; para a lista de motivos antiga não mostrar um grupo sem nome, desative os quatro:

```sql
UPDATE "PdvMotivo" SET "ativo" = false WHERE "tipo" = 'CORRECAO_PAGAMENTO';
```

O Postgres não remove valor de enum, e as correções já feitas ficam na trilha. Nada é apagado.

## Cancelar e refazer (`20270102100000_pdv_refazer_conta`)

Acrescenta a coluna `PdvPedido.refeitoDeId` (opcional, única) e o valor `CONTA_REFEITA` ao enum `PdvEventoTipo`.
Nada é apagado nem alterado.

**Atenção ao voltar o código:** mantenha `CONTA_REFEITA` no `enum PdvEventoTipo` do `schema.prisma`; sem ele, o histórico
e a trilha das contas refeitas falham ao abrir. A coluna pode ficar: o programa antigo não a lê.

## Configurações do aparelho (`20270103090000_pdv_configuracoes_do_aparelho`)

Acrescenta as colunas `PdvPreferencias.permanecerNaMesa`, `PdvPreferencias.exibirPosicaoNaMesa` (as duas com padrão) e
`PdvItemPedido.posicao` (opcional). Nada é apagado nem alterado: para voltar, basta o código anterior; as colunas podem
ficar, o programa antigo não as lê.

## Ficha na mesa (`20270103100000_pdv_ficha_na_mesa`)

Acrescenta o tipo `PdvFichaNaMesa`, as colunas `PdvConfiguracao.fichaNaMesa` (padrão `NAO`) e `PdvItemPedido.ficha`
(opcional) e **retira** a trava `PdvComanda_cartao_sem_mesa`. Nada é apagado.

Para voltar, basta o código anterior: as colunas podem ficar, e uma comanda que esteja numa mesa aparece como conta da
mesa. Antes de voltar, feche as contas de comanda abertas em mesa. A trava só pode ser recriada se não houver nenhuma
linha com `cartao` e `mesaId` preenchidos.
