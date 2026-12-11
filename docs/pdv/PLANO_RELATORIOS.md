# PDV — plano do painel diário e dos relatórios

Data: 10/12/2026 · Só documento: nenhum código, migration ou deploy. Exemplos fictícios.
Base conferida no código: branch `feat/pdv-modos-de-venda` (commit `e65765ca`). O PDV não está na `main`.

## 1. Resumo para quem decide

- **Quase tudo o que você pediu já é gravado.** Vendas, descontos, cancelamentos, pagamentos, caixas e a trilha de quem fez o quê estão no banco.
- **Cinco coisas faltam ser gravadas** e, se o PDV entrar em uso sem elas, o passado não se recupera:
  1. **Número de clientes.** A mesa abre com 1 pessoa, sem perguntar.
  2. **Grupo do produto no momento da venda.** Mudar um produto de grupo muda os relatórios antigos.
  3. **Se o item é do Bar ou da Cozinha.** Hoje só dá para saber nos produtos que imprimem comanda.
  4. **NSU e código de autorização do cartão.** O banco tem os campos, mas a tela não pergunta.
  5. **Qual maquininha**, se a casa tiver mais de uma da mesma credenciadora.
- **Há um erro no resumo:** juntar duas contas é contado como conta cancelada. **Já está em correção**, fora deste plano.
- **O painel é o de dentro do PDV da loja.** Ver de casa depende da cópia na nuvem (fase A4), que não faz parte deste plano.
- **Não há histórico do Agile aqui.** Os relatórios começam no dia em que o PDV novo começar a vender.

## 2. Regras que valem para todos os números

| Regra | Definição |
|---|---|
| **Dia** | O dia operacional (`PdvPedido.dataOperacional`): o dia em que o turno abriu. Venda depois da meia-noite conta no dia do turno |
| **Venda** | Só conta **fechada** (`PdvPedido.status = FECHADO`). Conta aberta, dividida ainda incompleta ou esperando a nota aparece separada, como "em aberto" |
| **Hora** | Horário de São Paulo. Para dinheiro, a hora em que a conta fechou (`fechadoEm`); para produção (Bar/Cozinha), a hora do lançamento (`lancadoEm`) |
| **Filtros** | Período, turno (1º/2º), tipo (mesa, comanda numerada, balcão) e, quando fizer sentido, atendente |
| **Junção** | A comanda juntada em outra (`PdvComanda.juntadaEmId` preenchido) **não é venda, nem conta, nem cancelamento, nem cliente** |
| **Uma fonte só** | Painel, relatórios, resumo por WhatsApp/aviso e CSV usam o mesmo cálculo no servidor. Nada é somado na tela |

Um dia já encerrado só muda se uma NFC-e for cancelada depois do turno fechado. O relatório sempre lê o banco na hora; não há total guardado.

### 2.1 Correção da junção de contas (já em andamento)

`juntarComandas` (`comanda.service.ts`) grava o pedido de origem como `CANCELADO`, e `dadosDoTurno` (`resumo.texto.ts`) conta todo `CANCELADO` como "conta cancelada".

Em 10/12 outra sessão assumiu esta correção em `feat/pdv-modos-de-venda`; ela não foi conferida aqui. O que os relatórios precisam que ela garanta:

- **Correção:** a contagem de canceladas ignora pedido cuja comanda tem `juntadaEmId`.
- **Sem migration** e vale também para o que já está gravado.
- A junção continua na trilha e passa a aparecer no relatório por atendente como junção.
- Teste: juntar duas contas e fechar → 1 conta, 0 canceladas.

## 3. Os indicadores

"Falta" é o que precisa ser gravado. "—" significa que só falta a consulta e a tela.

### 3.1 Dinheiro

| Indicador | Definição exata | Já gravado | Falta |
|---|---|---|---|
| **Faturamento bruto** | Soma de `PdvPedido.subtotal` das contas fechadas: itens vendidos, com adicionais, antes do desconto. **Sem** taxa de serviço e **sem** itens cancelados (decidido: P1 e P2) | `subtotal` | — |
| **Descontos** | Soma de `descontoValor` das contas fechadas. Mostra valor, número de contas, quem deu, quem autorizou e o motivo | `descontoValor`, ajuste `DESCONTO` | — |
| **Acréscimos** | Soma de `acrescimoValor`. Aparece à parte (hoje não pede supervisor) | `acrescimoValor`, ajuste `ACRESCIMO` | — |
| **Faturamento líquido** | Bruto − descontos + acréscimos | os três acima | — |
| **Taxa de serviço** | Soma de `taxaServicoValor`. Mostra também quantas contas tiveram a taxa removida e quanto deixou de entrar | `taxaServicoValor`, `taxaServicoRemovida`, ajuste `REMOCAO_TAXA_SERVICO` | — |
| **Total cobrado** | Líquido + taxa de serviço (= soma de `total`). Tem que bater com a soma das formas de pagamento | `total` | — |

