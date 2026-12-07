# PDV — Fase 1: plano e migration `pdv_nucleo` (para autorização)

Data: 07/12/2026 · Branch: `feat/pdv-fase-1` (a partir de `feat/pdv-fase-0`) · Base: modelagem 4.1 aprovada em 07/12/2026 (`docs/AUDITORIA_PDV.md` §4.1)

**Nada foi implementado ainda.** Este documento é o plano e o rascunho da migration. A implementação começa só depois da autorização da migration.

## 1. O que a Fase 1 entrega

Fluxo completo **local**, sem nota fiscal:

1. Abrir o turno com fundo de troco.
2. Escolher a mesa.
3. Lançar itens, com modificador e observação pelo "+".
4. Transferir item ou mesa; juntar mesas.
5. Imprimir a pré-conta.
6. Ajustar a taxa de serviço e aplicar desconto com permissão.
7. Dividir a conta e pagar com formas misturadas e troco.
8. Fechar a conta como "documento não fiscal".
9. Cancelar item com PIN de supervisor.
10. Fechar o turno com contagem e diferença.

O pedido fechado já guarda tudo que a NFC-e vai pedir na Fase 2: itens, quantidades, valores, rateios, acréscimo, formas de pagamento, troco e CPF/CNPJ.

**Fora da Fase 1, de propósito:**
- Nada é gravado em `RevenueEntry`, `Cash.tsx`, `InventoryMovement`/`InventoryStock`, DRE, Agile ou Cartões. O diff final vai comprovar isso (§8).
- Nada fiscal: sem nota, sem certificado.
- Nada offline: isso é a Fase 3. Na Fase 1 o PDV exige conexão.
- Nada de maquininha: todo pagamento é manual.

## 2. Migration `20261210090000_pdv_nucleo`

**Só cria objetos novos.** Nenhuma tabela existente é alterada. As únicas referências a tabelas existentes são FKs de leitura para `User`, `Dish`, `Product` e `DishCategory`, todas com `ON DELETE RESTRICT`. Os IDs são `TEXT` com cuid gerado pelo Prisma (padrão dos módulos recentes). Valores em dinheiro são `DECIMAL(14,2)`; quantidade e preço unitário, `DECIMAL(14,4)`.

### 2.1 Enums

| Enum | Valores |
|---|---|
| `TurnoCaixaStatus` | ABERTO, FECHADO |
| `TurnoCaixaMovimentoTipo` | SANGRIA, SUPRIMENTO |
| `PdvTerminalTipo` | CAIXA, GARCOM |
| `PdvComandaStatus` | ABERTA, CONTA_PEDIDA, FECHADA, CANCELADA |
| `PdvPedidoStatus` | ABERTO, FECHADO, CANCELADO |
| `PdvPedidoOrigem` | PDV_NATIVO (o valor AGILE fica para a Fase 4, se a sessão do Agile decidir) |
| `PdvDocumentoTipo` | NAO_FISCAL (NFCE e NFE entram na Fase 2) |
| `PdvDescontoTipo` | PERCENTUAL, VALOR |
| `PdvConsumidorTipo` | CPF, CNPJ |
| `PdvItemStatus` | ATIVO, CANCELADO, PERDA |
| `PdvUnidade` | UN, KG, PESSOA |
| `PdvProdutoTipo` | UNITARIO, POR_PESSOA, FAIXA_HORARIO, PESO |
| `PdvFormaPagamento` | DINHEIRO, CREDITO, DEBITO, VALE_ALIMENTACAO, VALE_REFEICAO, PIX_ESTATICO, OUTRO |
| `PdvPagamentoStatus` | APROVADO, CANCELADO |
| `PdvAjusteTipo` | DESCONTO, CANCELAMENTO_ITEM, CANCELAMENTO_PEDIDO, ESTORNO_PAGAMENTO, TRANSFERENCIA_ITEM, TRANSFERENCIA_MESA, JUNCAO, REMOCAO_TAXA_SERVICO, SANGRIA, SUPRIMENTO, REABERTURA |

