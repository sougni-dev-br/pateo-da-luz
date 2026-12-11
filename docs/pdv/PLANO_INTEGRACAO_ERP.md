# Integração do ERP do Pateo da Luz com o Shine PDV: plano

10/12/2026 · Só plano: nada de código, migration, deploy ou produção. Lido no código da branch `feat/pdv-relatorios-calculo` (commit `ebff8ba2`). Valores de exemplo são fictícios.

O PDV continua funcionando sem o ERP. A integração é um módulo **do ERP** que lê as vendas do PDV; o PDV não passa a gravar nas tabelas financeiras do ERP.

---

## 1. Em resumo

- Hoje **nenhuma venda do PDV chega ao ERP**. O que existe de ligação é de cadastro, acesso e auditoria.
- A primeira entrega que grava algo é pequena: **uma linha por dia** no faturamento do Salão, com `sourcePlatform = 'PDV_NATIVO'`. DRE, dashboard, CMV, planejamento, "Fechar o dia" e gorjeta já somam essa linha, sem mudar essas telas.
- A convivência com o Agile **já foi preparada** nesse ponto (o sync não toma a linha do PDV, e há índice único). Falta impedir que **a mesma venda** exista nos dois sistemas: isso é regra de operação mais conferência.
- O PDV não está na `main` (106 commits à frente de `origin/main` na base lida, em uma pilha de PRs). Nada deste plano roda em produção antes de essa pilha entrar.

---

## 2. O que já liga os dois hoje

### 2.1 A ponte (`backend/src/modules/pdv/erp/`)

| Arquivo | Papel |
|---|---|
| `ponte.ts` | Contrato `PonteErp`: é o único caminho do PDV até o ERP |
| `ponte-erp.ts` | Implementação dentro do ERP (registrada em `app.ts`) |
| `ponte-vazia.ts` | Implementação sem ERP, para o servidor da loja (`loja-app.ts`, `loja-comando.ts`) |

O sentido é sempre **PDV → pergunta ou avisa o ERP**:

| O que passa | Uso |
|---|---|
| Sessão, usuários, perfis e permissões | Entrar no PDV pela conta do ERP; criar pessoas ligadas a contas |
| Empresas | Preencher o emitente da NFC-e |
| `pratoExiste` / `produtoExiste` | Conferir o vínculo no cadastro do produto |
| `auditarNoErp` | Cópia de cada `PdvAuditoria` no `AuditLog` (mesmo id, sem duplicar) |
| `avisar`, `avisoJaEnviado`, `enviarWhatsApp` | Resumo de turno e de dia pelo sino e WhatsApp |

Nenhuma função da ponte leva venda, pagamento, caixa ou estoque.

### 2.2 Os campos de vínculo (texto, sem chave estrangeira)

| Campo no Prisma | Modelo (coluna) | O que é | Usado para integrar venda? |
|---|---|---|---|
| `pratoErpId` | `PdvProduto` (`dishId`) | Ficha técnica do ERP | Ainda não; só conferido no cadastro |
| `produtoErpId` | `PdvProduto` (`productId`) | Insumo do ERP (bebida de revenda) | Idem |
| `categoriaErpId` | `PdvCategoria` | Categoria de origem | Não; é histórico |
| `usuarioErpId` | `PdvPessoa` (e a trilha) | Conta do ERP da pessoa | Acesso e auditoria |
| `empresaErpId` | `FiscalEmitente` (`companyId`) | Empresa do emitente | Só no fiscal |

Dois cuidados:
- o item vendido congela código, descrição, grupo e setor, mas **não congela `pratoErpId`**. Se o vínculo do produto mudar, a análise de margem muda também para vendas antigas;
- os códigos de produto do PDV são sequenciais próprios e **podem coincidir com códigos do Agile**. `AgileProdutoPrato` e `AgileProdutoInsumo` são indexados pelo código do Agile e não podem ser usados para vendas do PDV.

### 2.3 O que o lado do ERP já tem para receber o PDV

| Peça | Onde | Estado |
|---|---|---|
| Constante `SOURCE_PLATFORM_PDV_NATIVO` | `monthly/revenue-channels.ts` | Na `main` |
| Sync do Agile não adota linha `PDV_NATIVO` | `integrations/agile/agile-sync.service.ts` | Na `main` (PR 378) |
| Índice único: 1 linha `PDV_NATIVO` não cancelada por dia e canal | migration `20261212090000_salao_pdv_nativo_unico` | Na `main` (PR 384) |
| Conciliação diária do Salão (parte do Agile) | `integrations/agile/conciliacao-salao*.ts` | Na `main`; linha nativa só gera alerta `NATIVO_SEM_CONFERENCIA` |
| Lançamento manual de Salão bloqueado (criar, editar, importar) | `monthly/monthly.routes.ts` | Na `main`. **Cancelar** uma linha de Salão continua possível |

