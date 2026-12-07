# Módulo PDV — Fase 0: auditoria (somente leitura)

Data: 07/12/2026 (revisada no mesmo dia, ver §1A) · Base auditada: `origin/main` no commit `757451da` (PR #369) · Branch deste documento: `feat/pdv-fase-0`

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

1. **A inutilização de numeração deixou de existir em SP a partir de 01/11/2026.** O Ajuste SINIEF 38/26 incluiu o § 6º na cláusula 16ª do Ajuste SINIEF 19/16, que exclui AC, BA e SP. Os itens 4.3 ("toda quebra gera inutilização") e a Definição de Pronto da Fase 4 do prompt original ("inutilização em homologação"; hoje Fase 2) **não têm como ser cumpridos**. Proposta: controle interno de lacunas, com registro do motivo, e sequência seguindo do próximo número. Ver §6.2.
2. **A autorização assíncrona da NF-e/NFC-e acaba.** Pela NT 2023.002 v1.02, a rejeição 129 para `indSinc=0` vale em produção a partir de 05/04/2027. O motor nasce **só síncrono**.
3. **O cancelamento da NFC-e só pode ser feito em até 30 minutos** após a autorização (cl. 15ª do Ajuste SINIEF 19/16). Isso pesa no fluxo de estorno do PDV.
4. **[Sessão separada]** **O sync do Agile adota e sobrescreve o `RevenueEntry` do Salão do dia sem olhar a origem** (`agile-sync.service.ts:594-616`). Se o PDV nativo gravar uma linha de Salão, o próximo sync do Agile pode tomar essa linha. A consolidação sem duplicidade **exige** uma de duas coisas: uma mudança mínima no sync do Agile, ou um canal separado. A regra 12 proíbe alterar o Agile sem ordem explícita. Ver §5 e §8, decisão D4.
5. **[Sessão separada]** **O código do agente Agile no repositório é mais antigo que o contrato do backend.** Ele não envia `modo_venda`, `hora`, `func_*` nem heartbeat. A versão que roda na máquina do caixa **não está versionada**. É risco para o Plano B da Fase 6.
6. **O IBS/CBS ainda não é rejeitado em produção.** Pela NT 2025.002-RTC v1.60 (04/12/2026), a rejeição 1115 ("grupo IBSCBS não informado") vale em homologação desde 01/07/2026 para CRT 3 e está como "implementação futura" em produção. O destaque é obrigatório pela lei. A validação da SEFAZ é que ainda não barra. O motor vai informar o grupo desde o primeiro dia.
7. **O CRT do restaurante (Simples Nacional ou Regime Normal) não está no ERP.** Ele muda o XML: CSOSN ou CST, a NT 2026.005 e a data da regra UB12-10. É pré-requisito do contador.

## 1A. Revisão de 07/12/2026: decisões após a Fase 0 e nova ordem

> Esta seção prevalece sobre o restante do documento quando houver conflito. Os trechos sobre Agile, faturamento, estoque e maquininha ficam como **registro da auditoria**, não como plano desta trilha.

### Decisões vigentes (do dono do produto)

| Tema | Decisão |
|---|---|
| Prioridade | Criar o PDV e emitir/transmitir NFC-e cumprindo todas as obrigações com a SEFAZ-SP |
| Agile | **Fora desta trilha.** O sync do Agile (antiga D4) vai para uma **sessão separada**. Nesta trilha é proibido ler o Agile para alterá-lo, alterá-lo ou "preparar" qualquer coisa dele (sync, agente, tabelas, cópias) |
| Onde o PDV grava | **Só nas próprias tabelas.** Até a sessão do Agile terminar, o PDV **não** grava no faturamento do dia (`RevenueEntry`), no formulário do Caixa Operacional Diário (`Cash.tsx`), no estoque nem na DRE |
| Maquininha, TEF, Pix integrado, conciliação | **Última fase.** Até lá, o pagamento é lançado à mão no PDV (forma, bandeira, NSU/autorização quando houver) |
| Módulo Cartões | Fora do escopo; não tocar |
| Motor fiscal | Próprio, em TypeScript (xml-crypto 6.x, xmllint-wasm, XSDs oficiais vigentes), **só síncrono** (`indSinc=1`), um documento por envio, com agente local no caixa para contingência offline e impressão |
| Inutilização | Não existe em SP desde 01/11/2026 (Ajuste SINIEF 38/26; NT 2023.002 v1.02). No lugar: **registro interno de lacunas** (`LacunaNumeracao`) |

### Nova ordem das fases

| Fase | Conteúdo | Observação |
|---|---|---|
| 1 | Núcleo do PDV + turno de caixa | Documento não fiscal até a Fase 2 |
| 2 | NFC-e e conformidade SEFAZ-SP | Só com nova ordem do dono do produto; começa por plano + migrations |
| 3 | Offline-first no navegador | |
| 4 | Estoque pela ficha técnica, DRE e painel | Consolidação com o faturamento do dia **só depois** da sessão do Agile |
| 5 | KDS | |
| 6 | Maquininha/TEF, Pix integrado, conciliação de recebíveis | |

### Sai desta trilha (vai para a sessão separada do Agile)

- §5 inteiro: convivência e deduplicação Agile × nativo, Plano B e conciliação diária.
- Achados 4 e 5 do §1, riscos R1 e R2, decisões D4, D5 e D12.
- A gravação do PDV em `RevenueEntry` e no Caixa Operacional Diário.

### Pendências de decisão (P1–P5)

| # | Pendência | Quem decide | Bloqueia |
|---|---|---|---|
| P1 | Regime tributário: Simples Nacional × Regime Normal (CRT). Define CSOSN ou CST, a NT 2026.005 e a data da regra UB12-10 | Dono do produto + contador | **Produção fiscal** (não o desenvolvimento em homologação) |
| P2 | Tratamento fiscal da taxa de serviço de 10% na NFC-e: fora da nota, como item, ou como "outras despesas" (`vOutro`) | Dono do produto + contador | **Produção fiscal** |
| P3 | Eventos corporativos: quando emitir NF-e modelo 55 em vez de NFC-e. A venda que gera crédito de ICMS ao comprador exige NF-e, e, segundo o roteiro de 07/12, desde 14/12/2026 fica vedada NF-e de saída que referencie NFC-e. A emissão já precisa sair no modelo certo | Dono do produto + contador | **Produção fiscal** |
| P4 | Venda por peso: usar? (se sim, integrar a balança) | Dono do produto | Nada; o tipo fica no modelo, desligado |
| P5 | Maquininha: adquirente e modo integrado (ver §7) | Dono do produto | Só a Fase 6 |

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

> A coluna "Fase" usa a numeração do prompt original. A ordem vigente está no §1A: fiscal = Fase 2, estoque/DRE = Fase 4, pagamentos = Fase 6. G7 e G11 (Agile) vão para a sessão separada.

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

## 4. Modelagem proposta (revisada em 07/12/2026)

Prefixo `Pdv` em tudo que colide com nomes já usados no ERP: "Pedido" já é pedido de compra, "Evento" já tem três sentidos. As tabelas novas usam `id cuid`, `createdAt` e `updatedAt`. Toda escrita vinda do cliente leva `clientId String @unique` (UUID gerado no cliente, chave de idempotência). Dinheiro fica em `Decimal(14,2)`. Quantidade e preço unitário usam `Decimal(14,4)`, porque a NFC-e aceita quantidade com 4 casas e preço por kg.

### 4.0 Conferência da 4.1 (Etapa B)

A modelagem de 4.1 entregue no commit `0757c176` foi conferida contra o roteiro revisado. **Resultado: divergências encontradas.** A 4.1 abaixo já vem ajustada e **aguarda aprovação**. Nenhuma migration foi criada.

| Exigência do roteiro | Versão `0757c176` | Situação | Ajuste |
|---|---|---|---|
| TurnoCaixa no Caixa Operacional Diário, 1º/2º turno, fundo de troco, operadores, status | `CaixaTurno` com fundo, status e quem abriu/fechou | Parcial | Renomeado para `TurnoCaixa`. Operadores derivados de `PdvSessao` |
| Contagem por forma de pagamento | `esperado Json` / `contado Json` | **Divergente** | Nova tabela `TurnoCaixaContagem`, uma linha por forma, com esperado, contado e diferença |
| Diferença só sobre vendas do PDV, sem gravar no Caixa Operacional Diário atual | Previa lançar no turno e no `RevenueEntry` (Fase 2) | **Divergente** | `TurnoCaixa` é tabela própria do PDV. O `Cash.tsx` e o `RevenueEntry` não são tocados |
| SessaoPDV ligada a turno ABERTO | `PdvSessao.caixaTurnoId` | OK | Regra "turno ABERTO" validada no serviço |
| Mesa, Comanda | `PdvMesa`, `PdvComanda` | OK | — |
| Pedido com UUID de idempotência | `PdvPedido.clientId` | OK | — |
| ItemPedido com modificadores e observação | `PdvItem` + `PdvItemModificador` | OK | Renomeado para `PdvItemPedido` |
| Pagamento N por pedido | `PdvPagamento` | OK | Forma alinhada aos códigos `tPag` da NFC-e |
| AjusteAuditoria | `PdvAjusteAuditoria` | OK | — |
| TabelaPreco por faixa de horário | `PdvTabelaPreco(+Item)` | OK | — |
| Tipos unitário / por pessoa / faixa / peso (desligado) | `PdvProduto.tipo` | OK | — |
| **Pedido já guarda tudo o que a NFC-e exigirá** | Faltavam CPF/CNPJ do consumidor, acréscimo, rateio por item e a descrição da venda congelada | **Divergente** | Campos adicionados (ver 4.1) |
| Entidades fiscais previstas (NotaFiscal, EventoNotaFiscal, LacunaNumeracao, ConfigEmitente, CadastroFiscalProduto) | `NfceDocumento`, `NfceEvento`, `NfceLacuna`, `FiscalEmitente`, `PdvProdutoFiscal` | Nomes diferentes | Renomeadas. Acrescentadas `TabelaTributoAproximado` (Lei 12.741) e `FaixaNumeracao` |
| Migrations só adicionando tabelas e colunas | Sim | OK | — |
| Nenhuma tabela/coluna do Agile ou do faturamento alterada | A migration da Fase 2 adicionava coluna em `InventoryMovement` e previa linha em `RevenueEntry` | **Divergente** | Movido para a Fase 4, depois da sessão do Agile |

```mermaid
erDiagram
  TurnoCaixa ||--o{ TurnoCaixaContagem : "fecha com"
  TurnoCaixa ||--o{ TurnoCaixaMovimento : "sangria/suprimento"
  TurnoCaixa ||--o{ PdvSessao : "abre"
  PdvTerminal ||--o{ PdvSessao : "usa"
  PdvSessao ||--o{ PdvPedido : "lança"
  PdvMesa ||--o{ PdvComanda : "ocupa"
  PdvComanda ||--o{ PdvPedido : "agrupa"
  PdvPedido ||--o{ PdvItemPedido : "contém"
  PdvItemPedido ||--o{ PdvItemModificador : "tem"
  PdvPedido ||--o{ PdvPagamento : "recebe"
  PdvProduto ||--o{ PdvItemPedido : "vendido como"
  PdvProduto }o--o| Dish : "ficha (opcional)"
  PdvProduto }o--o| Product : "revenda (opcional)"
  PdvTabelaPreco ||--o{ PdvTabelaPrecoItem : "faixas"
  PdvPedido ||--o{ PdvAjusteAuditoria : "ajustes"
  PdvProduto ||--o| CadastroFiscalProduto : "Fase 2"
  PdvPedido ||--o{ NotaFiscal : "Fase 2"
  NotaFiscal ||--o{ EventoNotaFiscal : "Fase 2"
  PdvTerminal ||--o{ FaixaNumeracao : "Fase 2"
```

### 4.1 Fase 1 — núcleo (para aprovação)

| Tabela | Campos principais | Regras |
|---|---|---|
| `TurnoCaixa` | `dataOperacional date`, `numero` (1/2), `status` (ABERTO/FECHADO), `fundoTroco`, `abertoPorId`, `abertoEm`, `fechadoPorId?`, `fechadoEm?`, `observacao?` | Único por `(dataOperacional, numero)`. Fica dentro do "Caixa Operacional Diário" (1º/2º turno), mas é **tabela própria do PDV**: não grava em `RevenueEntry` nem no `Cash.tsx` |
| `TurnoCaixaMovimento` | `turnoId`, `tipo` (SANGRIA/SUPRIMENTO), `valor`, `motivo`, `usuarioId`, `clientId @unique` | **Acréscimo à 4.1 original.** Sem ele, o esperado em dinheiro fica errado quando há retirada. Toda sangria também gera `PdvAjusteAuditoria` |
| `TurnoCaixaContagem` | `turnoId`, `forma`, `esperado`, `contado`, `diferenca` | Única por `(turnoId, forma)`. Esperado = fundo + vendas do PDV naquela forma − troco + suprimento − sangria (dinheiro); nas demais formas, a soma das vendas do PDV |
| `PdvTerminal` | `nome`, `tipo` (CAIXA/GARCOM), `ativo` | A série fiscal entra na Fase 2 (`FaixaNumeracao`) |
| `PdvSessao` | `turnoId`, `terminalId`, `operadorId`, `abertaEm`, `fechadaEm?` | Só abre com o turno ABERTO. Os operadores do turno vêm daqui |
| `PdvMesa` | `numero @unique`, `nome?`, `capacidade?`, `ativa` | O status (livre/ocupada/conta pedida) e o tempo de ocupação são **derivados** das comandas abertas |
| `PdvComanda` | `mesaId?`, `numero`, `status` (ABERTA/CONTA_PEDIDA/FECHADA/CANCELADA), `pessoas`, `abertaEm`, `abertaPorId`, `juntadaEmId?` | Comanda de balcão não tem mesa. A junção aponta para a comanda que absorveu a outra |
| `PdvPedido` | `clientId @unique`, `comandaId`, `sessaoId`, `origem` (`PDV_NATIVO`), `status` (ABERTO/FECHADO/CANCELADO), `dataOperacional`, `turnoId`, `subtotal`, `taxaServicoPercentual`, `taxaServicoValor`, `taxaServicoRemovida`, `descontoTipo?` (PERCENTUAL/VALOR), `descontoInformado?`, `descontoValor`, `acrescimoValor`, `total`, `trocoValor`, `consumidorDocumento?`, `consumidorTipo?` (CPF/CNPJ), `documentoTipo` (NAO_FISCAL na Fase 1), `fechadoEm?`, `fechadoPorId?` | O CPF/CNPJ é validado pelo dígito verificador e guardado só com números. `acrescimoValor` corresponde ao `vOutro` da NFC-e; a taxa de serviço fica separada até a definição P2 |
| `PdvItemPedido` | `clientId @unique`, `pedidoId`, `produtoId`, `codigoVendido`, `descricaoVendida`, `unidade` (UN/KG/PESSOA), `quantidade Decimal(14,4)`, `precoUnitario Decimal(14,4)`, `valorBruto`, `descontoRateado`, `acrescimoRateado`, `taxaServicoRateada`, `observacao?`, `status` (ATIVO/CANCELADO/PERDA), `enviadoProducaoEm?`, `lancadoPorId`, `lancadoEm` | A descrição e o código ficam **congelados na venda**: a nota sai com o que foi vendido, mesmo que o cadastro mude depois. O rateio é calculado no fechamento pelo helper de dinheiro, com o resto de centavos no maior item, e a soma bate exatamente com o total |
| `PdvItemModificador` | `itemId`, `descricao`, `precoAdicional` | O valor entra em `valorBruto` do item |
| `PdvPagamento` | `clientId @unique`, `pedidoId`, `forma`, `valor`, `bandeira?`, `autorizacao?`, `nsu?`, `cnpjCredenciadora?`, `integrado` (false na Fase 1, equivale a `tpIntegra=2`), `pagadorRotulo?`, `status` (APROVADO/CANCELADO), `lancadoPorId` | `forma` segue os códigos `tPag`: DINHEIRO (01), CREDITO (03), DEBITO (04), VALE_ALIMENTACAO (10), VALE_REFEICAO (11), PIX_ESTATICO (20, Pix por chave ou QR fixo sem integração), OUTRO (99). PIX_DINAMICO (17) só na Fase 6. Só dinheiro gera troco |
| `PdvAjusteAuditoria` | `clientId @unique`, `tipo` (DESCONTO, CANCELAMENTO_ITEM, CANCELAMENTO_PEDIDO, ESTORNO_PAGAMENTO, TRANSFERENCIA_ITEM, TRANSFERENCIA_MESA, JUNCAO, REMOCAO_TAXA_SERVICO, SANGRIA, SUPRIMENTO, REABERTURA), `pedidoId?`, `itemId?`, `turnoId?`, `motivo`, `usuarioId`, `supervisorId?`, `valorAntes?`, `valorDepois?`, `detalhe Json?`, `em` | Append-only: o serviço não tem UPDATE nem DELETE. Também grava `AuditLog` |
| `PdvSupervisorPin` | `userId @unique`, `pinHash`, `tentativasFalhas`, `bloqueadoAte?`, `atualizadoEm` | Hash **bcrypt custo 12** (o ERP já usa bcryptjs). PIN de 6 dígitos. Após 5 erros, bloqueio de 15 min. Quem pode autorizar vem da permissão `pdv-supervisao` (ação `approve`), **nunca do cargo** |
| `PdvProduto` | `codigo @unique`, `nome`, `categoriaId` (→ `DishCategory`), `tipo` (UNITARIO/POR_PESSOA/FAIXA_HORARIO/PESO), `dishId?`, `productId?` (CHECK: no máximo um), `precoBase`, `ativo`, `atalho?` | O catálogo aponta para `Dish` ou `Product`, **só leitura**: o PDV não altera fichas nem produtos. O tipo PESO fica bloqueado por configuração (P4) |
| `PdvModificadorOpcao` | `produtoId?`, `categoriaId?`, `descricao`, `precoAdicional`, `ativo` | Modificadores oferecidos no lançamento |
| `PdvTabelaPreco` + `PdvTabelaPrecoItem` | `nome`, `diasSemana Int[]`, `horaInicio`, `horaFim`, `ativa`; item: `produtoId`, `preco` | Resolvida no **instante do lançamento**, no horário de SP. O preço fica congelado no item |
| `PdvConfiguracao` | linha única: `taxaServicoPercentual` (padrão 10), `descontoMaximoSemSupervisor`, `vendaPorPesoAtiva` (false) | Configuração parametrizável |

**Permissões novas** (`menuCatalog`, seed com `ON CONFLICT ("role","menuId") DO NOTHING`):

| menuId | Para quê |
|---|---|
| `pdv` | operar |
| `pdv-supervisao` | desconto acima do limite, cancelamento, estorno, remover taxa, PIN |
| `pdv-turno` | abrir e fechar turno |
| `pdv-cadastros` | produtos, mesas, modificadores, tabelas de preço |

Cada prefixo `/pdv/*` é mapeado em `menuFromRequest`, com teste de 401/403. O catálogo do PDV tem rota própria e enxuta, sem custo, para quem opera não ver dropdown vazio.

**Fora da Fase 1, de propósito:** nada em `RevenueEntry`, `Cash.tsx`, `InventoryMovement`, DRE, Agile ou Cartões. O "Fechar o dia" do Caixa Operacional Diário continua como está.

### 4.2 Fase 2 — fiscal (previsto; migration própria, só com nova ordem)

| Tabela | Conteúdo |
|---|---|
| `ConfigEmitente` | CNPJ, IE, CRT (P1), endereço completo, `ambiente` (padrão HOMOLOGACAO), `cscIdHomologacao/Producao`, `cscCifrado` (AES-256-GCM, chave em variável de ambiente), opções de P2 (taxa de serviço) atrás de configuração, desligadas em produção |
| `CertificadoDigital` | `pfxCifrado`, `senhaCifrada`, `titular`, `validoAte`, `thumbprint`, `ativo`; alerta 30 dias antes do vencimento. A chave privada nunca vai ao navegador |
| `CadastroFiscalProduto` | `produtoId @unique`, `ncm`, `cfop`, `cstIcms` ou `csosn` (conforme P1), `origem`, `cClassTrib`, `cstIbsCbs`, `cest?`, `completo` (derivado). Produto incompleto não vende com nota |
| `TabelaTributoAproximado` | `ncm`, `aliquotaFederal`, `aliquotaEstadual`, `aliquotaMunicipal`, `vigenciaInicio/Fim`, `fonte`, `versao` (Lei 12.741/2012, tabela atualizável) |
| `FaixaNumeracao` | `terminalId`, `modelo` (65), `serie`, `proximoNumero`. A série é exclusiva por emissor (backend e cada agente local têm a sua), então as faixas não colidem. Lock com `SELECT ... FOR UPDATE` |
| `NotaFiscal` | `pedidoId`, `modelo` (65; 55 reservado para P3), `serie`, `numero`, `chave @unique`, `ambiente`, `tpEmis` (1/9), `estado` (RASCUNHO/ASSINADA/ENVIADA/AUTORIZADA/REJEITADA/DENEGADA/CONTINGENCIA_PENDENTE/CANCELADA), `xmlAssinado`, `xmlAutorizado`, `protocolo`, `cStat`, `xMotivo`, `emitidaEm`, `autorizadaEm`, `prazoTransmissaoAte`, `prazoCancelamentoAte`. Único por `(modelo, serie, numero, ambiente)`. Nota rejeitada é corrigida e reenviada **com o mesmo número**; nota de contingência rejeitada é regerada com o mesmo número e série, sem mudar valores, partes nem datas |
| `EventoNotaFiscal` | transições, cancelamento (motivo com o mínimo exigido pelo leiaute), `protocolo`, `xml`, `em`. Append-only |
| `LacunaNumeracao` | `modelo`, `serie`, `numero`, `motivo` (DENEGADA, RESERVADO_NAO_USADO, FALHA_ANTES_DO_ENVIO…), `registradaEm`, `registradaPor`. Registro automático e relatório por período para o contador. **Nenhuma chamada de inutilização** |

Guarda de 5 anos no Postgres (XML em `text`), com backup e exportação zip por período. Ver o risco R8.

### 4.3 Fase 4 em diante (depois da sessão do Agile)

Ficam para a Fase 4 e **dependem do fim da sessão do Agile**:
- `SALE_OUT` e `sourcePdvItemId` em `InventoryMovement`;
- a gravação do PDV no faturamento do dia;
- a DRE;
- o vínculo de pedido com evento (`ReservationEvent`, que depende do merge de Reservas).

## 5. Convivência Agile × PDV nativo — **sessão separada**

Fora desta trilha, por decisão de 07/12/2026. O diagnóstico da auditoria continua valendo como registro e é entrada da sessão do Agile: o sync adota a linha de Salão do dia sem filtrar a origem, e o agente real não está versionado. Nesta trilha nada do Agile é lido para alteração, alterado ou preparado.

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

### 6.2 Consequências para o escopo da Fase 2 (fiscal)

- **Inutilização** sai da Definição de Pronto. Entra **controle interno de lacunas** (`LacunaNumeracao`): todo número reservado e não autorizado é registrado com motivo, e a sequência segue. Até o webservice ser desligado em produção (fev. ou mar. de 2027), não se chama a inutilização, porque a norma já a afasta para SP desde 01/11/2026. É preciso confirmar com o contador.
- **Cancelamento** com prazo parametrizado em 30 min. Fora dele, o PDV bloqueia e orienta (estorno gerencial, e o contador decide sobre nota de devolução).
- **Contingência**: alerta no PDV quando houver nota pendente perto do fim do 1º dia útil seguinte. Precisa de um calendário de dias úteis e feriados de SP. Já existe a regra do 5º dia útil (`regra_quinto_dia_util`), e um helper pode ser compartilhado.

### 6.3 Comparativo dos caminhos do motor (decidido em 07/12/2026: caminho a)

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
- O agente roda como **serviço do Windows** (proposta: `node-windows` ou NSSM; decidir na Fase 2), não como Tarefa Agendada.

## 7. Pagamentos (Fase 6 — referência para a decisão P5)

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

## 8. Decisões

### 8.1 Tomadas em 07/12/2026

| # | Decisão |
|---|---|
| D1 | Motor fiscal próprio em TypeScript (§6.3) |
| D4 | Agile → sessão separada; o PDV grava só nas próprias tabelas |
| D6 | Sem inutilização; registro interno de lacunas |
| D8 | Cartões fora do escopo |
| — | Maquininha, TEF, Pix integrado e conciliação → última fase; pagamento manual até lá |

### 8.2 Pendentes

| # | Pendência | Recomendação |
|---|---|---|
| P1 | Regime tributário (CRT) | Contador. Bloqueia só a produção fiscal |
| P2 | Taxa de serviço na NFC-e | Contador. O motor implementa as variantes atrás de configuração, desligadas em produção |
| P3 | NF-e modelo 55 para eventos corporativos | Contador. O modelo de dados já reserva `modelo=55` |
| P4 | Venda por peso | Tipo no modelo, desligado |
| P5 | Maquininha | Stone Connect 2.0 ou Mercado Pago Point (§7), na Fase 6 |
| D7 | "Receita em DRECategory" | Revisitar na Fase 4 (a DRE soma por canal) |
| D9 | Consumo de evento | Fase 4, depois do merge de Reservas |
| D10 | Menu mobile imediato | Sem animação de mola nas rotas do PDV |

## 9. Plano de migrations (nova ordem)

Todas só adicionam (CREATE TABLE/TYPE/INDEX, ADD COLUMN em tabela nova). Nenhuma toca tabela do Agile, `RevenueEntry`, estoque, DRE ou Cartões. Cada migration só entra com autorização, e com `pg_dump` antes de ir para produção.

| Fase | Migration | Conteúdo |
|---|---|---|
| 1 | `..._pdv_nucleo` | enums do PDV; `TurnoCaixa`, `TurnoCaixaMovimento`, `TurnoCaixaContagem`, `PdvTerminal`, `PdvSessao`, `PdvMesa`, `PdvComanda`, `PdvPedido`, `PdvItemPedido`, `PdvItemModificador`, `PdvModificadorOpcao`, `PdvPagamento`, `PdvAjusteAuditoria`, `PdvSupervisorPin`, `PdvProduto` (CHECK dish/product), `PdvTabelaPreco(+Item)`, `PdvConfiguracao`; seed de permissões `pdv*` |
| 2 | `..._pdv_fiscal` | `ConfigEmitente`, `CertificadoDigital`, `CadastroFiscalProduto`, `TabelaTributoAproximado`, `FaixaNumeracao`, `NotaFiscal`, `EventoNotaFiscal`, `LacunaNumeracao`; permissão `pdv-fiscal` |
| 3 | — | Sem schema novo (o `clientId` já existe desde a Fase 1) |
| 4 | `..._pdv_estoque_dre` | Só depois da sessão do Agile. `ALTER TYPE ... ADD VALUE 'SALE_OUT'` em migration própria; `InventoryMovement.sourcePdvItemId` + índice único parcial |
| 5 | `..._pdv_kds` | `PdvPraca`, roteamento, estado de preparo |
| 6 | `..._pdv_pagamentos` | `PdvTerminalPagamento`, `PixCobranca` |

## 10. Riscos

| # | Risco | Impacto | Mitigação |
|---|---|---|---|
| R1, R2 | Agile (adoção do `RevenueEntry`, agente não versionado) | — | **Sessão separada** |
| R3 | Ligar a baixa por venda muda o saldo de todos os insumos vendidos | CMV e contagens divergentes | Fase 4; chave de configuração; validar com 3 pratos reais |
| R4 | Motor próprio exige acompanhar NTs (cerca de 2 por mês no fim de 2026) | Rejeição em produção | `FISCAL_MANUTENCAO.md`, regressão, homologação como padrão |
| R5 | Stone sem sandbox; parceria incerta | Atraso da Fase 6 | Pagamento manual até lá |
| R6 | Aviso de Local Network Access no Chrome | Contingência e impressão param se negado | Instrução na tela; agente busca tarefas no backend quando online |
| R7 | Render free dorme (60–90 s) | Lentidão no lançamento antes da Fase 3 | Fase 3 offline-first; plano pago antes do uso real |
| R8 | XML de 5 anos no Postgres free | Crescimento do banco | Medir na Fase 2; opção R2/S3 |
| R9 | Rota não mapeada passa no `requireMenuAccess` | Rota do PDV aberta | Teste de 401/403 por prefixo `/pdv/*` |
| R10 | Mesas sem área até Reservas ser mesclado | Retrabalho pequeno | `PdvMesa` independente; área opcional depois |
| R11 | Fim da inutilização com datas divergentes (fev. × mar./2027) | Chamada indevida | Nenhuma chamada de inutilização em nenhum ambiente |
| R12 | Fase 1 roda sem nota: venda real com o PDV nativo antes da Fase 2 seria venda sem documento fiscal | Infração | **PDV nativo não vai para produção antes da Fase 2**; até lá, só homologação e teste local |
| R13 | P1–P3 sem definição | Produção fiscal bloqueada | Desenvolvimento segue em homologação com as variantes parametrizadas |

## 11. Pré-requisitos externos (do dono do produto) — bloqueiam a produção fiscal

- [ ] Credenciamento do estabelecimento para NFC-e na SEFAZ-SP (Portaria SRE 40/2024, art. 2º)
- [ ] CSC/idCSC de homologação e produção ("Gerenciar Cód Segurança" no portal da NFC-e)
- [ ] Certificado A1 e-CNPJ ICP-Brasil válido
- [ ] P1, P2 e P3 definidos com o contador, mais a tabela cClassTrib/CST por produto
- [ ] Computador do caixa disponível para o agente local (Windows, com permissão para instalar serviço)
- [ ] Fonte da tabela de tributos aproximados (Lei 12.741) escolhida

## 12. Próximo passo

**Etapa B parada.** A 4.1 tinha divergências (§4.0) e foi ajustada. Para seguir para a Etapa C (plano da Fase 1 + migration `pdv_nucleo`, que também precisa de autorização), falta aprovar a 4.1 revisada, inclusive os dois acréscimos: `TurnoCaixaMovimento` (sangria e suprimento) e `PdvConfiguracao`.