### 3.2 Cancelamentos (valor e quantidade)

Há três coisas diferentes, que o relatório mostra separadas e somadas:

| Tipo | Como reconhecer | Valor |
|---|---|---|
| **Item cancelado antes de ir para a produção** | item `CANCELADO` | `valorBruto` do item |
| **Perda** (já tinha saído a comanda) | item `PERDA` | `valorBruto` do item |
| **Conta cancelada depois de paga** (NFC-e cancelada) | pedido `CANCELADO` com ajuste `CANCELAMENTO_NOTA`; os itens continuam `ATIVO` | `valorBruto` dos itens ativos |

- Conta cancelada antes do pagamento deixa os itens como `CANCELADO` ou `PERDA`: já entra nas duas primeiras linhas, sem contar duas vezes.
- **Quantidade:** itens (linhas e unidades) e contas canceladas inteiras. A junção fica fora.
- **Quem e por quê:** `PdvAjusteAuditoria` (`operadorId`, `supervisorId`, `motivo`, hora). Tudo já gravado.
- Nota cancelada de **uma parte** de conta dividida não é cancelamento de venda: o dinheiro não muda e a parte reabre. Aparece só no fiscal.
- Cancelamento é sempre pelo preço do item, sem taxa de serviço, na mesma base do bruto.

### 3.3 Contas, clientes e ticket médio

| Indicador | Definição | Já gravado | Falta |
|---|---|---|---|
| **Número de contas** | Contas fechadas. Conta dividida vale **1** (os cupons são vários) | `PdvPedido` | — |
| **Número de clientes** | Soma de `PdvComanda.pessoas` das contas fechadas | `pessoas`, com padrão 1 | **Saber se foi informado** (ver abaixo) |
| **Ticket médio por conta** | Líquido ÷ contas | — | — |
| **Ticket médio por cliente** | Líquido das contas com pessoas informadas ÷ pessoas dessas contas. A tela mostra "informado em X de Y contas" | — | idem |

**Por que clientes não é confiável hoje** (conferido no código):

- abrir a mesa é um toque, sem perguntar pessoas; só muda se alguém apertar **+** na conta;
- dividir a conta **sobrescreve** o número de pessoas com o número de partes (3 amigos que racham em 2 viram 2 clientes);
- juntar soma as pessoas das duas, mesmo que sejam o padrão 1.

**Gravar:** `PdvComanda.pessoasInformadas` (sim/não); dividir deixa de sobrescrever número já informado; e perguntar ao pedir a conta (decidido: P3). No balcão não pergunta: conta 1 como informado e deixa alterar.

### 3.4 Vendas por horário, dia, atendente, produto, grupo e forma

| Corte | Definição | Já gravado | Falta |
|---|---|---|---|
| **Por horário** | Faixas de 1 hora pelo fechamento da conta; líquido, contas, clientes | `fechadoEm` | — |
| **Por dia** e dia da semana | Pelo dia operacional | `dataOperacional` | — |
| **Por atendente** | Ver §3.6 | `operadorId` | — |
| **Por produto** | Itens `ATIVO` de contas fechadas, agrupados por `produtoId` (o nome pode ter mudado). Quantidade e valor líquido: `valorBruto − descontoRateado + acrescimoRateado`. Kg aparece em kg | itens, rateio no fechamento | — |
| **Por grupo** | Mesmo valor, agrupado pelo grupo e seus subgrupos | só o grupo **atual** do produto | **Grupo gravado no item** (`PdvItemPedido.categoriaId`) |
| **Por forma de pagamento** | Soma de `valor − trocoValor` dos pagamentos `APROVADO` de contas fechadas | `PdvPagamento` | — |
| **Top 10** | Os 10 maiores por quantidade e por valor (alternável) | itens | — |
| **Quase não vendem** | Produtos **ativos** que venderam até N unidades nos últimos X dias, incluindo zero (até 3 em 30 dias, P8). Produto criado dentro do período é marcado como "novo" | `PdvProduto`, itens | — |

### 3.5 Bar e Cozinha

Hoje o setor só existe como **ambiente de impressão** (`PdvProduto.ambienteProducaoId`), usado quando o produto imprime comanda. Uma bebida servida direto do balcão fica sem setor.