### 2.2 Tabelas (colunas conforme a 4.1 aprovada)

`TurnoCaixa`, `TurnoCaixaMovimento`, `TurnoCaixaContagem`, `PdvTerminal`, `PdvSessao`, `PdvMesa`, `PdvComanda`, `PdvPedido`, `PdvItemPedido`, `PdvItemModificador`, `PdvModificadorOpcao`, `PdvPagamento`, `PdvAjusteAuditoria`, `PdvSupervisorPin`, `PdvProduto`, `PdvTabelaPreco`, `PdvTabelaPrecoItem`, `PdvConfiguracao`.

### 2.3 Regras garantidas pelo banco

| Regra | Como |
|---|---|
| Um turno por data e número (1º/2º) | `UNIQUE ("dataOperacional","numero")` |
| No máximo um turno ABERTO de cada vez | Índice único parcial `ON "TurnoCaixa" ((true)) WHERE "status"='ABERTO'` |
| Uma sessão aberta por terminal | Índice único parcial `("terminalId") WHERE "fechadaEm" IS NULL` |
| Uma contagem por forma no turno | `UNIQUE ("turnoId","forma")` |
| Idempotência | `UNIQUE ("clientId")` em `PdvPedido`, `PdvItemPedido`, `PdvPagamento`, `PdvAjusteAuditoria`, `TurnoCaixaMovimento` |
| Um pedido aberto por comanda | Índice único parcial `("comandaId") WHERE "status"='ABERTO'` |
| Produto aponta para ficha **ou** insumo, nunca os dois | `CHECK (NOT ("dishId" IS NOT NULL AND "productId" IS NOT NULL))` |
| Valores não negativos | `CHECK` em quantidade, preços, desconto, acréscimo, taxa, valor do pagamento, troco e fundo de troco |
| Configuração em linha única | `PdvConfiguracao.id` fixo `'unica'` com `CHECK ("id"='unica')` |
| Número de mesa único | `UNIQUE ("numero")` em `PdvMesa` |
| Código de produto único | `UNIQUE ("codigo")` em `PdvProduto` |

Índices de consulta: `PdvPedido(dataOperacional)`, `PdvPedido(turnoId)`, `PdvItemPedido(pedidoId)`, `PdvPagamento(pedidoId)`, `PdvAjusteAuditoria(pedidoId)`, `PdvAjusteAuditoria(em)`, `PdvComanda(mesaId, status)`.

### 2.4 Seeds dentro da migration (idempotentes)

- `PdvConfiguracao`: linha `'unica'` com taxa de serviço 10%, `descontoMaximoSemSupervisor` = 0 (todo desconto pede supervisor até alguém mudar) e `vendaPorPesoAtiva` = false. Usa `ON CONFLICT DO NOTHING`.
- **Nenhuma mesa, produto ou terminal é criado.** Quem usa o sistema cadastra pela tela.
- Permissões, com `INSERT ... ON CONFLICT ("role","menuId") DO NOTHING`:

| menuId | ADMIN | GESTAO_COMPLETA | VISUALIZACAO | ESTOQUISTA |
|---|---|---|---|---|
| `pdv` (operar) | FULL | FULL | VIEW | — |
| `pdv-turno` (abrir/fechar turno, sangria) | FULL | FULL | VIEW | — |
| `pdv-supervisao` (aprovar desconto, cancelamento, estorno, remover taxa) | FULL | FULL | — | — |
| `pdv-cadastros` (produtos, mesas, modificadores, preços) | FULL | FULL | VIEW | — |

Não existe papel de garçom ou operador de caixa. Essas pessoas recebem acesso **por usuário** na tela de Permissões (`UserMenuPermission`), que já existe. O papel ESTOQUISTA não ganha o PDV, então nenhuma tela dele fica com lista vazia.

### 2.5 Reversão

A migration só cria objetos. Reverter é `DROP` das 18 tabelas e 15 enums, mais `DELETE` das linhas `pdv*` em `RoleMenuPermission`. O script de reversão vai em `ROLLBACK.md` no PR. **Nada sobe para produção nesta fase:** o PDV sem nota não pode vender de verdade (risco R12).