Há registro de que os PRs 378 e 384 foram para produção em 07 e 08/12. Não conferi a produção nesta sessão.

### 2.4 O que o PDV já tem para entregar

`pdv/relatorios/numeros.ts` (`numerosDo`) calcula, por turno ou por dia operacional: bruto, descontos, cortesias, acréscimos, líquido, taxa de serviço, total, formas de pagamento (dinheiro já sem o troco), contas, clientes, cancelamentos e setores. Conta aberta não é venda; conta juntada a outra não conta duas vezes.

**A integração deve usar esse cálculo**, e não somar de novo por conta própria: o painel do Shine e o ERP precisam dar o mesmo número.

---

## 3. O que não flui hoje, e onde entraria

| Assunto | Hoje | Onde entraria no ERP | Fase |
|---|---|---|---|
| **Venda / faturamento** | Fica em `PdvPedido` e `PdvPagamento` | `RevenueEntry`, canal `Salão`, origem `PDV_NATIVO`, 1 linha por dia | 3 |
| **Caixa Operacional Diário** | A tela lê o `RevenueEntry` do dia | Os campos `shift1*` e `shift2*` da mesma linha (`TurnoCaixa.numero` já é 1 ou 2) | 3 |
| **DRE** | Soma `RevenueEntry` por canal | Automático, com a linha da fase 3 | 3 |
| **CMV real** | Estoque inicial + compras − estoque final, sobre o faturamento | Automático (o faturamento é o divisor) | 3 |
| **Taxa de serviço / gorjeta** | O pool soma `serviceAmount` de todo `RevenueEntry` ativo | `serviceAmount` da linha | 3 |
| **Pessoas atendidas** | Planejamento e eventos leem `peopleFirstShift` etc. | Os mesmos campos da linha | 3 |
| **Venda por item** (mix, margem, divisão do CMV, radar de insumos, buffet, eventos) | Essas telas leem **só** `AgileSale`/`AgileSaleItem` | Visão de leitura que une Agile e PDV, com coluna de origem | 5 |
| **Estoque** | Não há baixa por venda, nem pelo Agile | **Não entra.** O CMV vem das contagens. Baixa por ficha seria outro projeto | — |
| **Cancelamentos** | `PdvItemPedido.status`, `PdvAjusteAuditoria` | No faturamento, a conta cancelada simplesmente não soma. A análise de cancelamentos e perdas vem na fase 5 | 3 e 5 |
| **Perda (item produzido e cancelado)** | Status `PERDA` no PDV | Módulo Desperdício | 6, opcional |
| **Sangria e suprimento** | `TurnoCaixaMovimento` | Não entra. Se virasse despesa, poderia repetir um lançamento já feito no ERP | — |
| **Diferença de caixa** | `TurnoCaixaContagem` | Não entra; continua na conferência do PDV | — |
| **Recebíveis de cartão e vale** | Não são criados (também não pelo Agile) | Fora deste plano | — |
| **Notas fiscais** | Ficam no PDV, com exportação para o contador | Fora deste plano | — |

### 3.1 Como os números se traduzem

O mesmo nome quer dizer coisas diferentes nos dois lados. A tradução proposta segue o que o sync do Agile já grava:

| Campo do `RevenueEntry` | Vem do PDV |
|---|---|
| `grossAmount` | `total` (**com** a taxa de serviço, depois do desconto) |
| `serviceAmount` | `taxaServico` |
| `netAmount` | `total` − `taxaServico` (= líquido do painel) |
| `discounts` | descontos + cortesias (informativo; não é subtraído de novo) |
| `tickets` | contas fechadas |
| `peopleServed` | pessoas informadas; sem informação, fica vazio, não zero |
| `cashAmount`, `pixAmount`, `debitAmount`, `creditAmount` | formas correspondentes |
| `voucherAmount` | vale-alimentação, vale-refeição e "outro" (como o sync do Agile) |
| `date` | dia operacional (`dataOperacional`), às 12:00 UTC como os demais |

O "faturamento bruto" do painel do Shine é **antes** do desconto e **sem** a taxa. Portanto ele não é igual ao `grossAmount` do ERP, e a tela de conferência precisa mostrar os dois com nome claro.

Exemplo fictício: subtotal R$ 1.000,00, desconto R$ 50,00, taxa R$ 95,00 → `grossAmount` 1.045,00, `serviceAmount` 95,00, `netAmount` 950,00.

---

## 4. Risco de contar o faturamento em dobro enquanto o Agile estiver em uso