- **Gravar:** um campo **setor** (Bar, Cozinha, Outros) no grupo, herdado pelos subgrupos, e copiado para o item na venda.
- Item sem setor aparece como **"Sem setor"**, nunca é escondido nem jogado num dos dois.
- **Número:** valor líquido e quantidade por setor.

### 3.6 Por atendente (para ver o que foge do padrão)

No PDV, "atendente" pode ser três pessoas diferentes numa mesma mesa. Decidido (P4):

| Medida | Vai para quem | Definição |
|---|---|---|
| Venda e itens | quem **lançou** (`PdvItemPedido.operadorId`) | líquido e unidades dos itens ativos de contas fechadas. Item por kg conta 1 |
| Mesas, clientes, ticket médio | quem **abriu** a conta (`PdvComanda.abertaPorId`) | mesas = contas de mesa fechadas; ticket = líquido dessas contas ÷ contas |
| Tempo médio de mesa | quem abriu | do `abertaEm` ao `fechadoEm`, só mesas. Mostra a **mediana** (uma mesa esquecida distorce a média). Em junção, vale a abertura mais antiga |
| Descontos | quem **aplicou** + quem autorizou | valor e quantidade; taxa removida à parte |
| Cancelamentos | quem **cancelou** + quem autorizou | valor, quantidade, quantos foram perda |
| Transferências | quem fez | itens transferidos, trocas de mesa e junções, contadas separadas |

Tudo isso já é gravado.

**Como mostrar sem virar ranking:**

- lista em **ordem alfabética**, sem posição, medalha ou cor de "melhor";
- cada medida em **taxa** (cancelado ÷ lançado, desconto ÷ venda) ao lado do **normal da casa** (mediana do mesmo período e turno);
- marca "fora do padrão" só com volume mínimo (20 contas) e a partir de 2× o normal (P9);
- a marca abre a **lista das ações**, com hora, conta e motivo. Ela é convite para olhar, não acusação.

**Sinais que a trilha já permite** e que valem mais que as médias:

- item cancelado **depois da pré-conta** impressa;
- pagamento estornado;
- taxa de serviço removida;
- perda (cancelado depois de sair a comanda);
- tentativa de autorizar a própria ação (já recusada e registrada);
- sangria acima do dinheiro esperado.

### 3.7 Conferir com a maquininha e o banco

Uma linha por pagamento, inclusive os estornados:

| Coluna | Situação |
|---|---|
| Dia, hora, turno, caixa, quem recebeu | gravado (`lancadoEm`, `caixaId`, `operadorId`) |
| Conta/mesa, forma, valor líquido, situação | gravado |
| Bandeira e credenciadora | gravado quando escolhido; é opcional |
| **NSU e autorização** | campos existem, **a tela não envia** |
| **Maquininha** (qual aparelho) | **não existe**; a criar (P6) |

- Totais por **forma → credenciadora → bandeira**, que é como o extrato da maquininha vem.
- A hora é a do **registro no PDV**, não a da maquininha: a conferência é por valor, forma e NSU.
- Seção à parte para **dinheiro recebido em conta cancelada** com o caixa já entregue: o pagamento continua aprovado, entra no caixa, mas não está na venda. Sem essa linha, a conferência não fecha.
- Pagamentos de contas ainda em aberto também aparecem à parte.
- Data prevista de depósito e taxa da adquirente **ficam fora**: é o assunto de cartões do ERP.

### 3.8 Diferença de caixa

Já gravada por caixa e por forma (`TurnoCaixaContagem`: esperado, contado, reconferido, diferença, justificativa).

- Só existe depois que o caixa é **entregue**; antes disso o painel mostra "ainda não contado".
- O esperado só aparece para quem confere (`pdv-turno` aprovar), como hoje.
- Alerta acima do limite já configurado (`limiteAlertaDiferenca`).

## 4. Telas

Uma área **Relatórios** no PDV, em `/pdv/relatorios` e, no aparelho da loja, dentro da gestão.

| Tela | Conteúdo |
|---|---|
| **1. Painel do dia** (abre primeiro) | Líquido, contas, clientes, ticket médio · **Bar** e **Cozinha** · **cancelamentos** · **descontos** · **formas de pagamento** · **diferença de caixa** · em aberto agora. Atualiza sozinho. Cada bloco abre o detalhe |
| **2. Vendas** | Período e filtros. Bruto → descontos → acréscimos → líquido → taxa → total; cancelamentos; por dia, horário e forma |
| **3. Produtos** | Por produto e por grupo; Top 10; quase não vendem |
| **4. Atendentes** | §3.6, com a lista de ações de cada um |
| **5. Pagamentos** | §3.7, com download em CSV |
| **6. Cancelamentos e descontos** | Lista ação por ação: hora, conta, valor, quem, quem autorizou, motivo |

