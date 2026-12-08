# PDV — Conta dividida: um cupom fiscal por pessoa (para autorização)

Data: 07/12/2026 · Branch: `feat/pdv-conta-dividida-plano` (empilhada sobre a Fase 2 (c), PR #395).

Este documento é **só o plano**. Nenhuma migration foi criada, nenhum código mudou. Tudo abaixo depende da sua
autorização (§11). Exemplos de valores e produtos são fictícios. Revisado por um revisor independente; as correções
estão incorporadas (§12).

## 1. O pedido do Eli

> Abrir a mesa, incluir os produtos e, no final do consumo, fechar a conta informando quantas pessoas. A conta sai com
> a divisão; cada um paga separado e leva o próprio cupom, com CPF se quiser.

Escolha do Eli em 07/12: **itens proporcionais** — cada cupom leva uma fração de cada item da conta, sem o garçom ter de
dizer quem comeu o quê.

## 2. O que já existe e o que muda

| Hoje | Depois |
|---|---|
| O diálogo "Abrir a mesa" pergunta o nº de pessoas | Abre com um toque; o nº de pessoas é pedido no **Dividir a conta** |
| Pré-conta já mostra o valor por pessoa (só informativo) | A divisão vira **partes gravadas**, cada uma com valor, pagamentos e CPF próprios |
| Pagamentos são da conta inteira; "Por pessoa" na tela só sugere o valor | Na conta dividida, cada pagamento pertence a uma parte |
| Uma NFC-e por conta, emitida quando a conta inteira está paga | **Uma NFC-e por parte**, emitida assim que aquela parte é quitada; a pessoa já sai com o cupom |
| CPF/CNPJ na conta | CPF/CNPJ na parte (a conta sem divisão continua com o da conta) |

**Sem divisão nada muda:** a conta de uma pessoa (ou que paga junta) fecha como no PR #395, com uma nota.

## 3. Como fica na tela

1. **Abrir a mesa:** um toque, sem perguntar pessoas.
2. **Lançar itens** como hoje.
3. **Pedir a conta → "Dividir em N pessoas"** (2 a 20). A tela mostra as partes com o valor de cada uma (incluindo a
   taxa de serviço) e imprime a pré-conta com a divisão.
4. Ao dividir, **a conta trava**: não entra nem sai item, desconto ou taxa; juntar ou transferir a mesa fica bloqueado.
   Para mudar, "Desfazer divisão" — livre enquanto nenhuma parte tem pagamento (D-CD-2).
5. Cada parte vira um cartão: "Pessoa 1 · R$ 11,38 · CPF (opcional) · Receber". Recebe em uma ou mais formas, troco só
   no dinheiro, como hoje.
6. **Parte quitada → NFC-e daquela parte** com o CPF dela → imprime o cupom. Recusa ou falta de resposta: o cartão
   mostra "esperando a nota" e "Reenviar", como o PR #395 faz para a conta. Um CPF inválido numa parte não trava as
   outras.
7. A mesa libera quando **todas as partes têm nota autorizada**. O mapa mostra "Dividida · 2 de 3 pagas".
8. **Alguém foi embora sem pagar, ou um item voltou, depois que outra parte já tem nota:** "Redividir as partes não
   pagas" (juntar o que falta numa parte só, ou dividir de novo entre as que faltam), com senha de supervisor e motivo
   (D-CD-9). As partes com nota não mudam.

## 4. A conta: como as partes são calculadas

Os valores **saem de uma tabela de rateio gravada no momento de dividir**, e tudo (tela, pré-conta, pagamento e nota)
lê dessa tabela. O que a pessoa paga e o que o cupom dela diz são sempre o mesmo número.

1. O fechamento já rateia desconto, acréscimo e taxa de serviço por item (`ratearPorItens`). Dividir parte desse rateio.
2. **Só o valor bruto de cada item é repartido em centavos**, por **rodízio contínuo**: cada parte recebe
   `⌊bruto ÷ N⌋`; os centavos que sobram vão para as partes seguintes a partir de um ponteiro que **continua de um item
   para o outro** (itens em ordem fixa de lançamento). Assim cada parte fica com o bruto total ÷ N, com diferença máxima
   de 1 centavo, e o resultado é o mesmo toda vez que a conta for recalculada.
3. **Desconto e acréscimo** de cada item vão para as partes **proporcionais ao bruto daquela parte no item** (maior
   resto). Isso garante desconto da parte ≤ bruto da parte — a SEFAZ recusa desconto maior que o produto.
4. **Taxa de serviço fora da nota** (padrão de hoje): `dividirIgual(taxa, N)`, só no valor a pagar, não no cupom.
   Taxa dentro da nota (se o contador mandar, P2): segue o acréscimo do passo 3.
5. **Valor da parte = soma da tabela.** As partes diferem em poucos centavos; vale o que a tabela diz.
6. **Mínimo de R$ 1,00 de produtos por parte**: não divide uma conta de R$ 5,00 em 20 (sem isso sairia parte sem item).
7. Parte de um item que dá R$ 0,00 não entra no cupom daquela parte. Itens de valor zero (cortesia) seguem como na
   nota única de hoje.
8. Exemplo fictício: prato R$ 25,00 + refrigerante R$ 6,00, serviço 10% fora da nota, 3 pessoas. Prato
   8,34 · 8,33 · 8,33; refrigerante 2,00 · 2,00 · 2,00; serviço 1,04 · 1,03 · 1,03. Partes: **R$ 11,38 · 11,36 · 11,36**
   (total R$ 34,10).

### Quantidade no cupom

A NFC-e confere `quantidade × valor unitário = valor do item` com tolerância de 1 centavo. Uma regra só, sempre:

- **Quantidade da parte** = quantidade do item ÷ N, com 4 casas; a última parte fecha a quantidade exata
  (0,3333 · 0,3333 · 0,3334 UN).
- **Valor unitário da parte** = valor da parte ÷ quantidade da parte, com até 10 casas (o leiaute 4.00 aceita). Fecha
  exato, inclusive para itens caros e itens por quilo. O cupom pode mostrar um unitário "quebrado" (R$ 25,0225…).
- `qTrib`/`vUnTrib` iguais a `qCom`/`vUnCom`.
- Os tributos aproximados (Lei da Transparência) são recalculados sobre o valor da parte.

**Pergunta nova ao contador (P4):** cupom com quantidade fracionada (0,3333 UN de um prato) e unitário com muitas casas
é aceito pelo escritório? Entra na lista P1–P3 que já está com ele. Bloqueia só a produção.

## 5. Pagamento, troco, caixa e turno

- Cada pagamento da conta dividida aponta para uma parte. A parte está quitada quando pagamentos − troco = valor da parte;
  pagamento que passe do valor da parte é recusado (salvo troco em dinheiro).
- **Taxa fora da nota com pagamento misto:** na nota da parte, a taxa sai **primeiro do dinheiro, depois dos outros
  pagamentos na ordem em que entraram**, para que pagamentos − troco = valor da nota (regra D-F2-5 aplicada por parte).
  O caixa recebe o valor cheio. Testado com dinheiro + cartão.
- Estorno: só enquanto a parte **não tem nota viva** (enviada, autorizada ou em contingência). Depois disso, só com
  cancelamento da nota (PR (e)).
- Pagamentos de partes diferentes podem cair em caixas diferentes; a trava de encerrar turno e caixa olha **o pedido**
  (não fecha com parte sem nota).

## 6. Concorrência e idempotência

Toda operação da conta dividida — dividir, desfazer, redividir, pagar parte, concluir nota da parte — trava a linha do
`PdvPedido` (`SELECT … FOR UPDATE`), como o emissor do #395 já faz.

- **Dividir** recebe `clientId` (idempotente) e só é aceito com a conta em `ABERTO`; dividir de novo responde a divisão
  já gravada.
- **Concluir a nota de uma parte** reconta, dentro da trava, as partes com nota autorizada; só a última passa a conta
  para `FECHADO` (duas notas autorizadas ao mesmo tempo não deixam a conta presa).
- **Dois pagamentos na mesma parte** ao mesmo tempo: o segundo vê o primeiro (trava) e é recusado se passar do valor.
- **Desfazer com nota em voo:** recusado se qualquer parte tiver pagamento ou nota.
- A emissão de cada parte usa a fila "uma por vez" do #395, com chave por parte.

## 7. Modelo de dados (migration aditiva, só no banco local)

- **`PdvDivisao`**: `pedidoId`, `versao`, `pessoas`, `estado` (ATIVA/DESFEITA/SUBSTITUIDA), `criadaPorId`, `motivo`
  (redivisão). Uma ATIVA por pedido (índice parcial). Desfazer não apaga: marca DESFEITA.
- **`PdvParte`**: `divisaoId`, `ordem`, `valorNota`, `taxaServico`, `total`, `consumidorDocumento`, `consumidorTipo`.
  Imutável depois de criada, salvo CPF antes da nota (trigger).
- **`PdvParteItem`**: `parteId`, `itemId`, `valorBruto`, `desconto`, `acrescimo`, `quantidadeFiscal` (4 casas),
  `valorUnitarioFiscal` (10 casas). Sem UPDATE/DELETE (trigger).
- **`PdvPagamento.parteId`** e **`NotaFiscal.parteId`**, opcionais: conta sem divisão não tem parte.
- O índice `NotaFiscal_uma_viva_por_pedido` do #395 é trocado por dois índices parciais: uma nota viva por pedido
  **quando `parteId` é nulo**, e uma nota viva por parte **quando não é**.
- **Status do pedido:**
  - sem divisão (como hoje): `ABERTO → AGUARDANDO_NOTA → FECHADO`;
  - com divisão: `ABERTO → DIVIDIDA → FECHADO`. `DIVIDIDA` é travada para itens e ajustes, aceita pagamento por parte
    e volta a `ABERTO` só pelo "Desfazer".
- Eventos da trilha: `CONTA_DIVIDIDA`, `DIVISAO_DESFEITA`, `DIVISAO_REFEITA`, `PARTE_PAGA`; a nota de cada parte usa os
  eventos do #395, com a parte no detalhe.
- Pessoas da comanda: o campo continua (mapa, juntar mesas); deixa de ser perguntado na abertura e é atualizado ao
  dividir.
- Estoque e faturamento (Fase 4) seguem pelo item da comanda, nunca pela soma das quantidades dos cupons.

Como o PR #395 ainda não foi mesclado nem publicado, estas mudanças entram como **PR seguinte, empilhado no #395**, sem
reescrever as migrations dele.

## 8. Testes previstos

- **Rateio:** soma de cada item exata; bruto de cada parte = total ÷ N ± 1 centavo; desconto da parte ≤ bruto da parte;
  partes de 2 a 20; item de R$ 0,01; desconto e acréscimo; taxa dentro e fora da nota; item por quilo; item de
  R$ 1.000; resultado igual a cada recálculo. Teste de propriedade com milhares de contas aleatórias.
- **Mínimo por parte:** conta de R$ 5,00 em 20 é recusada.
- **Nota da parte:** XML válido no XSD; `qCom × vUnCom` dentro de 1 centavo; quantidades das partes somam a do item;
  CPF da parte; pagamentos da parte com a taxa abatida (dinheiro + cartão).
- **Integração (SEFAZ simulada):** dividir em 3; 1ª paga (nota autorizada, conta ainda dividida); 2ª recusada e
  reenviada; 3ª sem resposta; a mesa só libera no fim; duas partes autorizadas ao mesmo tempo fecham a conta uma vez;
  dividir duas vezes; desfazer bloqueado depois do 1º pagamento; redividir com supervisor; juntar mesa bloqueado;
  trava de turno; CPF inválido numa parte não afeta as outras; pré-conta reimpressa depois de desfazer.
- **Tela:** abrir a mesa sem perguntar pessoas; dividir; cartões das partes; CPF por parte; impressão por parte.
- Validação no navegador local, como nos outros PRs, e no iPhone quando você puder.

## 9. "Sem cupom": nota transmitida, impressão dispensada

Pedido do Eli em 07/12 (versão legítima do que ele queria resolver na operação):

- Ao fechar a conta (ou a parte), o caixa marca **"Sem cupom"** quando o cliente não quer o papel.
- A NFC-e é **emitida e transmitida na hora, sempre**, como qualquer outra; só a impressão do DANFE não acontece.
- A nota fica guardada: "Imprimir cupom" continua disponível na conta fechada, se o cliente pedir depois.
- Padrão: imprimir (o "Sem cupom" é por conta/parte, não uma configuração geral).
- **Contador (P5):** confirmar que SP aceita dispensar a impressão com a concordância do consumidor antes de usar em
  produção.
- Não existe, em nenhuma forma, opção de reter ou deixar de transmitir a nota.

## 10. Fora deste plano

- Dividir **por item** (quem comeu o quê) — opção B, não escolhida.
- Valores diferentes por pessoa (um paga mais): fica para depois; quem quiser pagar diferente paga sem dividir, como
  já funciona.
- Cancelamento da nota de uma parte e contingência: PR (e).

## 11. Decisões para o Eli

| # | Decisão | Recomendação |
|---|---|---|
| D-CD-1 | Partes iguais (diferença de poucos centavos) | **Sim**; valor diferente por pessoa fica para depois |
| D-CD-2 | Desfazer a divisão | **Livre enquanto nenhuma parte tem pagamento** |
| D-CD-3 | Quando sai a nota da parte | **Na hora em que a parte é quitada** (a pessoa sai com o cupom) |
| D-CD-4 | Taxa de serviço na conta dividida | **Dividida igual entre as partes**, fora da nota (padrão atual; segue a P2 do contador) |
| D-CD-5 | Abrir a mesa sem perguntar pessoas | **Sim**; o nº de pessoas aparece no mapa depois de dividir |
| D-CD-6 | Limites | **2 a 20 partes**, **mínimo de R$ 1,00 de produtos por parte** |
| D-CD-7 | Pergunta P4 ao contador (quantidade fracionada) | **Incluir na lista**; bloqueia só a produção |
| D-CD-8 | Autorizar a migration aditiva **só no banco local** e o PR empilhado no #395 | Sem deploy, como os anteriores |
| D-CD-9 | Redividir as partes não pagas depois que outra parte tem nota | **Com senha de supervisor e motivo**, registrado na trilha |
| D-CD-10 | "Sem cupom" (§9) | **Sim**, por conta/parte; padrão imprimir; P5 ao contador antes da produção |

## 12. Revisão independente (07/12)

Corrigido em relação à primeira versão: rateio só do bruto por rodízio contínuo (o guloso "mais longe do alvo" não
garantia o alvo e podia dar desconto maior que o produto); regra única de quantidade (quantidade ÷ N e unitário com 10
casas — a regra pelo preço dividia por zero em cortesia e estourava a tolerância em itens caros); `qTrib`/`vUnTrib`;
travas e idempotência (§6); saída para a mesa presa (D-CD-9); índices parciais e máquina de estados; estorno com nota
em voo; taxa fora da nota com pagamento misto; juntar/transferir bloqueado; divisão versionada sem apagar; tributos
aproximados por parte; mínimo por parte.