| # | Como aconteceria | Situação | O que fazer |
|---|---|---|---|
| R1 | O sync do Agile toma a linha do PDV e apaga o valor dele | **Resolvido** (não adota `PDV_NATIVO`) | A integração tem de gravar exatamente essa origem |
| R2 | Duas linhas do PDV no mesmo dia | **Resolvido** (índice único) | Gravar por atualização da linha do dia |
| R3 | A mesma venda lançada no Agile **e** no PDV (queda, volta ao Agile no meio do turno, teste em paralelo) | **Aberto** | Cada conta vive em um sistema só. Conferência de suspeitas: mesmo total, mesmo turno, horários próximos |
| R4 | Vendas de teste ou treinamento no PDV virarem faturamento | **Aberto** | Data de início configurada; nada antes dela é lido |
| R5 | Pedido de iFood, 99 ou Keeta registrado no PDV, quando a integração da plataforma já conta a venda | **Aberto** | Regra de operação (P4). No Agile, o filtro de venda de mesa só barra o que sai com outro modo |
| R6 | Evento lançado em "Lançar evento" e também cobrado no PDV | **Aberto** | Pergunta P5 |
| R7 | Linha manual ou de planilha no mesmo dia | Bloqueado nas rotas de Salão | A integração recusa o dia e avisa; nunca adota linha de outra origem |
| R8 | Reinstalação de um agente antigo do Agile, que não mandava o modo de venda (tudo passava como mesa) | Tratado (agente real versionado, PR 381) | Manter o teste de contrato |
| R9 | Linha cancelada à mão no ERP e recriada pela integração | **Aberto** | Dia cancelado à mão não é regravado sem pedido explícito |

R3 não se resolve só com software: o ERP não tem como saber que duas vendas de sistemas diferentes são a mesma. A regra de volta ao Agile precisa estar escrita para a equipe: o que já foi pago no PDV fica no PDV; conta aberta é cancelada no PDV antes de ser relançada no Agile.

Item que **não** é dobro, mas parece: num dia misto o Salão tem duas linhas (`AGILE_PDV` e `PDV_NATIVO`) e o total correto é a soma. Hoje o resumo diário por notificação filtra só `AGILE_PDV` e mostraria menos do que o vendido (fase 2).

---

## 5. Desenho proposto

- Módulo novo no ERP, `backend/src/modules/integrations/pdv-nativo/`, ao lado do Agile.
- Ele **lê** o PDV por funções do próprio PDV (`numerosDo` e consultas de leitura) e **grava** só no ERP. A ponte e o servidor da loja não mudam.
- É **idempotente**: recalcula o dia inteiro e substitui a linha. Rodar três vezes dá o mesmo resultado, e cancelamento posterior se corrige sozinho no próximo cálculo.
- O PDV **não chama** o ERP no fechamento da conta. O ERP busca. Uma falha no ERP nunca pode travar a venda.
- Respeita mês travado e CMV fechado (`assertPeriodWritableForDate`), como o sync do Agile.
- **Chave de ligar sem migration:** uma variável de ambiente com a data de início (proposta: `PDV_ERP_FATURAMENTO_DESDE`). Vazia = desligado.

**Quando o PDV for para o servidor da loja** (plano de arquitetura, fases A3 e A4): a loja terá banco próprio, e o ERP só enxergará as vendas depois que a sincronização loja → nuvem copiar as tabelas. Essa sincronização **ainda não existe**. O desenho acima continua valendo sobre as tabelas copiadas, com um cuidado a mais: o dia só é dado como completo quando a fila da loja estiver em dia.

---

## 6. Fases

Cada fase é um PR pequeno, com testes, e só vai ao ar com autorização.

### Fase 0: decisões e pré-requisitos

- Decisões da seção 7 (tomadas em 10/12/2026).
- Mesclar a pilha do PDV na `main` (trabalho já previsto, fora deste plano).
- Conferir em produção, só leitura, que o índice e a cláusula do sync estão no ar.

**Grava:** nada. **Desfazer:** não se aplica.

### Fase 1: prévia, só leitura

- Para um período, mostrar o que **seria** gravado por dia e turno, ao lado do que o Agile já gravou.
- Mostrar o que impede o dia: turno sem conferência, conta aberta, período travado, linha de outra origem, suspeita de venda nos dois sistemas (R3).

**Grava:** nada. **Desfazer:** reverter o PR.

### Fase 2: preparar quem lê

- Nome "PDV nativo" na cobertura e no relatório por origem (`normalizePlatform`).
- Resumo diário somando o Salão das duas origens.
- Conciliação diária passando a conferir a linha nativa contra os pedidos do PDV, no lugar do alerta `NATIVO_SEM_CONFERENCIA`.

**Grava:** nada. **Desfazer:** reverter o PR. Sem linha nativa, o comportamento é o de hoje.