- Feitas primeiro para o celular, que é onde você vai olhar.
- Período de no máximo 1 ano por consulta.
- Gráficos simples (barras por hora e por dia), sempre com o número escrito ao lado.
- CSV reaproveita a proteção contra fórmula já usada na rastreabilidade.

### 4.1 Identidade: é uma tela do Shine PDV, não do ERP

Decidido pelo dono em 10/12/2026. O Shine PDV é um produto próprio, que **pode** se integrar ao ERP do Pateo da Luz.

- A área de relatórios usa o sistema visual do Shine PDV (`docs/design/shine-pdv/`, que é a fonte da verdade): tokens `--sh-*`, as fontes embutidas, a marca e os componentes de `frontend/src/ui`. Nenhuma cor fora dos tokens, só tema claro.
- A aparência é a mesma no aparelho da loja e quando aberta pelo ERP: **tela cheia com a barra do Shine**, sem o menu, o topo e a marca do ERP. Vindo do ERP, há um botão para voltar.
- Nenhum texto fixo com o nome do restaurante: o nome vem do cadastro (emitente).
- Tudo funciona **sem o ERP**. O que depender de integração aparece só quando ela existir, e nenhum número do painel depende dela.
- Vale o resto do sistema: toque de 48 px, algarismos alinhados, nada comunicado só por cor (inclusive nos gráficos).
- As pranchas aprovadas não têm tela de relatórios: **o desenho do painel é mostrado ao dono antes de ser programado** (PR 5).

**Limite do aparelho da loja:** a gestão hoje só entra quem **administra os cadastros** e pede a senha a cada ação. No piloto, só gestor vê relatório na loja. Dar acesso a outra pessoa sem dar o cadastro é um ajuste no PR de permissões.

## 5. Permissões

Chave nova **`pdv-relatorios`**, definida por pessoa e papel, nunca pelo nome do cargo.

| Ação | Libera |
|---|---|
| **ver** | Painel, Vendas e Produtos |
| **aprovar** | Atendentes, Pagamentos, diferença de caixa, lista de cancelamentos e descontos, CSV |

- **A entrega às cegas continua valendo:** enquanto houver caixa aberto no turno, quem não confere caixa (`pdv-turno` aprovar) **não vê** total vendido nem formas daquele turno, como `resumoDoTurno` já faz. Senão o painel entregaria o valor esperado a quem ainda vai contar.
- Cada pessoa **não** ganha acesso aos próprios números só por ser atendente.
- Cada download de CSV fica na auditoria do PDV.
- CPF/CNPJ não aparece em nenhum relatório.
- A chave entra em `permissoes.ts`, nas regras de rota do ERP (`menu-permissions.ts`), nos papéis padrão da instalação da loja e na tela de papéis. O banco só aceita as cinco chaves atuais (restrição `CHECK` nas duas tabelas de permissão, migration `20261218090100`): **precisa de uma migration** que inclua a chave nova.

## 6. O que precisa ser gravado (migrations pequenas, só acréscimos)

| Campo novo | Onde | Para quê | Passado |
|---|---|---|---|
| `categoriaId` na venda | `PdvItemPedido` | relatório por grupo que não muda depois | preenche com o grupo atual |
| `setor` | `PdvCategoria` e `PdvItemPedido` | Bar × Cozinha | itens antigos: setor atual do grupo |
| `pessoasInformadas` | `PdvComanda` | clientes e ticket por cliente | antigos: não informado, salvo quem teve a ação `PESSOAS` na trilha |
| maquininha | cadastro próprio + `PdvPagamento` | conferir por aparelho (decidido: P6) | vazio |
| chave `pdv-relatorios` | restrição das tabelas de permissão | liberar os relatórios por pessoa | — |

NSU e autorização **não** precisam de migration: é só a tela perguntar (P5).

O momento certo é **antes do piloto**: hoje não há venda real no PDV novo, então não há passado para perder.

## 7. Entregas, em PRs pequenos e nesta ordem

Todos empilhados sobre `feat/pdv-modos-de-venda`, sem merge e sem deploy sem a sua autorização. A correção da junção (§2.1) já está em andamento e não é um PR desta fila; o PR 4 parte dela.