## 3. Backend: `backend/src/modules/pdv/`

| Arquivo | Conteúdo |
|---|---|
| `pdv.routes.ts` | Rotas `/pdv/*`, padrão do Calendário: `escrita(schema, ação)` com erro de domínio virando status |
| `pdv.schema.ts` | Esquemas zod de toda entrada; `clientId` obrigatório em toda escrita |
| `pdv.erros.ts` | `ErroDoPdv(status, mensagem)` com mensagens em português |
| `turno.service.ts` | Abrir e fechar turno, sangria, suprimento, esperado × contado |
| `comanda.service.ts` | Abrir comanda, pedir conta, transferir mesa, juntar comandas |
| `pedido.service.ts` | Lançar e cancelar item, modificadores, observação, desconto, taxa, CPF/CNPJ, fechamento com rateio |
| `pagamento.service.ts` | Pagamento manual, troco, estorno antes do fechamento |
| `supervisao.service.ts` | Cadastro e validação do PIN (bcrypt custo 12, 5 tentativas, bloqueio de 15 min) e checagem da permissão `pdv-supervisao` do supervisor |
| `auditoria.service.ts` | `registrarAjuste()`: grava `PdvAjusteAuditoria` e `AuditLog` na mesma transação |
| `catalogo.service.ts` | Catálogo enxuto (id, código, nome, categoria, preço vigente, tipo, atalho), **sem custo**. Resolve o preço por faixa de horário em SP |
| `cadastros.service.ts` | Produtos, mesas, modificadores, tabelas de preço, terminais e configuração |
| `calculo.ts` | Funções puras: subtotal, taxa, desconto, acréscimo, total, rateio, divisão, troco, esperado do turno |
| `../../shared/dinheiro.ts` | **Helper único de dinheiro** (ver §5) |
| `../../shared/fuso-sp.ts` | Helper único de fuso: `agoraEmSaoPaulo`, `dataOperacional`, `horaEmSaoPaulo` |

**Arquivos existentes que mudam (só para registrar o módulo):**
- `backend/src/app.ts`: `app.use("/pdv", pdvRouter)` e limite de JSON.
- `backend/src/modules/security/menu-permissions.ts`: os 4 ids no `menuCatalog`; `menuFromRequest` com `/pdv/turno` → `pdv-turno`, `/pdv/cadastros` → `pdv-cadastros` e `/pdv` → `pdv`; `actionFromRequest`, se precisar.
- `backend/prisma/schema.prisma`: só os models novos.

### Rotas

| Método e rota | Ação |
|---|---|
| `GET /pdv/estado` | turno aberto, sessão do terminal, configuração |
| `POST /pdv/turno/abrir` · `POST /pdv/turno/:id/fechar` · `POST /pdv/turno/:id/movimentos` · `GET /pdv/turno/:id/resumo` | turno |
| `POST /pdv/sessoes` · `POST /pdv/sessoes/:id/encerrar` | sessão (exige turno ABERTO) |
| `GET /pdv/mapa` | mesas com status derivado, tempo e total parcial |
| `GET /pdv/catalogo` | catálogo enxuto, que o frontend guarda em memória |
| `POST /pdv/comandas` · `POST /pdv/comandas/:id/conta` · `POST /pdv/comandas/:id/transferir` · `POST /pdv/comandas/:id/juntar` | comanda |
| `POST /pdv/pedidos/:id/itens` · `POST /pdv/itens/:id/cancelar` · `POST /pdv/itens/:id/transferir` · `PATCH /pdv/itens/:id/observacao` | itens |
| `POST /pdv/pedidos/:id/desconto` · `POST /pdv/pedidos/:id/taxa` · `POST /pdv/pedidos/:id/consumidor` · `GET /pdv/pedidos/:id/pre-conta` | ajustes e pré-conta |
| `POST /pdv/pedidos/:id/pagamentos` · `POST /pdv/pagamentos/:id/estornar` · `POST /pdv/pedidos/:id/fechar` · `POST /pdv/pedidos/:id/cancelar` | pagamento e fechamento |
| `POST /pdv/supervisao/pin` | cadastrar ou trocar o próprio PIN |
| `/pdv/cadastros/*` | CRUD de cadastros (sem DELETE físico: desativar) |

