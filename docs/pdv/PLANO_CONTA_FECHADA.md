# PDV — plano para corrigir conta já fechada

Status: em 10/12/2026 o dono aceitou as quatro recomendações (D1 a D4). Entrega 1 pronta (PR 450); Entrega 2 ("cancelar e refazer") pronta e revisada. Base: `feat/pdv-relatorios-calculo` (`ebff8ba2`).

## 1. O que o PDV faz hoje (conferido no código)

| Situação | Hoje |
|---|---|
| Forma de pagamento errada, percebida depois de fechar | **Não há correção.** O estorno só vale com a conta aberta |
| Item ou valor errado, até 30 minutos, com NFC-e | Cancela a nota; a conta inteira vira **cancelada**, os pagamentos são estornados e é preciso lançar tudo de novo |
| Conta dividida, até 30 minutos | Cancela só a nota da parte, que volta aberta |
| Depois de 30 minutos | Não cancela; registra ocorrência para o contador |
| Conta fechada sem cupom | Não há cancelamento nem correção |

## 2. Entregas propostas

### Entrega 1 — corrigir o pagamento de conta fechada
O erro mais provável no dia: passou no crédito e foi marcado débito, ou na outra maquininha.

- Muda forma, maquininha, NSU e autorização. **O total não muda.**
- Nada é apagado nem editado: o pagamento antigo fica estornado e um novo é lançado, na mesma operação.
- Senha de supervisor (outra pessoa), motivo da lista e registro na rastreabilidade.
- Só com o caixa daquele pagamento aberto, porque a correção muda o dinheiro esperado na gaveta.
- Banco: tipo novo de ajuste na trilha; migration só de acréscimo, a confirmar na implementação.
- A nota já emitida continua com a forma antiga. O relatório marca a venda como "pagamento corrigido".

### Entrega 2 — "cancelar e refazer"
- Depois de cancelar a nota (dentro dos 30 minutos), um botão abre uma conta nova com os mesmos itens, cortesias e desconto, para só ajustar o que estava errado.
- A conta cancelada continua cancelada e visível; as duas ficam ligadas na trilha.
- A conta nova não manda comanda de produção de novo para os itens já preparados.
- Os pagamentos são lançados novamente.

### Fora do escopo
- Qualquer mudança em nota depois do prazo.
- Reter, atrasar ou ocultar transmissão de nota.

## 3. Decisões do dono

| # | Pergunta | Recomendação |
|---|---|---|
| D1 | Começar pela correção do pagamento (Entrega 1)? | Sim |
| D2 | Depois do caixa entregue, a correção é permitida? | Não: vira ocorrência para quem confere |
| D3 | Conta fechada sem cupom pode ser cancelada depois? | Não: só corrigir o pagamento. Cancelar venda sem nota depois de fechada abre espaço para sumir com dinheiro |
| D4 | Fazer o "cancelar e refazer"? | Sim, depois da Entrega 1 |

## 4. Para o contador
A NFC-e leva a forma de pagamento. Quando o PDV corrige só o registro interno, a nota fica diferente do que foi recebido. É preciso saber se basta o registro, se a nota deve ser cancelada e refeita quando ainda está no prazo, ou se há outro procedimento.

## 5. Como validar
Testes antes do código, banco de teste, um dia fictício em que o total cobrado continua igual à soma das formas depois da correção, conferência na loja local e revisão independente.
