# Módulo PDV — Fase 0: auditoria (somente leitura)

Data: 07/12/2026 · Base auditada: `origin/main` no commit `757451da` (PR #369) · Branch deste documento: `feat/pdv-fase-0`

## 0. Como foi feita

- O código foi lido num worktree novo criado a partir de `origin/main`. A única escrita no repositório é este arquivo.
- O banco (local e de produção) **não** foi acessado. Nenhuma migration, nenhum deploy e nenhuma tela foram tocados.
- **Validação visual: não feita, porque não se aplica.** Esta fase não muda nenhuma tela.
- Pesquisa externa: Portal Nacional da NF-e, CONFAZ, portal e legislação da SEFAZ-SP, npm/GitHub e documentação pública das adquirentes, consultados em 07/12/2026. Cada afirmação traz a fonte. O que não foi confirmado em fonte oficial está marcado **não confirmado**.
- Exemplos de nomes, mesas e valores neste documento são fictícios.

## 1. Resumo executivo

| Pergunta | Resposta curta |
|---|---|
| Existe algo de PDV nativo? | **Não.** As vendas do salão chegam só pelo Agile PDV. |
| Existe turno de caixa aberto/fechado? | **Não.** O "Caixa Operacional Diário" (`Cash.tsx`) é um formulário que grava os campos `shift1*`/`shift2*` direto no `RevenueEntry` do dia. Não há entidade de turno, sangria, suprimento nem esperado × contado. |
| Existe baixa de estoque por venda? | **Não.** O estoque só soma compras. A baixa acontece por requisição manual ou movimento manual. A ficha técnica (`DishItem`, ficha dentro de ficha) já permite explodir a venda em insumos. |
| Existe algo fiscal (NCM, CFOP, NFC-e)? | **Não.** Nenhum campo e nenhuma integração. |
| Existe mesa? | **Não na `main`.** O módulo Reservas (PRs #327–#356, não mesclados) traz `ReservationArea`, mas não traz mesa. |
| Existe PIN de supervisor? | **Não.** |
| Dinheiro | `Decimal(14,2)` (custos `Decimal(14,4)`), calculado em `Number`. **Não há helper central de arredondamento**: são ~112 cópias de `Math.round(x*100)/100`. |
| Offline/PWA | **Nada.** Sem service worker, manifest nem IndexedDB. |
| Impressão | Só pelo diálogo de impressão do navegador. Sem ESC/POS. |

### Achados que mudam o que o prompt pede (exigem decisão)

1. **A inutilização de numeração deixou de existir em SP a partir de 01/11/2026.** O Ajuste SINIEF 38/26 incluiu o § 6º na cláusula 16ª do Ajuste SINIEF 19/16, que exclui AC, BA e SP. Os itens 4.3 ("toda quebra gera inutilização") e a Definição de Pronto da Fase 4 ("inutilização em homologação") **não têm como ser cumpridos**. Proposta: controle interno de lacunas, com registro do motivo, e sequência seguindo do próximo número. Ver §6.2.
2. **A autorização assíncrona da NF-e/NFC-e acaba.** Pela NT 2023.002 v1.02, a rejeição 129 para `indSinc=0` vale em produção a partir de 05/04/2027. O motor nasce **só síncrono**.
3. **O cancelamento da NFC-e só pode ser feito em até 30 minutos** após a autorização (cl. 15ª do Ajuste SINIEF 19/16). Isso pesa no fluxo de estorno do PDV.
4. **O sync do Agile adota e sobrescreve o `RevenueEntry` do Salão do dia sem olhar a origem** (`agile-sync.service.ts:594-616`). Se o PDV nativo gravar uma linha de Salão, o próximo sync do Agile pode tomar essa linha. A consolidação sem duplicidade **exige** uma de duas coisas: uma mudança mínima no sync do Agile, ou um canal separado. A regra 12 proíbe alterar o Agile sem ordem explícita. Ver §5 e §8, decisão D4.
5. **O código do agente Agile no repositório é mais antigo que o contrato do backend.** Ele não envia `modo_venda`, `hora`, `func_*` nem heartbeat. A versão que roda na máquina do caixa **não está versionada**. É risco para o Plano B da Fase 6.
6. **O IBS/CBS ainda não é rejeitado em produção.** Pela NT 2025.002-RTC v1.60 (04/12/2026), a rejeição 1115 ("grupo IBSCBS não informado") vale em homologação desde 01/07/2026 para CRT 3 e está como "implementação futura" em produção. O destaque é obrigatório pela lei. A validação da SEFAZ é que ainda não barra. O motor vai informar o grupo desde o primeiro dia.
7. **O CRT do restaurante (Simples Nacional ou Regime Normal) não está no ERP.** Ele muda o XML: CSOSN ou CST, a NT 2026.005 e a data da regra UB12-10. É pré-requisito do contador.

## 2. Mapa do que existe

### 2.1 Cardápio, fichas e custo

| O quê | Onde | Uso no PDV |
|---|---|---|
| `Dish` (prato/ficha) | `schema.prisma:1875` | Item vendável. `salePriceDefault Decimal(10,2)` é o único preço de salão. `menu` vale CARDAPIO (salão) ou DELIVERY. Usa `alsoMenu` para pratos vendidos nos dois. |
| `DishCategory` (2 níveis) | `schema.prisma:1850` | Grade de categorias do lançamento |
| `DishItem` (produto **ou** sub-ficha) | `schema.prisma:1994` | Explosão em insumos para a baixa (Fase 2) |
| Ficha dentro de ficha | `modules/dishes/dish-fichas-de-producao.ts` (`MAX_NIVEIS=3`, `resolverFichas`) | Reaproveitar na baixa |
| CMV% | `modules/dishes/dish-cost.ts:61` `calculateDishCost()` | Margem por item vendido no painel |
| `DishListing` (preço por canal) | `schema.prisma:1963` | Hoje só 99. **Não** é para o salão |
| `Product` (insumo) | `schema.prisma:523` | Bebida de revenda é vendida como insumo (ver `AgileProdutoInsumo`) |
| `AgileProdutoPrato` / `AgileProdutoInsumo` | `schema.prisma:1642/1624` | Tabela de/para código do Agile → prato/insumo. **É a ponte da conciliação Agile × nativo.** |

Não existe: modificadores, adicionais, combos, praça de produção, código de barras/PLU, preço por faixa de horário, preço por pessoa (buffet). O preço do buffet aparece só em `OperationDay.buffetPrice`, que é previsão do painel de eventos.

### 2.2 Estoque

- `InventoryStock` (`:837`) e `InventoryMovement` (`:853`). Os tipos estão em `InventoryMovementType` (`:85`), que **não tem tipo de venda**. As origens são `sourcePurchaseItemId`, `sourceRequisitionId` etc.; **não há origem de venda**.
- `upsertStock()` em `modules/inventory/inventory.routes.ts:380` é **privada**, escrita em SQL cru dentro de um arquivo de 6.624 linhas. A Fase 2 precisa extraí-la para um serviço exportado, sem mudar o comportamento.
- O padrão de idempotência já existe: `InventoryRequisition.clientRequestId @unique` baixa o estoque na mesma transação (`:6235`). **É o modelo para a baixa da venda.**
- Continuidade: `InventorySnapshot.linkedFromSnapshotId`, `cloneFinalAsNextInitial()` (`monthly.service.ts:321`) e `StockCycle` (o ciclo fecha no dia da contagem). A baixa por venda entra como movimento datado e não mexe em snapshots, então a continuidade fica preservada.
- "Estoque nunca baixa" está confirmado nos comentários de `inventory/conferencia.ts:4` e `custo-de-referencia.ts:4`. **Ligar a baixa por venda muda o saldo de todos os insumos vendidos**, e a conferência e o custo de referência partem da premissa contrária. Ver risco R3.

### 2.3 Caixa Operacional Diário, faturamento e DRE

- `Cash.tsx` (562 linhas) tem dois `ShiftCard`, 1º e 2º turno, com os campos `cash/pix/card/ticket/service/tcs`. Os valores vão para `RevenueEntry.shift1*`/`shift2*`. O "Fechar o dia" (`POST /monthly/revenue/daily-close`, `monthly.routes.ts:551`) só confere se o dia tem lançamento de Salão e de Delivery e grava AuditLog. **Nenhum estado é persistido.**
- **Achado:** o menu `cash` não protege nenhuma rota real. `menu-permissions.ts:587` mapeia `/monthly/daily-revenue`, que não existe. O PDV vai criar rotas próprias e mapeá-las.
- `RevenueEntry` (`:1471`) tem **uma linha por dia × canal**, com `sourcePlatform`. O status `CANCELLED` sai da soma. O índice parcial `RevenueEntry_agile_lookup_idx` **não é único**, e a unicidade fica no código.
- A **DRE não usa `DRECategory` para receita**. `calcDRE()` (`dre.routes.ts:254`) soma `RevenueEntry` por `channel`. Um `RevenueEntry` gravado pelo PDV entra na DRE automaticamente. O item "Receitas classificadas em DRECategory" do prompt vira: canal + `sourcePlatform` corretos. Ver D7.
- Travas de período: `assertPeriodWritableForDate` (`cmv-real.service.ts:373`). Toda escrita do PDV no faturamento passa por ela.
- `PaymentMethod` (`:607`) é usado **só em compras e contas a pagar**. As vendas não têm cadastro de forma de pagamento (o Agile manda texto livre).

### 2.4 Cartões, eventos e reservas

- **Cartões** (`modules/cards`) são os **cartões de crédito da empresa para pagar despesas**. Não há nada de adquirente nem de conciliação de vendas. A "integração com Cartões" do prompt precisa ser redefinida. Ver D8.
- **Painel de Eventos** (`modules/events`) serve para prever movimento a partir de eventos vizinhos (`EventSeries/EventEdition/OperationDay`). O faturamento de evento entra por `POST /monthly/revenue/event-group`, no canal `"Eventos / Empreitada"`, e o recebível em `Receivable.sourceType=EVENT`.
- **Reservas & Eventos** (PRs #327–#356, **não mesclados**) traz `Customer`, `ReservationArea` e `ReservationEvent` (evento contratado: casamento, confraternização). O "consumo de evento" do PDV (Fase 2) deve se ligar a `ReservationEvent`, não ao painel de eventos vizinhos. Isso **depende do merge de Reservas**. Ver D9.

### 2.5 Usuários e permissões

- `User.role` (ADMIN, GESTAO_COMPLETA, ESTOQUISTA, VISUALIZACAO), mais `RoleMenuPermission` e `UserMenuPermission`, com as ações `view/create/edit/delete/approve/admin`.
- Fonte única: `menuCatalog` em `modules/security/menu-permissions.ts:14`. O middleware `requireMenuAccess` (`:727`) é aplicado globalmente. **Rota não mapeada em `menuFromRequest` passa sem checagem.** Cada prefixo `/pdv/*` precisa de mapeamento e de teste de 401/403.
- Seed de permissão: migration com `INSERT ... ON CONFLICT ("role","menuId") DO NOTHING` por papel. Exemplo em `migrations/20261014120000_desperdicio/migration.sql:36`.
- Dropdown vazio em silêncio (o bug do perfil ESTOQUISTA): quem opera o PDV não tem acesso a Fichas Técnicas. O catálogo do PDV precisa de rota enxuta própria (id, nome, preço, categoria), **sem custo**. É o mesmo padrão de `LISTAS_DE_APOIO`.
- Não há PIN de supervisor. A proposta está em §4.

### 2.6 Convenções técnicas

| Tema | Convenção encontrada | Regra para o PDV |
|---|---|---|
| Dinheiro | `Decimal(14,2)` no banco, `Number` no código, arredondamento espalhado | Banco em `Decimal(14,2)`. Cálculo no **`Prisma.Decimal`** (decimal.js, que já vem com o Prisma, sem dependência nova). **Um helper único** em `backend/src/shared/dinheiro.ts` (round half-up a 2 casas, soma, rateio com resto distribuído) com um espelho no frontend `frontend/src/lib/dinheiro.ts`, ambos testados com os mesmos casos |
| IDs | Models novos com `@default(cuid())`; antigos com uuid via SQL | `cuid()` no id. **Chave de idempotência separada**: `clientId String @unique` (UUID gerado no cliente) |
| Datas | Servidor em `TZ=UTC`; `createCalendarDate` grava ao meio-dia UTC; não há helper central de fuso | Instantes em `timestamptz`. "Dia operacional" e turno calculados em `America/Sao_Paulo` por um helper único `backend/src/shared/fuso-sp.ts` |
| Exclusão | status + `cancelledAt/By/Reason` | O mesmo. **Nunca DELETE** em venda ou nota |
| Auditoria | `AuditLog` via `auditLog()` (`security-utils.ts:125`), aceita a transação | Usado em tudo. `AjusteAuditoria` é uma tabela própria e estruturada, que também grava `AuditLog` |
| Auth de máquina | `criarTokenDeMaquina` (`integrations/token-de-maquina.middleware.ts:33`): SHA-256 com `timingSafeEqual` | É o padrão do token por terminal do agente fiscal |
| Agente local | `agent-pdv/` (zero deps, Tarefa Agendada) e `agent-keeta/` (com testes e heartbeat) | O agente fiscal segue o `agent-keeta`, mas como **serviço do Windows**, não como tarefa |
| Heartbeat | `AgileAgentHeartbeat`, chave `[sourcePlatform, agenteHost]` | Reaproveitar com `sourcePlatform='PDV_AGENTE_FISCAL'` |

### 2.7 Frontend

- As páginas são registradas no array `sections` (`App.tsx:187`), em `<Routes>` (`:784`) e no `menuCatalog` do backend.
- Menu mobile: gaveta `motion.aside.mobile-drawer` (`App.tsx:628`), ativada abaixo de 900px. Hoje abre com animação de mola. O "abrir na hora" do prompt pede **transição curta ou nenhuma** nas rotas do PDV. Ver D10.
- Design system: `frontend/src/design-system` (Button, Table com `.ds-table-scroll`, Money, TextField…). Os tokens ficam em `styles/tokens/`. `global.css` tem 16,6 mil linhas. **O CSS do PDV vai em arquivos próprios** (`pages/pdv/*.css`).
- Não existe componente de moeda (só `maskMoney`/`moneyToMasked` em `utils/format.ts`) nem um "+ observação" padronizado. O mais próximo do pedido é `Inventory.tsx:3497` (botão com ponto indicador que abre uma linha expansível). **A Fase 1 cria `ObservacaoExpansivel`** no design system, com ícone "+", `aria-expanded` e ponto quando já há texto.
- Impressão: o padrão é `useImpressaoDaRequisicao` (`requisitions/ImpressaoDaRequisicao.tsx:129`), que usa um portal fora da tela, `window.print()` e limpeza em `afterprint`/`matchMedia`. É a base da pré-conta de 80mm.
- Testes: Vitest + Testing Library (387 arquivos), `TZ=America/Sao_Paulo`, `renderComSessao`. Playwright está instalado, mas sem suíte.

## 3. Gaps (o que precisa ser criado)

| # | Gap | Fase |
|---|---|---|
| G1 | Entidade de **turno do Caixa Operacional Diário** (abrir/fechar, operador, fundo de troco, esperado × contado) | 1 (núcleo) e 2 (fechamento) |
| G2 | Mesa, comanda, pedido, item, modificador, pagamento | 1 |
| G3 | Catálogo de venda: preço por tipo (unitário, por pessoa, faixa de horário, peso) e tabela de happy hour | 1 |
| G4 | PIN de supervisor e `AjusteAuditoria` | 1 |
| G5 | Helper único de dinheiro (back e front) e helper único de fuso SP | 1 |
| G6 | Serviço exportado de movimento de estoque, tipo `SALE_OUT` e origem `sourcePdvItemId` | 2 |
| G7 | Gravação no faturamento com origem própria e regra de convivência com o Agile | 2 |
| G8 | PWA: service worker, IndexedDB e outbox | 3 |
| G9 | Cadastro fiscal do produto, emitente, certificado, numeração, NFC-e, agente local | 4 |
| G10 | Terminal de pagamento (integrado/manual), Pix dinâmico | 5 |
| G11 | Praça de produção, KDS, conciliação diária Agile × nativo, versionar o agente Agile real | 6 |

## 4. Modelagem proposta

Nomes em português, no padrão dos módulos recentes (Calendário, Reservas). Prefixo `Pdv` para não colidir com `Reservation*`/`Event*`. Todas as tabelas novas usam `id cuid`, `createdAt` e `updatedAt`. As escritas do cliente levam `clientId @unique`.

```mermaid
erDiagram
  CaixaTurno ||--o{ PdvSessao : "abre"
  PdvTerminal ||--o{ PdvSessao : "usa"
  PdvSessao ||--o{ PdvPedido : "lança"
  PdvMesa ||--o{ PdvComanda : "ocupa"
  PdvComanda ||--o{ PdvPedido : "agrupa"
  PdvPedido ||--o{ PdvItem : "contém"
  PdvItem ||--o{ PdvItemModificador : "tem"
  PdvPedido ||--o{ PdvPagamento : "recebe"
  PdvProduto ||--o{ PdvItem : "vendido como"
  PdvProduto }o--|| Dish : "ficha (opcional)"
  PdvProduto }o--|| Product : "revenda (opcional)"
  PdvProduto ||--o| PdvProdutoFiscal : "fiscal"
  PdvTabelaPreco ||--o{ PdvTabelaPrecoItem : "faixas"
  PdvPedido ||--o{ PdvAjusteAuditoria : "ajustes"
  PdvPedido ||--o| NfceDocumento : "nota"
  NfceDocumento ||--o{ NfceEvento : "transições"
  PdvTerminal ||--o{ NfceFaixaNumeracao : "série"
  PdvItem ||--o{ InventoryMovement : "baixa (Fase 2)"
```

### 4.1 Fase 1 — núcleo

| Tabela | Campos principais | Observações |
|---|---|---|
| `CaixaTurno` | `dataOperacional date`, `turno` (PRIMEIRO/SEGUNDO), `status` (ABERTO/FECHADO), `abertoPor`, `abertoEm`, `fundoTroco`, `fechadoPor`, `fechadoEm`, `esperado Json`, `contado Json`, `diferenca` | Formaliza o **Caixa Operacional Diário** sem mudar a tela atual. Único por `(dataOperacional, turno)`. É o "turno aberto" que a sessão do PDV exige. |
| `PdvTerminal` | `nome`, `tipo` (CAIXA/GARCOM/KDS), `serieNfce`, `tokenHash`, `ativo` | Um registro por caixa ou dispositivo. A série fiscal é por terminal (Fase 4). |
| `PdvSessao` | `caixaTurnoId` (obrigatório), `terminalId`, `operadorId`, `abertaEm`, `fechadaEm` | |
| `PdvMesa` | `numero @unique`, `areaId?` (→ `ReservationArea` quando mesclado), `capacidade`, `ativa` | O status (livre/ocupada/conta pedida) é **derivado** das comandas abertas, não é gravado. |
| `PdvComanda` | `mesaId?`, `numero`, `status` (ABERTA/CONTA_PEDIDA/FECHADA/CANCELADA), `pessoas`, `abertaEm`, `juntadaEmId?` | Comanda avulsa (balcão) não tem mesa. A junção de mesas aponta para a comanda que absorveu. |
| `PdvPedido` | `clientId @unique`, `comandaId`, `sessaoId`, `origem` (PDV_NATIVO/AGILE), `status` (ABERTO/FECHADO/CANCELADO), `subtotal`, `taxaServico`, `taxaServicoRemovida bool`, `desconto`, `total`, `dataOperacional`, `turno`, `eventoId?` | Valores em `Decimal(14,2)`. O campo `origem` existe para a conciliação e para o painel. |
| `PdvItem` | `clientId @unique`, `pedidoId`, `produtoId`, `quantidade Decimal(10,3)`, `precoUnitario`, `total`, `observacao?`, `status` (ATIVO/CANCELADO/PERDA), `enviadoProducaoEm?`, `lancadoPor` | `PERDA` = cancelado depois de ir para a produção. |
| `PdvItemModificador` | `itemId`, `descricao`, `precoAdicional` | |
| `PdvProduto` | `nome`, `categoriaId` (→ `DishCategory`), `tipo` (UNITARIO/POR_PESSOA/FAIXA_HORARIO/PESO), `dishId?` **ou** `productId?` (CHECK: no máximo um), `precoBase`, `ativo`, `atalho?`, `pracaProducao?` | Catálogo de venda. **Não duplica** a ficha: aponta para `Dish` ou `Product`. O tipo PESO fica desligado por configuração. |
| `PdvTabelaPreco` + `PdvTabelaPrecoItem` | dias da semana, `horaInicio`, `horaFim`, `produtoId`, `preco` | Happy hour e buffet por faixa. Resolvido no **instante do lançamento**, em SP. |
| `PdvPagamento` | `clientId @unique`, `pedidoId`, `forma` (DINHEIRO/PIX/DEBITO/CREDITO/VOUCHER/OUTRO), `valor`, `troco`, `modo` (INTEGRADO/MANUAL), `bandeira?`, `nsu?`, `autorizacao?`, `parcelas?`, `status` (PENDENTE/APROVADO/NEGADO/CANCELADO/ESTORNADO), `pagador?` (divisão) | Os campos de adquirente são preenchidos só na Fase 5. Na Fase 1 tudo é MANUAL. |
| `PdvAjusteAuditoria` | `tipo` (DESCONTO/CANCELAMENTO_ITEM/CANCELAMENTO_PEDIDO/ESTORNO/TRANSFERENCIA/JUNCAO/REMOCAO_SERVICO/TROCA_MODO_PAGAMENTO), `pedidoId?`, `itemId?`, `motivo`, `usuarioId`, `supervisorId?`, `valorAntes`, `valorDepois`, `em`, `clientId @unique` | Tabela append-only, sem UPDATE nem DELETE. Também grava `AuditLog`. |
| `PdvSupervisorPin` | `userId @unique`, `pinHash` (bcrypt), `atualizadoEm`, `tentativas`, `bloqueadoAte` | Quem pode autorizar é definido por permissão `pdv-supervisao` (ação `approve`), **nunca por cargo**. |

**Permissões novas** (`menuCatalog`, seed `ON CONFLICT DO NOTHING`): `pdv` (operar), `pdv-supervisao` (desconto, cancelamento, estorno), `pdv-cadastros` (produtos, mesas, tabelas de preço), `pdv-painel`, `pdv-fiscal` (Fase 4), `pdv-kds` (Fase 6). Todas com teste de 401/403 e checagem de que nenhum papel fica com dropdown vazio.

### 4.2 Fase 2 — integrações (só campos e tabelas novos)

- `InventoryMovementType` ganha `SALE_OUT`. `InventoryMovement` ganha `sourcePdvItemId` com **índice único parcial** `(sourcePdvItemId, productId) WHERE isCancelled = false`, para a baixa ser idempotente.
- `RevenueEntry`: **nenhuma coluna nova**. O PDV grava uma linha própria por dia com `channel='Salão'` e `sourcePlatform='PDV_NATIVO'`. Depende da decisão D4.
- `PdvPedido.eventoId` → `ReservationEvent` (D9).

### 4.3 Fase 4 — fiscal

| Tabela | Conteúdo |
|---|---|
| `PdvProdutoFiscal` | `ncm`, `cfop`, `cstIcms` ou `csosn`, `origem`, `cClassTrib`, `cstIbsCbs`, `cest?`, `completo bool` (derivado) |
| `FiscalEmitente` | CNPJ, IE, CRT, endereço, `ambiente` (padrão HOMOLOGACAO), `cscIdHomolog/Producao`, `cscCifrado` (AES-256-GCM, chave fora do banco) |
| `FiscalCertificado` | `pfxCifrado`, `senhaCifrada`, `titular`, `validoAte`, `thumbprint`, `ativo` (no backend; o agente guarda a sua cópia cifrada localmente) |
| `NfceFaixaNumeracao` | `terminalId`, `serie`, `proximoNumero`, `ultimoReservado`. A série é **exclusiva** por emissor (backend = série 1; cada agente local = série própria), por isso faixas não colidem. Lock com `SELECT ... FOR UPDATE` |
| `NfceDocumento` | `pedidoId`, `serie`, `numero`, `chave @unique`, `tpEmis` (1/9), `estado` (RASCUNHO/ASSINADA/ENVIADA/AUTORIZADA/REJEITADA/DENEGADA/CONTINGENCIA_PENDENTE/CANCELADA), `xmlAssinado`, `xmlAutorizado`, `protocolo`, `cStat`, `xMotivo`, `emitidaEm`, `prazoTransmissaoAte` |
| `NfceEvento` | transição de estado, cancelamento, `protocolo`, `xml`, `em` (append-only) |
| `NfceLacuna` | `serie`, `numero`, `motivo`, `registradaPor` (substitui a inutilização; ver §6.2) |

A guarda de 5 anos fica no próprio Postgres (XML em `text`), com exportação zip por período. Ver o risco R8 sobre o tamanho do banco.

## 5. Convivência e deduplicação Agile × PDV nativo

**Fato:** os dois sistemas não compartilham identificador. O Agile usa `nrseqvenda`; o nativo usa `PdvPedido.id`. Não há como casar "a mesma venda" automaticamente entre os dois. Por isso, a regra de deduplicação tem que ser **por exclusividade de origem**, e não por comparação.

Regras propostas, que serão testadas na Fase 2:

1. **Toda venda nasce em um único sistema.** O pedido nativo tem `origem=PDV_NATIVO`. A venda do Agile continua em `AgileSale`/`AgileSaleItem`.
2. **Faturamento (`RevenueEntry`):** uma linha por origem e dia: `sourcePlatform='AGILE_PDV'` (já existe) e `'PDV_NATIVO'` (nova). Faturamento, DRE e Caixa somam as duas. **Para isso funcionar, o sync do Agile precisa parar de adotar a linha `PDV_NATIVO`.** Hoje a busca não filtra `sourcePlatform` (`agile-sync.service.ts:594-605`). A mudança seria uma cláusula: "não adotar linhas com `sourcePlatform='PDV_NATIVO'`". Isso **altera o Agile** e exige ordem explícita do dono do produto (D4). A alternativa sem tocar no Agile está em D4(b).
3. **Estoque:** só o pedido nativo gera `SALE_OUT`. As vendas do Agile continuam sem baixa (o estado atual), a menos que se decida o contrário (D5). Se se decidir baixar também pelo Agile, a chave de idempotência é `AgileSaleItem.(saleId,itemSeq)`, e as duas origens nunca se sobrepõem.
4. **Plano B no mesmo turno:** cada venda existe só no sistema em que foi lançada. Uma mesa aberta no nativo e fechada no Agile seria contada duas vezes. Por isso, o procedimento manda **fechar ou cancelar no nativo** (com motivo "migrada para o Agile" e `AjusteAuditoria`) antes de relançar no Agile.
5. **Conciliação diária (Fase 6):** relatório por dia e turno com totais e formas de pagamento por origem, mais um alerta de "possível duplicidade" para pares nativo × Agile com o mesmo valor total em até 30 min. Os produtos são casados por `AgileProdutoPrato`/`AgileProdutoInsumo`.

## 6. Fiscal

### 6.1 Prazos e versões confirmados (07/12/2026)

| Item | Valor | Fonte |
|---|---|---|
| Fim do SAT em SP | Emissão de CF-e-SAT proibida desde 01/01/2026 | [RC 32314/2025](https://legislacao.fazenda.sp.gov.br/Paginas/RC32314_2025.aspx); Portaria SRE 79/2024 |
| Transmissão da contingência offline | **Até o primeiro dia útil seguinte à emissão** (Ajuste SINIEF 19/16, cl. 11ª, §1º, II, "a"; Portaria SRE 40/2024, art. 6º) | [CONFAZ](https://www.confaz.fazenda.gov.br/legislacao/ajustes/2016/AJ_019_16) · [SRE 40/2024](https://legislacao.fazenda.sp.gov.br/Paginas/Portaria-SRE-40-de-2024.aspx) |
| Cancelamento | **30 minutos** após a autorização (cl. 15ª). Cancelamento por substituição (evento 110112, 168h), usado só quando há nota de contingência para a mesma operação: **não confirmado que SP habilite** | idem |
| Inutilização | **Não se aplica a SP desde 01/11/2026** (Ajuste SINIEF 38/26). O webservice passa a responder 404/rejeição 998. O fim em produção diverge: NT 2023.002 diz 01/02/2027, o portal da SEFAZ-SP diz "até março de 2027" | [CONFAZ](https://www.confaz.fazenda.gov.br/legislacao/ajustes/2016/AJ_019_16) · [SEFAZ-SP](https://portal.fazenda.sp.gov.br/servicos/nfce/Paginas/Sobre.aspx) |
| Autorização | Só síncrona. `indSinc=0` é rejeitado (129) em produção a partir de 05/04/2027 (NT 2023.002 v1.02) | [Notas Técnicas](https://www.nfe.fazenda.gov.br/portal/listaConteudo.aspx?tipoConteudo=04BIflQt1aY=) |
| QR Code | v3 (NT 2025.001) em produção desde 01/09/2025, e **v2 continua aceita**. Adesão de SP à v3 **não confirmada em fonte oficial**. Começar com a **v2 + CSC** | idem |
| URL de consulta SP | Produção `https://www.nfce.fazenda.sp.gov.br/qrcode`; homologação `https://www.homologacao.nfce.fazenda.sp.gov.br/qrcode`; urlChave `https://www.nfce.fazenda.sp.gov.br/NFCeConsultaPublica` | [SEFAZ-SP WebServices](https://portal.fazenda.sp.gov.br/servicos/nfce/Paginas/WebServices.aspx) |
| Webservices | `https://nfce.fazenda.sp.gov.br/ws/NFeAutorizacao4.asmx` (e Consulta, Evento, StatusServico); homologação em `homologacao.nfce.fazenda.sp.gov.br`. Versão SOAP: **não confirmada na página de SP** (o padrão nacional é SOAP 1.2) | idem |
| Layout / XSD | 4.00 · **PL_010i v1.02** (NT 2025.002 v1.60 + NT 2026.011), publicado em 07/12/2026 | [Esquemas XML](https://www.nfe.fazenda.gov.br/portal/listaConteudo.aspx?tipoConteudo=BMPFMBoln3w=) |
| IBS/CBS | NT 2025.002-RTC **v1.60** (04/12/2026). A rejeição 1115 vale em homologação desde 01/07/2026 (CRT 3) e está como "implementação futura" em produção. Há mudanças de schema em produção em 14/12/2026 e regras novas em 22/03/2027 | Notas Técnicas |
| Guarda do XML | Mínimo de 5 anos (art. 202 do RICMS; RC 31869/2025) | [RC 31869/2025](https://legislacao.fazenda.sp.gov.br/Paginas/RC31869_2025.aspx) |

Outras NTs que afetam o motor: 2026.005 (Simples Nacional, que depende do CRT), 2026.006 (split payment), 2026.008, 2026.011 e 2026.001.

### 6.2 Consequências para o escopo da Fase 4

- **Inutilização** sai da Definição de Pronto. Entra **controle interno de lacunas** (`NfceLacuna`): todo número reservado e não autorizado é registrado com motivo, e a sequência segue. Até o webservice ser desligado em produção (fev. ou mar. de 2027), não se chama a inutilização, porque a norma já a afasta para SP desde 01/11/2026. É preciso confirmar com o contador.
- **Cancelamento** com prazo parametrizado em 30 min. Fora dele, o PDV bloqueia e orienta (estorno gerencial, e o contador decide sobre nota de devolução).
- **Contingência**: alerta no PDV quando houver nota pendente perto do fim do 1º dia útil seguinte. Precisa de um calendário de dias úteis e feriados de SP. Já existe a regra do 5º dia útil (`regra_quinto_dia_util`), e um helper pode ser compartilhado.

### 6.3 Comparativo dos caminhos do motor (decisão 6.1 do prompt)

| Critério | (a) Próprio em TS | (b) Libs Node open source | (c) ACBrLib via FFI |
|---|---|---|---|
| IBS/CBS comprovado | Depende só de nós: XSD 010i oficiais versionados | **nfewizard-io**: bloco IBSCBS tipado, ativo (push 03/12/2026), pacote de XSD não confirmado. **node-sped-nfe**: XSD **PL_010b** (defasado), parado desde 05/2026. **@brasil-fiscal/nfe**: declara suporte, repo de 04/2026 | Fórum acompanha a NT. Exposição da v1.60 não confirmada |
| Atualização | Nosso ritmo (~6 NTs relevantes entre out. e dez./2026) | nfewizard ativa; demais com 1–2 mantenedores | Ativa, mas binários só no ACBr Pro |
| Licença | MIT/BSD (xml-crypto MIT, xmllint-wasm MIT, node-forge BSD) | nfewizard **GPL-3.0**; node-sped-nfe ambígua (npm diz MIT, LICENSE diz LGPL-3.0); brasil-fiscal MIT | LGPL-2.1. **Binários pagos** (ACBr Pro; valor **não confirmado**) |
| Linux (Render) + Windows (caixa) | JS + WASM, idêntico nos dois | JS; node-sped-nfe exige `xmllint` instalado | Binário nativo `.so`/`.dll` + INI + OpenSSL; uma falha nativa derruba o processo |
| Testes | Escrevemos com o XML autorizado em homologação como oráculo | nfewizard tem 38 arquivos de teste; demais quase nada | Testes da ACBr não são nossos |
| Risco de abandono | Baixo (não depende de terceiros), mas custo de manutenção alto | Médio a alto | Baixo no projeto, alto no acoplamento |

**Recomendação: (a) motor próprio em TypeScript**, com estes componentes:

- XSD oficiais **PL_010i** versionados em `backend/src/modules/fiscal/xsd/`;
- validação com **xmllint-wasm** (libxml2 em WASM, sem binário). **Não usar** `libxmljs2` (sem manutenção) nem `xsd-schema-validator` (exige Java);
- assinatura com **xml-crypto 6.x, ≥ 6.0.1** (corrige as CVE-2025-29774/29775), RSA-SHA1, transformação enveloped + C14N inclusiva, com o `crypto` nativo para ler o PFX;
- `https` nativo com `pfx`/`passphrase` para o mTLS;
- só autorização síncrona;
- a **nfewizard-io** e a **sped-nfe (PHP)** servem como **referência de leitura**, sem copiar código. A nfewizard é GPL.

O mesmo pacote `fiscal/` roda no backend e no agente local.

### 6.4 Agente local: pontos de arquitetura

- **O Chrome pede permissão ("Local Network Access")** quando um site público fala com um endereço local, inclusive por WebSocket a partir do Chrome/Edge 147. Essa data vem de fornecedores e **não foi confirmada** nas notas oficiais. O caixa aceita uma vez, e o PDV precisa ensinar a reativar.
- O agente local em HTTPS precisa de certificado TLS confiável na rede local. Proposta: uma CA própria instalada só nas máquinas do PDV pelo instalador.
- O desenho é **híbrido**:
  - online, o agente busca impressões e tarefas no backend (conexão de saída), sem depender do navegador;
  - offline, o navegador fala direto com o agente na rede local;
  - os celulares dos garçons também alcançam o agente, se o roteador local estiver de pé.
- O agente roda como **serviço do Windows** (proposta: `node-windows` ou NSSM; decidir na Fase 4), não como Tarefa Agendada.

## 7. Pagamentos (decisão 6.2 do prompt)

| Opção | Integração | Funciona em PDV web sem app Android | Ambiente de teste | Observações |
|---|---|---|---|---|
| **Stone Connect 2.0** (API Pagar.me v5) | Nuvem: pedido por `POST` com o número de série da maquininha; resultado por webhook `charge.paid` | Sim | **Não há sandbox**: o teste é em produção com valor simbólico e estorno | Exige o Programa de Parcerias (aceitação de PDV próprio e custo **não confirmados**). Estorno de pagamento aprovado **não é feito pela API** (só na maquininha ou no portal). O NSU **não aparece** no exemplo do webhook. A regra de split na autorização (fev./2026) pode se aplicar |
| **Mercado Pago Point** (API de Orders) | Nuvem: `POST /v1/orders` com idempotência; cancelamento e estorno pela API | Sim | Contas de teste | Troca de adquirente. Taxas não confirmadas |
| Cielo LIO (remota) | Nuvem (Order Manager) | Sim | Simulador | Cancelamento só na maquininha; continuidade na Smart nova incerta |
| TEF (SiTef, PayGo) | Agente local + pinpad | Só com agente | Após contrato / roteiro de homologação | Contrato, homologação, aviso do Chrome |
| PagBank, Getnet, InfinitePay | SDK/deeplink Android | Não | — | Exigem app Android próprio na maquininha |

**Recomendação:** cartão pelo **Stone Connect 2.0**, mantendo a adquirente atual. **Antes de qualquer código**, perguntar à Stone por escrito:

1. Um PDV próprio é aceito no Programa de Parcerias, e com qual custo?
2. Onde vem o NSU e o motivo de recusa no webhook?
3. A regra de split se aplica?
4. O Pix na maquininha já está liberado?

Alternativa: **Mercado Pago Point**.

**Pix dinâmico:** pela API Pix do **Sicredi** (padrão do Banco Central: `cob` + webhook; exige certificado do portal). Ou pela própria Pagar.me, se o Connect for contratado (sem mTLS, mais simples). Em qualquer caso, o webhook é só um **aviso**: a confirmação vem sempre por `GET /cob/{txid}`, com consulta periódica como reserva enquanto o QR estiver na tela. **Não confirmado** se o Render consegue validar o mTLS do webhook do Sicredi.

O modo **MANUAL** nasce na Fase 1 e continua sendo a contingência do integrado.

## 8. Decisões pendentes (propor, não implementar)

| # | Decisão | Opções | Recomendação |
|---|---|---|---|
| D1 (6.1) | Motor fiscal | (a) próprio TS · (b) libs Node · (c) ACBrLib | **(a)**, ver §6.3 |
| D2 (6.2) | Adquirente/TEF | Stone Connect · Mercado Pago Point · TEF | **Stone Connect 2.0**, condicionado às 4 respostas da Stone; alternativa MP Point |
| D3 (6.3) | Venda por peso | usar / não usar | Deixar o tipo no modelo e desligado. Integração com balança só se o dono pedir |
| **D4** | Convivência no `RevenueEntry` | (a) mudança mínima no sync do Agile para não adotar `PDV_NATIVO` · (b) canal separado `"Salão (PDV)"` sem tocar no Agile (DRE, Faturamento e Análise do Salão passam a mostrar dois canais e precisam somar) · (c) o PDV não grava em `RevenueEntry`, e um job diário consolida o Salão (mais complexo) | **(a)**: uma cláusula, com teste de regressão do sync. **Exige ordem explícita do dono do produto** (regra 12) |
| D5 | Baixa de estoque também das vendas do Agile? | sim / não | Não na Fase 2. Primeiro validar a baixa nativa com 3 pratos reais |
| D6 | Inutilização × controle de lacunas | seguir o prompt (impossível em SP) / lacunas internas | **Lacunas internas**, confirmando com o contador |
| D7 | "Receitas em DRECategory" | criar classificação de receita / manter por canal | Manter por canal + `sourcePlatform` (a DRE já soma por canal) |
| D8 | "Integração com Cartões" | o módulo Cartões é de despesas da empresa | Redefinir como **conciliação de recebíveis da adquirente** em Contas a Receber, em PR próprio |
| D9 | Consumo de evento | ligar a `ReservationEvent` (Reservas, ainda não mesclado) / ao painel de eventos vizinhos | `ReservationEvent`. **Depende do merge de Reservas** |
| D10 | Menu mobile "abre na hora" | tirar a animação de mola só no PDV / em todo o ERP | Só nas rotas do PDV, para não mexer no resto |
| D11 | CRT e tabela cClassTrib | — | Pedir ao contador **antes** da Fase 4 |
| D12 | Agente Agile não versionado | trazer a versão da máquina do caixa para o repo | Fazer antes da Fase 6, só leitura e cópia, com autorização |

## 9. Plano de migrations

Uma migration por fase, todas **aditivas** (CREATE TABLE/ADD COLUMN/CREATE INDEX). Nenhum DROP, nenhum RENAME, nenhuma mudança em tabela do Agile. Cada uma só entra com autorização prévia e `pg_dump` antes de ir para produção.

| Fase | Migration | Conteúdo |
|---|---|---|
| 1 | `2026MMDD_pdv_nucleo` | enums do PDV; `CaixaTurno`, `PdvTerminal`, `PdvSessao`, `PdvMesa`, `PdvComanda`, `PdvPedido`, `PdvItem`, `PdvItemModificador`, `PdvProduto` (CHECK dish xor product), `PdvTabelaPreco(+Item)`, `PdvPagamento`, `PdvAjusteAuditoria`, `PdvSupervisorPin`; seed de permissões `pdv*` com `ON CONFLICT DO NOTHING` |
| 2 | `..._pdv_integracoes` | `ALTER TYPE InventoryMovementType ADD VALUE 'SALE_OUT'` (migration própria, porque o Postgres não usa o valor novo na mesma transação); `InventoryMovement.sourcePdvItemId` + índice único parcial; `PdvPedido.eventoId` (se D9 estiver pronta) |
| 3 | — | Sem schema novo; o `clientId @unique` já vem da Fase 1 |
| 4 | `..._pdv_fiscal` | `PdvProdutoFiscal`, `FiscalEmitente`, `FiscalCertificado`, `NfceFaixaNumeracao`, `NfceDocumento`, `NfceEvento`, `NfceLacuna`; permissão `pdv-fiscal` |
| 5 | `..._pdv_pagamentos` | `PdvTerminalPagamento` (config por terminal e forma), `PixCobranca` (txid, status, payload) |
| 6 | `..._pdv_kds` | `PdvPraca`, roteamento produto → praça, estado de preparo do item |

## 10. Riscos

| # | Risco | Impacto | Mitigação |
|---|---|---|---|
| R1 | Sync do Agile adota a linha do PDV nativo | Faturamento sobrescrito ou duplicado | D4 + teste de regressão do sync com as duas origens no mesmo dia |
| R2 | Agente Agile real fora do Git | Plano B frágil | D12 |
| R3 | Ligar a baixa por venda muda o saldo de todos os insumos vendidos; conferência e custo de referência supõem "estoque nunca baixa" | CMV e contagens divergentes | Ligar por chave de configuração; validar com 3 pratos reais; revisar `conferencia.ts` e `custo-de-referencia.ts` na Fase 2 |
| R4 | Motor fiscal próprio exige acompanhar NTs (cerca de 2 por mês no fim de 2026) | Rejeição em produção | `FISCAL_MANUTENCAO.md`, suíte de regressão, ambiente padrão homologação |
| R5 | Stone sem sandbox; parceria incerta | Atraso da Fase 5 | Modo manual desde a Fase 1; alternativa MP Point |
| R6 | Aviso de Local Network Access no Chrome | Offline e impressão param se negado | Instrução na tela; agente busca tarefas no backend quando online |
| R7 | Backend no plano free do Render dorme (cold start de 60–90 s) | Lançamento lento depois de ocioso; viola a meta de < 100 ms | O PDV é offline-first (o lançamento grava local e sincroniza). Recomenda-se plano pago antes do uso real |
| R8 | XML de 5 anos no Postgres free | Crescimento do banco | Medir na Fase 4; opção de guardar no R2/S3 (o ERP já usa para anexos) |
| R9 | `requireMenuAccess` deixa passar rota não mapeada | Rota do PDV aberta | Teste de 401/403 para cada prefixo `/pdv/*` |
| R10 | Mesa e evento dependem de Reservas não mesclado | Retrabalho | `PdvMesa.areaId` opcional; ligação ao evento só após o merge |
| R11 | Inutilização com data de desligamento divergente (fev. × mar./2027) | Comportamento errado na transição | D6 + confirmação com o contador |

## 11. Pré-requisitos externos (do dono do produto) — bloqueantes da Fase 4

- [ ] Credenciamento do estabelecimento para NFC-e na SEFAZ-SP (Portaria SRE 40/2024, art. 2º)
- [ ] CSC/idCSC de homologação e de produção (portal NFC-e > "Gerenciar Cód Segurança")
- [ ] Certificado A1 e-CNPJ ICP-Brasil válido
- [ ] CRT e tabela de cClassTrib/CST por produto, vindos do contador (D11)
- [ ] Computador do caixa disponível para o agente local (Windows, com permissão de serviço)
- [ ] Fase 5: respostas da Stone (§7) e contratação da API Pix do Sicredi

## 12. Próximo passo

**Parar aqui e aguardar aprovação.** Para começar a Fase 1, preciso de:

1. Aprovação da modelagem do §4.1.
2. Decisão D4, que define como o faturamento nativo convive com o Agile e pode exigir ordem para alterar o sync.
3. Decisão D10.
4. Autorização para a migration `pdv_nucleo`, só local; produção, nunca sem pedido.