Toda escrita aceita o mesmo `clientId` de novo. Se ele já existe, a rota devolve o registro existente e não cria outro.

## 4. Regras de cálculo (propostas; conferir)

| Regra | Proposta |
|---|---|
| Subtotal | Soma de `valorBruto` dos itens ATIVOS (preço × quantidade + modificadores) |
| Taxa de serviço | `subtotal × percentual`, sobre os itens **antes** do desconto. Removível com motivo e registro em `PdvAjusteAuditoria` (supervisão). O tratamento fiscal é P2 |
| Desconto | Em % ou R$, só sobre os itens (não sobre a taxa). Acima de `descontoMaximoSemSupervisor`, exige PIN |
| Acréscimo | Valor em R$ (vira `vOutro` na NFC-e). Uso raro |
| Total | `subtotal − desconto + acréscimo + taxa` |
| Rateio | No fechamento, desconto, acréscimo e taxa são distribuídos pelos itens na proporção do `valorBruto`. Os centavos que sobram vão para o maior item, e a soma bate exatamente |
| Divisão por pessoa | `total ÷ n`; os centavos que sobram vão para as primeiras pessoas |
| Divisão por item | Cada pessoa paga a soma dos seus itens, mais a parte proporcional de taxa e desconto |
| Divisão por valor | Valores livres; o sistema mostra quanto falta |
| Troco | Só pagamento em dinheiro gera troco. Troco = pago − restante; não pode passar do valor em dinheiro |
| Fechar | Só quando a soma dos pagamentos menos o troco for igual ao total |
| Esperado do turno | Dinheiro: fundo + vendas em dinheiro − troco + suprimento − sangria. Demais formas: soma das vendas do PDV naquela forma |
| Cancelar item | Motivo + PIN. Item sem `enviadoProducaoEm` → CANCELADO; enviado → PERDA (ainda não há praça, então "enviar" é um botão na Fase 1) |

## 5. Dinheiro: helper único

- **Backend:** `shared/dinheiro.ts` usa `Prisma.Decimal`, o decimal.js que já vem com o Prisma, sem dependência nova. Arredondamento único: **meio para cima, 2 casas**. Funções: `somar`, `multiplicar`, `percentual`, `arredondar`, `ratear(valor, pesos)` e `dividirIgual(valor, n)`.
- **Frontend:** `lib/dinheiro.ts` trabalha em **centavos inteiros** (exatos). Serve só para mostrar a prévia; quem decide é o backend.
- Os dois lados rodam os mesmos casos de teste a partir de um arquivo JSON compartilhado de fixtures.

## 6. Frontend: `frontend/src/pages/pdv/`

| Tela ou peça | Notas |
|---|---|
| `PdvAbertura.tsx` | Sem turno ABERTO: mensagem e botão "Abrir turno" (se tiver permissão), com fundo de troco |
| `MapaDeMesas.tsx` | Grade de mesas livre/ocupada/conta pedida, com tempo de ocupação e total parcial; comandas avulsas |
| `Lancamento.tsx` | Grade de categorias e produtos, busca instantânea no catálogo em memória, modificadores, quantidade. Atalhos: `/` busca, `F2` pré-conta, `F4` pagar, `+`/`-` quantidade, `Enter` lança, `Esc` volta. Modo caixa rápido 100% teclado |
| `ObservacaoExpansivel` (design system) | Ícone "+", `aria-expanded`, ponto indicador quando já há texto |
| `Fechamento.tsx` | Pré-conta, taxa, desconto, CPF/CNPJ, divisão por item/pessoa/valor, pagamentos mistos, troco, aviso "Documento não fiscal" |
| `PinDeSupervisor.tsx` | Modal com teclado numérico e máscara; nunca guarda o PIN |
| `TurnoDoCaixa.tsx` | Resumo, sangria/suprimento, fechamento com contagem por forma e diferença |
| `CadastrosDoPdv.tsx` | Produtos (escolhendo ficha ou insumo), mesas, modificadores, tabelas de preço, terminais |
| `ImpressaoPreConta.tsx` | Pré-conta e comprovante não fiscal em 80 mm via `@media print` (padrão `useImpressaoDaRequisicao`) |
| `pdv.css` | CSS próprio, sem framework. Usa `env(safe-area-inset-*)`, `minmax(0,1fr)` e `.table-wrap` com scroll interno |