| PR | Entrega | Migration | Depende de |
|---|---|---|---|
| 1 | Gravar grupo e setor no item; cadastro de setor no grupo | **sim** | P7 |
| 2 | Pessoas: perguntar, marcar como informado, divisão não sobrescrever | **sim** | P3 |
| 3 | Pagamento: pedir NSU/autorização; cadastro de maquininhas e escolha no cartão | **sim** | P5, P6 |
| 4 | Cálculo único dos números no servidor + permissão `pdv-relatorios`; o resumo do turno/dia passa a usar o mesmo cálculo | **sim** | P1, P2 |
| 5 | **Painel do dia** | não | 1, 4 |
| 6 | Vendas (dia, horário, forma) | não | 4 |
| 7 | Produtos, grupos, Top 10, quase não vendem | não | 1, 4, P8 |
| 8 | Pagamentos e CSV; cancelamentos e descontos | não | 3, 4 |
| 9 | Atendentes | não | 2, 4, P4, P9 |

- As empresas e os aparelhos são cadastrados na tela pelo dono; não travam o PR 3.
- PRs 1 a 3 mudam o que é **gravado** e vêm antes do piloto. Os de tela podem sair depois, sem perder dado.
- Cada PR: testes primeiro (com banco de teste), revisão independente, conferência local e como desfazer na descrição.
- Prova de que os números batem, do PR 4 em diante: um dia fictício com desconto, cancelamento, junção, transferência, conta dividida, troco e sangria, em que **total cobrado = soma das formas** e o painel é igual ao resumo do turno.

## 8. Riscos

| Risco | O que fazer |
|---|---|
| Número de clientes preenchido de qualquer jeito | Mostrar sempre a cobertura ("X de Y contas"); não calcular ticket por cliente sem ela |
| Aparelho compartilhado: a ação sai no nome de quem se identificou antes (janela de 90 s) | Dizer isso na tela de Atendentes; conferir o terminal na trilha antes de cobrar alguém |
| Relatório por atendente virar cobrança injusta (turno ou praça diferentes) | Comparar no mesmo turno, exigir volume mínimo, sempre abrir as ações |
| Número do PDV diferente do Agile | Antes do piloto, comparar um dia lado a lado e fechar a definição de bruto e líquido (P1, P2) |
| Número do painel diferente do resumo do WhatsApp | Um cálculo só (PR 4) e teste que compara os dois |
| Gestor no aparelho conferido por senha a cada atualização do painel | Atualizar só quando algo muda, com intervalo mínimo; medir no PR 5 |
| Consulta de 1 ano pesar no computador da loja | Limite de período; medir com volume fictício antes de criar índice ou total guardado |
| Dado sensível (pagamentos, desempenho) em aparelho do salão | Permissão `aprovar`, gestão com senha, nada em cache no aparelho |
| A pilha de PRs fora da `main` cresce | Decidir quando as fases anteriores entram |

## 9. Decisões do dono

Em 10/12/2026 o dono aceitou todas as recomendações e respondeu a P6.

| # | Assunto | Decidido |
|---|---|---|
| **P1** | Faturamento bruto | O que foi vendido, antes do desconto, sem os cancelados, que aparecem ao lado |
| **P2** | Taxa de serviço (10%) | Fora do faturamento: aparece separada, porque é da gorjeta |
| **P3** | Pessoas na mesa | Perguntar ao pedir a conta, com um toque, sem atrasar o pedido. No balcão: 1 pessoa por conta, podendo alterar |
| **P4** | De quem é a venda | Venda e itens para quem lançou; mesas e tempo para quem abriu |
| **P5** | NSU do cartão | Campo opcional; o relatório mostra o que ficou sem |
| **P6** | Maquininhas | Há duas da mesma empresa conferidas em separado: o PDV cadastra cada aparelho (nome e credenciadora) e pergunta qual no pagamento com cartão |
| **P7** | Setores | Bar, Cozinha e Outros, marcados no grupo do produto |
| **P8** | Quase não vende | Até 3 unidades em 30 dias |
| **P9** | Fora do padrão | O dobro do normal da casa, com pelo menos 20 contas no período |
| **P10** | Quem vê | Painel: gerência. Atendentes e pagamentos: só o dono e quem ele marcar |
| **P11** | Ver de casa no piloto | Não: na loja basta. A cópia na nuvem (A4) não muda de prioridade |

### Ainda em aberto

| Assunto | O que fazer enquanto isso |
|---|---|
| Fechamento do Agile, para comparar o cálculo do bruto | Não trava os PRs; pedir antes do piloto |

## 10. O que este plano não cobre

- Margem, ficha técnica e CMV (o PDV só guarda o vínculo com o ERP).
- Faturamento do dia, DRE e conciliação de cartão do ERP.
- Painel na nuvem e consolidação de lojas (A4).
- Metas, comissão e gorjeta por atendente.
- Relatório fiscal para o contador (já existe a exportação do mês).
