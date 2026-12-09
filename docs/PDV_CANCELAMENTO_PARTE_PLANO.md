# PDV: cancelar o cupom de uma parte da conta dividida (para decisão)

Data: 09/12/2026 · Exemplos fictícios.

**Decidido pelo Eli em 09/12:** peças A e B (C fica de fora), pagamentos ficam na parte, conta fechada reabre só com o
turno aberto. Implementado sem migration e sem deploy. A pergunta P-CP ao contador segue pendente.
Se o turno encerrar entre a SEFAZ registrar o cancelamento e o PDV gravar, a parte não reabre e vira ocorrência.

## 1. Como é hoje

| Situação | O que o PDV faz |
|---|---|
| Conta sem divisão, até 30 min | Cancela a nota, a conta e estorna os pagamentos (com supervisor) |
| Parte de conta dividida, qualquer hora | **Não cancela.** Só oferece "Ocorrência" para o contador |

Há um defeito ligado a isso: a ocorrência de uma parte registrada **dentro** dos 30 minutos aparece no zip do contador
como "Pedido de cancelamento depois dos 30 minutos". O texto está errado nesse caso.

## 2. Situações reais

1. **Cupom errado, dinheiro certo.** CPF trocado ou esquecido; forma de pagamento lançada errada.
2. **Mesa inteira errada.** Item lançado errado, descoberto depois que uma ou mais pessoas já pagaram.
3. **Uma pessoa não vai pagar.** A cobrança daquela parte some (cortesia, cobrança em dobro) e as outras ficam.

## 3. Proposta

### Peça A: reabrir a parte (recomendada, resolve a situação 1)

1. No Caixa › Cupons, "Cancelar" no cupom da parte, dentro dos 30 minutos, com justificativa e PIN de supervisor.
2. A SEFAZ cancela aquela nota. As notas das outras pessoas não mudam.
3. A parte volta a **aberta**, com os pagamentos que já tinha. Nenhum dinheiro se move sozinho.
4. O operador então corrige o que for preciso e fecha a parte de novo, o que emite uma nota nova:
   - CPF: troca o CPF e fecha;
   - forma de pagamento: estorna o pagamento (com supervisor, como hoje), recebe de novo e fecha.
5. Se a conta já tinha fechado, ela volta a "dividida" e reaparece na mesa. Fecha sozinha quando a parte concluir.

Os itens e o valor da parte não mudam, então o rateio continua o mesmo.

### Peça B: cancelar a conta dividida inteira (resolve a situação 2)

Usa a peça A: cancela-se o cupom de cada parte já fechada e estornam-se os pagamentos. Quando nenhuma parte tiver
nota viva nem pagamento, "Desfazer divisão" passa a ser aceito (hoje recusa se já houve qualquer nota). A conta volta
a ser uma conta aberta comum e valem as ações que já existem: corrigir item, ou cancelar a conta com supervisor.

Limite: cada nota tem o seu próprio prazo de 30 minutos. Se a primeira pessoa pagou há 40 minutos, o cupom dela já
não cancela; fica a ocorrência para o contador, e a conta não pode ser cancelada inteira.

### Peça C: tirar a cobrança de uma só parte (situação 3)

**Não recomendo agora.** Muda o total da conta, pede um status novo na parte (com migration) e mexe nos relatórios do
turno e do dia. Só vale se acontece de verdade no salão.

## 4. O que continua igual

- Prazo de 30 minutos, contado pela nota de cada parte. Depois disso, só ocorrência.
- Mesma permissão de cancelar e o PIN de outra pessoa.
- SEFAZ recusou ou não respondeu: nada muda no PDV.
- Pagamento de caixa já entregue não é estornado.
- Parte com original em contingência esperando substituição (110112): resolve a substituição antes.

## 5. Cuidados técnicos (para a implementação)

| Ponto do código | O que precisa mudar |
|---|---|
| `cancelamento.service.ts` | Hoje cancela a conta toda e estorna todos os pagamentos; para parte, só reabre a parte. A reconciliação em segundo plano passa pela mesma gravação e precisa do mesmo desvio |
| Fila por conta (`umaPorConta`) | Usar a parte como chave, como a emissão já faz |
| `concluirDivisaoSeCompleta` | O evento "conta fechada" tem chave única por conta: fechar pela segunda vez colidiria |
| Lista de cupons (`cupomPorConta`) | Mostra uma nota por parte; a cancelada sumiria quando a nova fosse autorizada. Mostrar as duas |
| `desfazerDivisao` | Hoje recusa se já houve qualquer nota; passa a olhar só nota viva |
| Mesa | Entre o fechamento e a reabertura a mesa pode ter sido ocupada: a conta reaberta aparece como segunda comanda |
| Turno | Reabrir só com o turno da conta aberto. Turno fechado: só ocorrência |
| Banco | Em princípio sem migration (a conferir: se o histórico precisar de um tipo de evento novo, é uma migration aditiva, só local) |

Testes previstos: parte cancelada e reemitida; conta já fechada reabrindo e fechando outra vez; caixa já entregue;
SEFAZ recusando e sem resposta; queda entre a SEFAZ registrar e o PDV gravar; duas partes canceladas ao mesmo tempo;
cancelar a conta inteira; resumo do turno antes e depois.

## 6. Decisões do Eli

| # | Pergunta | Recomendo |
|---|---|---|
| D-CP-1 | Quais situações cobrir: só A; A e B; ou A, B e C? | **A e B** |
| D-CP-2 | Ao cancelar o cupom da parte, os pagamentos ficam na parte (estorno só se o operador pedir)? | **Sim** |
| D-CP-3 | Conta já fechada pode reabrir, voltando para a mesa? | **Sim**, só com o turno aberto |
| D-CP-4 | Corrigir já o texto errado da ocorrência, antes da peça A? | **Não**: a peça A resolve o caso |

## 7. Pergunta ao contador

**P-CP:** depois do consumo, dentro dos 30 minutos, pode cancelar a NFC-e e emitir outra para corrigir CPF ou forma
de pagamento? A peça A parte desse uso; confirmar antes de ir para produção.