- **Garçom no celular:** o mesmo fluxo, em layout de uma coluna.
- **Menu mobile imediato:** a gaveta abre sem a animação de mola quando a rota é `/pdv*`. A mudança fica restrita ao PDV (D10).
- **Item lançado em menos de 100 ms:** o item aparece na hora com o `clientId` e o backend confirma em seguida. Se falhar, o item fica marcado e há botão "tentar de novo".
- Registro: em `sections` e `<Routes>` do `App.tsx`, mais as funções de API em `api/pdv.ts`, para não engordar o `client.ts`.

## 7. Testes

**Backend (Vitest):**
- `calculo.test.ts`: total, taxa, desconto % e R$, acréscimo, rateio com sobra de centavos, divisão por pessoa, item e valor, troco e arredondamento, com os casos limite (1 centavo, 3 pessoas, R$ 0,01 de desconto).
- `dinheiro.test.ts`: as mesmas fixtures do frontend.
- Idempotência: reenviar com o mesmo `clientId` em item, pagamento, ajuste, movimento e pedido não duplica.
- PIN: hash, 5 erros bloqueiam, bloqueio expira, supervisor sem `pdv-supervisao` é recusado, o PIN nunca aparece em log ou resposta.
- Turno: não abre dois; sessão sem turno é recusada; fechamento calcula esperado × contado.
- Permissões: 401/403 para cada prefixo `/pdv/*`; catálogo sem custo.
- Ajustes: todo desconto, cancelamento, transferência, junção, remoção de taxa e sangria gera `PdvAjusteAuditoria`.
- Fluxo ponta a ponta no banco local.

**Frontend (Vitest + Testing Library):** cálculo de prévia, busca, atalhos, observação "+", PIN e divisão.

## 8. Validação e entrega

1. `tsc` e build limpos; backend e frontend com a suíte completa verde.
2. Migration aplicada **só no banco local**.
3. Validação visual no **Chrome com a extensão**, em 1440×900 e 390×844, fazendo o fluxo do §1. Se a extensão não estiver disponível, isso será declarado.
4. Prova de que nada mais mudou: `git diff --stat origin/main` mostrando que os arquivos do Agile, `RevenueEntry`, `Cash.tsx`, estoque, DRE e Cartões não foram tocados, e que a migration só tem `CREATE`/`INSERT ... ON CONFLICT`.
5. Revisão por `code-reviewer`, `security-reviewer` (PIN e permissões) e `database-reviewer` (migration).
6. Relatório, PR para `feat/pdv-fase-0` (ou `main` depois do merge do #377), sem deploy. Depois, parar.

## 9. Riscos desta fase

| Risco | Mitigação |
|---|---|
| Venda real sem nota (R12) | Nada vai para produção na Fase 1 |
| O mesmo arquivo `menu-permissions.ts` é editado por outras branches | Mudança pequena e localizada; rebase antes do PR |
| A gaveta do menu mobile é compartilhada | Mudança condicionada à rota `/pdv` |
| Regra de cálculo da taxa ou do desconto diferente da prática da casa | §4 para conferência antes da implementação |

## 10. Para autorizar

1. A migration `20261210090000_pdv_nucleo` do §2, aplicada **só no banco local**.
2. As regras de cálculo do §4, em especial: taxa sobre os itens **antes** do desconto, e todo desconto exigindo supervisor até a configuração mudar.
