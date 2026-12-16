# Shine PDV: operação configurável por loja

Desenho para aprovação. Nada aqui foi implementado.

## Ideia

Cada loja opera de um jeito. A regra de operação vira **opção da loja**, e não regra fixa no código.

Três princípios:

1. **O padrão é o comportamento de hoje.** Quem não mexer em nada não percebe diferença.
2. **Permitir não é esconder.** Afrouxar uma regra nunca desliga o registro.
3. **Permissão nunca por cargo.** Quem pode o quê continua vindo das permissões.

## Onde fica

Gestão › Cadastros › Configuração, só para quem administra, em quatro blocos: Quem lança, Caixa, Sangria e Autorizações.

## 1. Quem está lançando

A escolha é **por aparelho** (o modo do terminal), porque na mesma loja o caixa e o celular funcionam de formas diferentes.

| Modo | Como entra | Fica registrado |
|---|---|---|
| **Senha do caixa** (novo) | Digita a senha do caixa, sem escolher nome. Vale até sair ou o turno fechar. | O caixa ("Caixa 1") |
| Pessoal | Toca no nome e digita a própria senha, uma vez. | A pessoa |
| Compartilhado | Nome e senha, e de novo depois de um tempo parado. | A pessoa |

No celular (modo Pessoal), o PDV não pergunta quem está lançando depois da entrada. Isso já é assim.

### Como a senha do caixa funciona

- Cada ponto de caixa ganha uma identidade própria, com senha própria e papel (permissões) escolhido pela loja.
- Ela usa o mesmo caminho das pessoas: permissões, bloqueio por senha errada e trilha. Não existe lançamento sem identidade.
- Ela **não autoriza** ação de ninguém. Autorização é sempre de uma pessoa.
- Ela não aparece como pessoa em listas de autorizadores, nem vira usuário do ERP.
- Quem tiver senha própria pode entrar com ela no mesmo aparelho, quando precisar.
- Várias tentativas erradas bloqueiam o caixa; quem administra libera.
- Vale só no modo de caixa "Fixo" (um caixa por ponto). No "Por pessoa", cada um precisa se identificar.

**O que se perde:** uma auditoria chega até o caixa, não até quem estava nele. A tela de configuração diz isso na hora de ligar a opção.

## 2. Quem fecha e quem confere

Uma opção com três valores:

| Valor | Encerrar as vendas e entregar | Conferir |
|---|---|---|
| Separado | Quem tem permissão | Outra pessoa |
| **Quem abriu fecha** (padrão) | Também quem abriu | Outra pessoa |
| Quem abriu fecha e confere | Também quem abriu | Também quem abriu |

- O padrão é "Quem abriu fecha", que é o comportamento anterior: quem abriu já podia encerrar as vendas, e quem entregou nunca conferia. A contagem e a entrega não mudam com a opção.
- A contagem continua às cegas: o esperado só aparece depois de entregar.
- O que foi entregue **não é sobrescrito**. A recontagem é guardada ao lado.
- Diferença no caixa, recontagem que muda o valor ou sangria acima do esperado **já exigem justificativa**, e continuam exigindo.
- Quando o responsável confere o próprio caixa por essa opção, o caixa fica marcado, na tela e no resumo do turno.

## 3. Sangria

| Opção | Valores | Padrão |
|---|---|---|
| Sangria | Ligada / desligada | Ligada |
| Pede a senha de um responsável | Nunca / acima de um valor / sempre | Nunca (como hoje) |
| Valor | R$ | vazio |

- O motivo continua obrigatório.
- O registro guarda quem lançou, quem autorizou (se houve), o valor e a regra em vigor.
- O suprimento fica como está.

## 4. Autorizações

| Ação | Opções | Padrão |
|---|---|---|
| Cancelar item | Pede senha / livre | Pede senha |
| Cancelar a conta | Pede senha / livre | Pede senha |
| Desconto e cortesia | Valor até o qual não pede senha (já existe) | R$ 0,00 (sempre pede) |

- "Livre" dispensa a senha do responsável, não o motivo nem a permissão de lançar.
- O ajuste fica gravado sem autorizador e marcado como "liberado pela regra da loja".
- **Continuam sempre com senha:** estorno e correção de pagamento, retirar a taxa de serviço, refazer a divisão e cancelar nota fiscal. Mexem em dinheiro já recebido ou em documento fiscal.

## 5. Rastreabilidade

Já existe e não se desliga:

- Eventos, ajustes e auditoria não podem ser alterados nem apagados (trava no banco).
- Toda troca de configuração grava quem, quando, o valor antigo e o novo.

A completar:

- **Mostrar as trocas de configuração** na tela de Rastreabilidade. Hoje são gravadas, mas não aparecem no PDV.
- **Travar no banco** a tabela de sangria e suprimento, que hoje não tem a mesma proteção.
- Filtrar por caixa e por "sem autorização".

## Ordem de entrega

| Etapa | Conteúdo | Muda o banco |
|---|---|---|
| 0 | Juntar o lote 3 (mapa de mesas e Balcão) na pilha | Não |
| 1 | Quem fecha e confere; opções de sangria; trava da tabela de sangria | Sim |
| 2 | Cancelar item e conta: com ou sem senha; trocas de configuração na Rastreabilidade | Sim |
| 3 | Senha do caixa | Sim |

A senha do caixa fica por último porque é a maior. As migrations rodam só no banco de teste; nenhum merge ou deploy sem autorização.

## Testes que cada etapa precisa

- O padrão repete o comportamento de hoje.
- Cada valor da opção, permitido e recusado, no servidor (não só na tela).
- A trilha grava o que foi feito e sob qual regra.
- A identidade do caixa nunca autoriza uma ação.

## O que ainda falta na etapa 1

No aparelho, depois que as vendas são encerradas, quem abriu e não administra o PDV não tem tela para entregar nem conferir o caixa (a entrega já era assim antes). Pelo ERP, ou com quem administra, o fluxo funciona. Falta criar essa entrada no aparelho.