### Fase 3: faturamento, com botão

- Ação "Levar o dia para o faturamento", por uma pessoa com permissão.
- Recusa turno não conferido, período travado e linha manual no dia.

**Grava:** 1 `RevenueEntry` por dia (`Salão`, `PDV_NATIVO`, status `ACTIVE`) e `AuditLog` com o valor anterior e o novo. Sem migration.

**Desfazer:** esvaziar a data de início (desliga a gravação) e cancelar as linhas `PDV_NATIVO`, com motivo, pela rota de cancelamento que já existe. Fazer o cancelamento **antes** de fechar o mês: período travado não aceita. Nenhuma venda do PDV é alterada, então dá para gravar de novo depois.

### Fase 4: automática

- Rotina no ERP que grava o dia quando todos os turnos dele estão conferidos, e recalcula os últimos dias (cobre cancelamento posterior).
- Dia travado ou cancelado à mão: não grava, avisa.

**Grava:** o mesmo da fase 3. **Desfazer:** desligar a rotina; o botão continua. As linhas se cancelam como na fase 3.

### Fase 5: vendas por item nas análises

- Visão de leitura unindo `AgileSaleItem` e `PdvItemPedido`, com a origem em cada linha; vínculo com a ficha pelo `pratoErpId` / `produtoErpId`, nunca pelo código.
- Migrar uma tela por PR: divisão do CMV e radar de insumos primeiro, depois mix e margem, buffet, eventos.
- Decidir se o item passa a congelar `pratoErpId` na venda (recomendo; é uma coluna nova).

**Grava:** nenhum dado de venda; só a visão e, se aprovada, a coluna (migration aditiva). **Desfazer:** cada tela volta a ler `AgileSaleItem`; remover a visão.

### Fase 6: opcionais

- Perdas do PDV sugeridas no Desperdício, com confirmação de uma pessoa.
- **Grava:** registro de desperdício só ao confirmar. **Desfazer:** excluir o registro pelo próprio módulo.

---

## 7. Decisões do dono (10/12/2026)

O dono aceitou todas as recomendações. Elas valem para as fases acima.

| # | Pergunta | Decidido |
|---|---|---|
| **P1** | O que deve ir para o ERP: só o faturamento do dia, ou também itens, perdas e recebíveis? | **Primeiro só o faturamento** (com taxa, formas e pessoas). Itens em seguida (fase 5). Perdas depois, se fizer falta. Recebíveis e baixa de estoque, não |
| **P2** | Em que momento: a cada conta paga, quando o turno é conferido, ou uma vez por dia? | **Quando todos os turnos do dia forem conferidos**, com recálculo automático nos dias seguintes. No começo, por botão |
| **P3** | Com que detalhe no faturamento: uma linha por dia, ou uma por conta? | **Uma linha por dia**, com os dois turnos dentro, igual ao Agile. O detalhe por conta se consulta no PDV |
| **P4** | Balcão e viagem entram no Salão? E pedidos de aplicativo, são registrados no PDV? | **Balcão e viagem vendidos na casa entram. Pedido de aplicativo não se registra no PDV** (ou precisa de um tipo próprio, que o ERP ignora). |
| **P5** | Consumo de evento passa pelo caixa do PDV? | **Cada evento entra por um caminho só.** Se for cobrado no PDV, não lançar em "Lançar evento" |
| **P6** | A taxa de serviço do PDV entra sozinha no pool de gorjeta? | **Sim**, como a do Agile. A apuração continua sua, no ERP |
| **P7** | A partir de que dia o PDV conta como faturamento? | **O primeiro dia de operação real**, escolhido por você. Tudo antes é teste |
| **P8** | Se o PDV mudar um dia de mês já fechado no ERP, o que acontece? | **Não reescrever.** Avisar a diferença; só entra reabrindo o mês |
| **P9** | Quem pode levar o dia, cancelar a linha e ver as diferenças? | **Quem já mexe no faturamento** (permissão do módulo, nunca por cargo) |
| **P10** | Sangria e suprimento do PDV precisam aparecer no ERP? | **Não por enquanto.** Ficam na conferência do PDV |

**Viagem (complemento da P4, respondido em 10/12/2026):** hoje a venda para viagem é lançada no Agile **como mesa**. Ela já está no faturamento do Salão que vem do Agile, então contá-la pelo PDV **não muda o critério**: o que muda é só o sistema de origem. No PDV, a viagem da casa sai como balcão ou comanda e entra no Salão. O cuidado é o de R3: cada venda em um sistema só.

---

## 8. Fora deste plano

Mesclar e publicar o PDV; sincronização loja → nuvem (A4); fiscal e impostos; conciliação de cartão; baixa de estoque por venda; qualquer mudança no agente do Agile.
