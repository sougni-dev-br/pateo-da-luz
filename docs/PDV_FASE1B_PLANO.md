# PDV — Fase 1B: operadores, modos de caixa e rastreabilidade (para autorização)

Data: 07/12/2026 · Branch: `feat/pdv-fase-1b` (a partir de `feat/pdv-fase-1`, PR #380) · Migration proposta: `20261211090000_pdv_operadores`

**Nada foi implementado ainda.** Este documento é o plano, já revisado uma vez por um revisor independente (os achados estão incorporados; ver §12). A implementação começa só depois de três coisas:

- as decisões da §10;
- a autorização da migration, que será aplicada **só no banco local**, como na Fase 1;
- a autorização da pequena mudança fora do PDV descrita na §5.4.

## 1. Por que esta fase vem antes da Fase 2

Cada casa opera de um jeito:

- **Atendimento calmo:** pelo celular, cada pessoa com o próprio login.
- **Atendimento rápido:** num PC, quase sempre com tela touch.
- **Terminal compartilhado:** alguém liga a máquina, várias pessoas lançam e um responsável fecha o caixa.
- **Caixa por pessoa:** cada um entra com o próprio login, fecha o próprio caixa e entrega ao gestor.

O Pateo ainda tem o efeito sanfona: dias cheios e dias parados.

Hoje o PDV só sabe **quem está logado**. Num terminal compartilhado, tudo cai no nome de uma pessoa só. A regra "ninguém aprova a própria ação" (já em vigor no PR #380) só protege de verdade se o sistema souber quem fez cada ação.

Isso precisa estar resolvido antes da NFC-e (Fase 2): depois que houver nota autorizada, mudar quem registrou a venda fica muito mais caro.

## 2. O que existe hoje (Fase 1), conferido no código

| Onde | Como é hoje | Consequência |
|---|---|---|
| `PdvItemPedido.lancadoPorId`, `PdvPagamento.lancadoPorId`, `PdvAjusteAuditoria.usuarioId` | usuário logado | não sabe quem estava no terminal |
| Trilha | só os ajustes (`PdvAjusteAuditoria`) | lançar, observação, enviar à produção, pré-conta e fechar não deixam rastro |
| `PdvSessao` | exigida só para abrir a comanda; abrir uma sessão fecha as outras do mesmo usuário (`turno.service.ts:210`) | escritas sem sessão; o gerente que abre o PDV no celular derruba a sessão do PC |
| Login do ERP | uma sessão por usuário (409 `SESSION_CONFLICT`, `security/auth.routes.ts`) e queda após 30 min sem uso (`security-utils.ts:22`) | um PC logado na conta de uma pessoa cai sozinho no dia parado e conflita com o celular dela |
| Turno | um turno para a casa inteira; o resumo devolve o valor esperado a quem vê o turno; a sangria acima do esperado é recusada (`turno.service.ts:85-87`) | não há caixa por pessoa; a contagem não é às cegas, e a recusa da sangria revela o esperado |
| Troco | um valor só no pedido (`PdvPedido.trocoValor`) | não dá para saber de qual gaveta saiu o troco; na conta dividida ele nem é gravado |
| PIN de supervisor | bcrypt, lista de PINs fracos, 5 erros bloqueiam **aquele supervisor** por 15 min | está bom; esta fase **não** mexe nisso |
| FKs para `User` | a Fase 1 não tem nenhuma; os ids são conferidos pelo serviço | esta fase segue o mesmo padrão (§4.5) |

## 3. O que a Fase 1B entrega

### 3.1 Dois modos de terminal

| Modo | Para quem | Quem está logado | Quem fez a ação |
|---|---|---|---|
| **Individual** | celular do atendente, caixa de quem trabalha sozinho | a própria pessoa | a pessoa logada; nada muda na tela |
| **Compartilhado** | PC do salão ou do caixa, touch | a **conta do terminal** (ex.: "PC do salão"), não uma pessoa | quem digitou o **código de operador** |

**A conta do terminal** é um usuário criado na tela de Usuários que já existe, com uma única permissão: lançar no PDV (`pdv` criar e editar). Ela não supervisiona, não mexe no turno nem nos cadastros e não vê nenhum outro menu. O PDV **recusa vincular** ao terminal uma conta que tenha qualquer outra permissão.

Isso resolve três problemas de uma vez:

- quem digita o código no PC não herda permissões de gerente;
- não há mais conflito com o login da pessoa no celular;
- o PC não depende de uma pessoa logada.

O tempo de inatividade dessa conta é próprio (§5.4).

**O código de operador:**

- **Gerado pelo sistema**, com 6 dígitos aleatórios. Ninguém escolhe o próprio código, então não existe mensagem de "código já em uso" que entregue o código de outra pessoa.
- É mostrado **uma vez**, à própria pessoa, logada no celular. Ela pode pedir outro, também gerado. O gestor pode bloquear ou zerar, mas nunca vê o código.
- **Identifica, não autoriza.** Desconto, cancelamento, estorno e remoção da taxa continuam pedindo o PIN de supervisor.
- Quem se identifica precisa estar ativo e ter permissão de lançar no PDV. Isso é conferido **a cada ação**, não só na hora de digitar o código.

**Na tela do terminal compartilhado:**

- O teclado **"Quem está lançando?"** ocupa a tela, com botões grandes.
- No topo fica **"Lançando como: Atendente A · trocar"**.
- A identificação vale por uma **janela** (D2), renovada a cada ação. "Trocar", ou a janela vencer, pede o código de novo **sem perder o rascunho**.
- A identificação ativa fica guardada no servidor (§4.2), não só num token. Assim, o bloqueio do código pelo gestor ou o "trocar" valem **na hora**.

**Ações de gestão** (abrir e fechar turno, conferir caixa, cadastros, PIN, código) **não acontecem no modo compartilhado.** São feitas com login individual: no celular do gestor ou num PC em modo individual.

**Autoaprovação:** o supervisor não pode ser **nem o operador identificado nem a conta logada**. Com a conta do terminal, a conta logada nunca é supervisora; a segunda condição só protege contra um terminal mal configurado.

### 3.2 Dois modos de caixa

| Modo | Como funciona |
|---|---|
| **Caixa único** (o atual) | Um caixa por turno. Cada pagamento é registrado em nome de quem recebeu. No fim, um responsável **entrega** com contagem às cegas e o turno pode fechar. A **conferência por outra pessoa** pode ficar para depois (fim de noite com uma pessoa só) e aparece como pendência até ser feita. |
| **Caixa por operador** | Cada pessoa abre o próprio caixa com fundo de troco, recebe e faz sangria nele, e **entrega** com contagem às cegas. O gestor **confere**, podendo recontar, e quem confere não pode ser quem entregou. O turno só fecha quando todos os caixas foram entregues; a conferência segue a mesma regra do caixa único. |

O modo é **copiado para o turno quando ele abre** e não muda com o turno aberto.

**Contagem às cegas garantida pela API, não só pela tela:**

- O valor esperado e a diferença só saem do servidor depois da entrega, e só para quem tem permissão de aprovar no turno.
- A sangria acima do esperado **deixa de ser recusada**, porque a recusa revelava o esperado. Ela é aceita e marcada para o gestor.
- Um teste de API prova que o esperado não sai antes da entrega.

**O esperado de cada caixa** soma os pagamentos **aprovados naquele caixa**, com o troco **de cada pagamento**. Isso vale também para conta ainda aberta: se alguém recebeu e entregou o caixa antes de a conta fechar, não aparece diferença falsa. O troco por pagamento também resolve a pendência da Fase 1 "troco da conta dividida não gravado".

### 3.3 Trilha completa

- Toda ação do PDV gera um **evento** que o banco impede de alterar ou apagar.
- **Que ações:** abrir conta, lançar item (um evento por item), observação, pessoas, enviar à produção, pré-conta, pedir a conta, transferir, juntar, desconto, acréscimo, taxa, CPF/CNPJ, cancelar, receber, estornar, fechar a conta, abrir caixa, sangria, suprimento, entregar, conferir, sessões, identificações e falhas de identificação.
- **O que cada evento grava:**
  - hora;
  - terminal e sessão, quando houver;
  - conta logada;
  - **quem fez**;
  - como se identificou;
  - quem autorizou;
  - motivo;
  - antes e depois.
  - **Nunca** grava o CPF completo, o PIN ou o código.
- Cada conta ganha a aba **"Histórico"**, com a linha do tempo em linguagem simples, por exemplo: "19:42 · Atendente B lançou 2× Prato executivo · PC do salão".
- **Consulta de rastreabilidade** (somente leitura): filtros por dia, turno, operador, terminal e tipo, e exportação em CSV.

### 3.4 Pendências da Fase 1 que esta fase fecha

| Pendência | Como fecha |
|---|---|
| Escritas sem sessão | toda escrita de atendimento exige sessão válida (§5.2), com a lista explícita de rotas isentas |
| Sem triggers anti-DELETE | triggers em venda, item, pagamento, ajuste e evento (§4.4) |
| Fechamento de turno não é às cegas | §3.2, garantido pela API |
| Sessão presa num terminal | o gestor encerra, com motivo e evento |
| Sem limite de tentativas no código | §4.4 |
| Troco da conta dividida não gravado | troco por pagamento (§4.3) |

**Ficam para depois, de propósito:**

- CPF mascarado na API: um PR pequeno separado, antes da Fase 2.
- Numeração de comanda de balcão.
- Vínculo do operador com o cadastro de funcionários do RH (gorjeta por atendente).

## 4. Migration `20261211090000_pdv_operadores`

**Só toca tabelas do PDV.** Datas em `TIMESTAMP(3)`, como no resto do PDV. Ids de usuário sem FK para `User`, também como na Fase 1: o serviço confere que o usuário existe. Antes do preenchimento, uma consulta procura ids órfãos; se houver algum, a migration para e avisa.

### 4.1 Enums novos

| Enum | Valores |
|---|---|
| `PdvModoTerminal` | INDIVIDUAL, COMPARTILHADO |
| `PdvModoCaixa` | UNICO, POR_OPERADOR |
| `PdvCaixaStatus` | ABERTO, ENTREGUE, CONFERIDO |
| `PdvIdentificacaoForma` | LOGIN, CODIGO |
| `PdvEventoTipo` | os da §3.3 (lista fechada na implementação) |

### 4.2 Tabelas novas

**`PdvCodigoOperador`**: o código de quem lança.

- **Colunas:** `userId` (PK), `codigoHmac` (UNIQUE), `ativo`, `geradoEm`.
- **Como guarda o código:** HMAC-SHA256 com uma chave do servidor (`PDV_CODIGO_PEPPER`, só em variável de ambiente, `<REDACTED>`).
- **Por que HMAC:** o servidor precisa achar a pessoa só pelo código, o que o bcrypt não permite. O HMAC permite, e sem a chave não dá para reverter.
- **Unicidade:** como o código é gerado, o servidor sorteia outro até achar um livre, sem que ninguém veja a colisão.

**`PdvIdentificacao`**: quem está lançando agora em cada sessão compartilhada.

- **Colunas:** `id`, `sessaoId`, `operadorId`, `criadaEm`, `expiraEm`, `revogadaEm`.
- **Regras:**
  - uma identificação ativa por sessão (índice único parcial em `sessaoId` onde `revogadaEm IS NULL`);
  - a renovação acontece dentro da transação da ação.

**`PdvCaixa`**: a gaveta do turno.

- **Colunas:**
  - `id`, `turnoId`, `responsavelId`, `modo`, `fundoTroco` e `status`;
  - `abertoEm`, `entregueEm`, `entreguePorId`, `conferidoEm` e `conferidoPorId`;
  - `legado` e `observacao`.
- **Regras:**
  - `UNIQUE (turnoId, responsavelId)`;
  - um caixa só no modo único: `UNIQUE (turnoId) WHERE modo = 'UNICO'`;
  - CHECK por status: ENTREGUE ou CONFERIDO exigem `entreguePorId` e `entregueEm`; CONFERIDO exige `conferidoPorId`, `conferidoEm` e (`legado` **ou** `conferidoPorId <> entreguePorId`).

**`PdvEvento`**: a trilha. Só aceita inclusão.

- **Colunas:**
  - `id`, `chave` (UNIQUE), `em` e `tipo`;
  - `turnoId`, `caixaId`, `pedidoId`, `comandaId`, `itemId` e `pagamentoId`, opcionais;
  - `terminalId` e `sessaoId`, nulos nas ações de gestão;
  - `usuarioSessaoId` e `operadorId`;
  - `forma` (`PdvIdentificacaoForma`);
  - `supervisorId`, `motivo`, `antes` e `depois` (JSONB).
- **A chave:** é derivada do `clientId` da ação (`<clientId>:evt:<n>`), de modo que reenviar a mesma ação não duplica o evento.
- **Índices:** `(pedidoId, em)`, `(turnoId, em)`, `(operadorId, em)` e `(terminalId, em)`.
- **FKs** com `ON UPDATE RESTRICT`, para o banco nunca gerar um UPDATE em evento.

### 4.3 Colunas novas em tabelas do PDV

| Tabela | Colunas |
|---|---|
| `PdvTerminal` | `modo` (default INDIVIDUAL), `janelaSegundos`, `contaTerminalId`, `segredoAparelhoHash` (o terminal fica preso ao aparelho, §4.4) |
| `PdvConfiguracao` | `modoCaixa` (default UNICO) |
| `TurnoCaixa` | `modoCaixa` (copiado na abertura) |
| `PdvItemPedido`, `PdvPagamento`, `PdvAjusteAuditoria`, `TurnoCaixaMovimento` | `operadorId` |
| `PdvPagamento` | `caixaId`, `trocoValor` |
| `TurnoCaixaMovimento` | `caixaId`, `acimaDoEsperado` (sangria marcada para o gestor) |
| `TurnoCaixaContagem` | `caixaId`, `contadoConferencia` (recontagem do gestor). Unicidade `(caixaId, forma)` no lugar de `(turnoId, forma)` |

**Preenchimento (só banco local):**

- `operadorId` recebe o valor de `lancadoPorId` ou de `usuarioId`.
- Cada turno existente ganha um `PdvCaixa` com o modo UNICO e `legado = true`, e com o status do turno: turno fechado vira CONFERIDO legado, com `entreguePorId` e `conferidoPorId` iguais a quem fechou. Pagamentos, movimentos e contagens passam a apontar para esse caixa.
- `PdvPagamento.trocoValor`: o troco do pedido vai para o último pagamento em dinheiro desse pedido.
- Depois do preenchimento, as colunas viram NOT NULL.
- `TurnoCaixa.fundoTroco` e `PdvPedido.trocoValor` deixam de ser lidos e ficam para remoção numa fase seguinte, sem migration destrutiva agora.

### 4.4 Regras garantidas pelo banco e pelo serviço

| Regra | Onde |
|---|---|
| Evento não se altera nem se apaga | trigger `BEFORE UPDATE OR DELETE` e `BEFORE TRUNCATE` em `PdvEvento` |
| Venda, item, pagamento e ajuste não se apagam | trigger `BEFORE DELETE` e `BEFORE TRUNCATE` |
| Testes continuam limpando o banco | a suíte desliga essas triggers **só no banco cujo nome termina em `_teste`**, antes do `TRUNCATE`, e as religa depois. `PdvEvento` e `PdvCaixa` entram na lista de tabelas da limpeza |
| Terminal preso ao aparelho | o cadastro do terminal gera um segredo que fica gravado no navegador daquele aparelho; o servidor guarda só o hash. Abrir sessão num terminal compartilhado exige o segredo, e um aparelho qualquer não "vira" o PC do salão |
| Tentativas de código | espera progressiva (1 s, 2 s, 4 s… até 60 s) em vez de bloqueio duro, que travaria o salão num dia cheio. Contadores por terminal, por conta e um global por hora. Passou do limite global, o gestor recebe um aviso. Toda falha vira evento |
| PIN de supervisor | continua como está: bloqueio **por supervisor**. Não passa a ser por terminal, o que daria tentativas extras a cada terminal |
| Quem autoriza não é quem opera | serviço: o supervisor não pode ser o operador nem a conta logada |
| Quem confere não é quem entregou | CHECK em `PdvCaixa` e serviço |
| Esperado só depois da entrega | serviço, com teste de API |
| Modo de caixa não muda com turno aberto | serviço |
| Ação, colunas e evento juntos | mesma transação: se o evento falhar, a ação não acontece |

### 4.5 Permissões (UPSERT idempotente)

Nenhum menu novo.

| Ação | Permissão |
|---|---|
| Ver e gerar o próprio código | `pdv` criar, com login individual |
| Bloquear ou zerar código, configurar terminal e conta do terminal, encerrar a sessão de outra pessoa | `pdv-cadastros` admin |
| Entregar o próprio caixa | `pdv-turno` criar |
| Conferir caixa e ver o esperado | `pdv-turno` aprovar |
| Consulta de rastreabilidade | `pdv-turno` ver |

No modo compartilhado, o servidor confere a permissão **do operador identificado** e também a da conta do terminal. Nenhum dropdown fica vazio em silêncio: sem operador com código, o terminal mostra o aviso e o caminho para cadastrar.

## 5. Backend

### 5.1 Serviços novos

| Serviço | O que faz |
|---|---|
| `identificacao.service.ts` | gera o código; identifica; renova e revoga a identificação; bloqueia ou zera |
| `evento.service.ts` | `registrarEvento(tx, …)`, chamado por todos os serviços dentro da transação |
| `caixa.service.ts` | abrir; sangria e suprimento; entregar às cegas; conferir com recontagem; esperado por caixa |

### 5.2 Sessão obrigatória, com isenções explícitas

**Exigem sessão válida** (`X-Pdv-Sessao`: aberta, do terminal informado, do turno aberto e, no modo compartilhado, com identificação ativa):

- abrir conta;
- lançar, observação, pessoas e enviar;
- pré-conta, que passa de GET para **POST** para registrar a impressão;
- pedir a conta;
- transferir e juntar;
- desconto, acréscimo, taxa e CPF/CNPJ;
- cancelar;
- receber e estornar;
- fechar a conta.

**Isentas** (feitas com login individual; o evento grava terminal e sessão como nulos):

- abrir e fechar o turno;
- abrir, entregar e conferir caixa;
- sangria e suprimento;
- cadastros;
- PIN e código;
- abrir e encerrar sessão;
- consultas.

**Ganham `clientId`**, para não duplicar evento quando reenviadas: pedir a conta, pessoas, enviar, observação, consumidor, fechar e pré-conta. Os serviços que hoje não recebem o `Autor` passam a receber.

### 5.3 Sessão do PDV

Abrir uma sessão **não fecha mais** as sessões do mesmo usuário em outros terminais. A regra passa a ser uma sessão aberta por terminal, que já existe no banco. Assim, o gerente abrir o PDV no celular não derruba o PC.

### 5.4 Mudança fora do PDV (precisa de autorização própria)

A queda por inatividade de 30 minutos fica em `security/security-utils.ts`. A **conta do terminal** precisa de um tempo próprio, senão o PC do salão cai sozinho a cada dia parado.

Proposta: quando a conta logada estiver vinculada a um `PdvTerminal` compartilhado, a inatividade dela passa a ser `PDV_TERMINAL_INATIVIDADE_HORAS` (padrão 12 h). Seria uma leitura a mais e um ramo a mais, sem mudar nada para as outras contas, com testes de que as contas comuns continuam caindo em 30 min.

Se não for autorizada, a alternativa é o PC pedir o login da conta do terminal de novo depois de 30 minutos parado, o que funciona mas incomoda.

**Continua intocado:** Agile, faturamento do dia, Caixa Operacional Diário, estoque, DRE e Cartões.

## 6. Telas

| Tela | Muda |
|---|---|
| Terminal compartilhado | teclado "Quem está lançando?" (botões grandes, touch); chip "Lançando como … · trocar"; janela vencida não perde o rascunho; aviso claro se não houver operador com código |
| Conta | aba **Histórico** |
| Turno do caixa | caixa único: entregar às cegas e, depois, a conferência (pode ficar pendente). Caixa por operador: "Meu caixa" (abrir, sangria, entregar) e "Caixas do turno" para o gestor (status, conferir, recontagem, diferença) |
| Cadastros › Terminais | modo, janela, conta do terminal, "preparar este aparelho" (grava o segredo) |
| Cadastros › Operadores | quem pode lançar, se tem código, último uso; bloquear ou zerar |
| Meu código | a pessoa vê o código gerado uma vez e pode gerar outro |
| Rastreabilidade | filtros e CSV |

Os alvos de toque têm no mínimo 44 px. No celular em modo individual, nada novo entra no caminho do atendimento.

## 7. Testes

**Código e identificação:**
- o código é gerado e único, sem mensagem de "em uso";
- a espera progressiva funciona e os três contadores funcionam;
- falhas viram evento;
- identificação revogada ou vencida é recusada;
- bloqueio do código pelo gestor vale na hora;
- operador inativo ou sem permissão é recusado a cada ação.

**Permissões:**
- no modo compartilhado, operador sem `pdv` criar é recusado;
- a conta do terminal não consegue PIN, código, turno, cadastros nem conferência;
- o PDV recusa vincular uma conta com outra permissão.

**Autoaprovação:**
- supervisor igual ao operador é recusado;
- supervisor igual à conta logada é recusado;
- outra pessoa autoriza.

**Sessão:**
- rota de atendimento sem sessão, com sessão de outro terminal ou com sessão de turno fechado é recusada;
- rotas isentas funcionam sem sessão;
- abrir sessão no celular não derruba o PC;
- terminal compartilhado sem o segredo do aparelho é recusado.

**Eventos:**
- cada ação gera os eventos certos (um por item lançado), na mesma transação;
- falha simulada no evento desfaz a ação;
- reenvio com o mesmo `clientId` não duplica.

**Triggers:** recusam UPDATE, DELETE e TRUNCATE onde devem, e a limpeza dos testes continua funcionando no banco `_teste`.

**Caixa:**
- **Às cegas:** a API não devolve o esperado antes da entrega.
- **Sangria acima do esperado:** é aceita e fica marcada para o gestor.
- **Esperado por caixa:** confere com o troco por pagamento e com conta ainda aberta.
- **Caixa único:** fecha o turno com a conferência pendente.
- **Caixa por operador:** quem entregou não confere.
- **Recontagem:** fica gravada.
- **Modo de caixa:** não muda com turno aberto.

**Não regressão:** o fluxo inteiro da Fase 1 continua passando no caixa único.

**Migration:**
- o preenchimento roda em cópia do banco local com os dados da Fase 1, incluindo turno fechado (legado);
- ids órfãos fazem a migration parar.

**Fora do PDV (se a §5.4 for autorizada):** contas comuns continuam caindo em 30 minutos.

**Telas:** teclado e janela; Histórico; entrega às cegas; avisos.

**Suítes completas** de backend e frontend, `tsc` e build.

## 8. Validação e entrega

**Fluxo no Chrome com a extensão:**
- PC compartilhado com a conta do terminal e dois operadores de teste fictícios lançando na mesma conta;
- o atendente pede um desconto e um supervisor de verdade autoriza;
- tentativa de autoaprovação recusada;
- tentativa de ação de gestão no PC compartilhado recusada;
- Histórico mostrando quem fez o quê;
- caixa por operador com entrega às cegas e conferência por outra pessoa;
- caixa único sem regressão;
- consulta e CSV.

**Telas:** 1366 de largura (o máximo desta máquina; 1440×900 não é possível) e 390×844 no iframe do mesmo Chrome, **declarando os limites**. Falta celular real.

**Diff:** prova de que Agile, faturamento do dia, `Cash.tsx`, estoque, DRE e Cartões ficaram intocados, e de que a única mudança fora do PDV é a da §5.4, se autorizada.

**Entrega:** relatório e `ROLLBACK.md` (que remove as triggers antes de qualquer reversão). **Sem deploy.** Depois, parar.

**Em 3 PRs empilhados**, cada um revisado e validado:
- (a) migration, eventos, sessão obrigatória e triggers;
- (b) modo compartilhado, conta do terminal e código;
- (c) caixa por operador, contagem às cegas e consulta.

## 9. O que muda para quem opera no Pateo

**Celular:** nada no caminho do atendimento. Ganha a aba Histórico.

**PC compartilhado:**
- liga, já está na conta "PC do salão";
- quem vai lançar digita os 6 dígitos;
- lança à vontade enquanto a janela estiver aberta;
- a próxima pessoa toca em "trocar".

**Fim do turno:** quem fecha conta a gaveta sem ver o esperado. Quem confere vê a diferença.

## 10. Decisões para o Eli

| # | Pergunta | Recomendação |
|---|---|---|
| D1 | Modo de caixa do Pateo hoje | **Caixa único**, que é como o Caixa Operacional Diário funciona. O caixa por operador fica pronto para quando quiser |
| D2 | Janela da identificação no PC compartilhado | **90 segundos**, renovados a cada ação, mais o "trocar" |
| D3 | Código | **6 dígitos gerados pelo sistema** (seguro e ainda rápido no touch). A alternativa, nome + 4 dígitos escolhidos, é mais lenta |
| D4 | Conferência do caixa único | Pode ficar **pendente** e ser feita por outra pessoa depois. Mais rígido: o turno só fecha conferido |
| D5 | Atendente sem caixa recebe pagamento? | **Caixa único: sim**, em nome de quem recebeu. **Por operador: só quem tem caixa aberto** |
| D6 | Operador precisa de login no ERP? | **Sim nesta fase**. Cada pessoa tem um usuário só com as permissões do PDV (a tela "duplicar usuário" ajuda) |
| D7 | Tempo próprio de inatividade para a conta do terminal (§5.4, fora do PDV) | **Autorizar, com 12 h** |

## 11. Riscos

| Risco | Contenção |
|---|---|
| Na janela de 90 s, outra pessoa lança no nome de quem se identificou | janela curta, chip visível, "trocar" num toque; ajustável por terminal |
| Código visto por cima do ombro | não autoriza nada sensível; a pessoa gera outro na hora; tudo fica preso ao terminal e registrado |
| Conta do terminal com permissão demais | o PDV recusa o vínculo, e há teste |
| Mudar a contagem do turno para o caixa quebra a Fase 1 | preenchimento em cópia do banco local; teste de não regressão do caixa único |
| A trilha cresce | índices por data; arquivamento depois (volume baixo no Pateo) |
| Fase grande | 3 PRs empilhados (§8) |

## 12. Revisão independente deste plano

A primeira versão foi revisada antes de chegar ao Eli. Mudou:

| Achado | O que mudou |
|---|---|
| Quem digitava o código no PC herdava as permissões da conta logada, até para trocar o PIN do gerente | conta do terminal só com lançar; gestão só com login individual; permissão do operador conferida |
| O código escolhido pela pessoa e único revelava o código alheio ("já em uso") | código gerado pelo sistema, com 6 dígitos |
| Com o PC logado no gerente, a autoaprovação ficava presa a 4 dígitos | o supervisor não pode ser nem o operador nem a conta logada |
| O bloqueio por terminal era fácil de contornar e travava o salão | espera progressiva, 3 contadores, terminal preso ao aparelho |
| Um token sem estado não se revogava | identificação guardada no servidor (`PdvIdentificacao`) |
| "Toda escrita com sessão" quebrava turno e gestão; a pré-conta era GET | lista de isenções; pré-conta vira POST |
| O evento sem `clientId` em várias rotas | chave derivada; `clientId` nas rotas que faltavam |
| O índice do caixa único dependia de outra tabela | modo copiado para turno e caixa |
| O preenchimento de turnos fechados não cabia no CHECK | caixa legado e CHECK por status |
| A contagem às cegas só valia na tela; a sangria revelava o esperado | esperado escondido na API; sangria aceita e marcada |
| O troco estava só no pedido e a conta aberta dava diferença falsa | troco por pagamento; esperado por caixa |
| Caixa único com uma pessoa só nunca fechava; não havia recontagem | conferência pendente; `contadoConferencia` |
| O login único e a queda de 30 min derrubavam o PC compartilhado | conta do terminal; inatividade própria (§5.4); abrir sessão não derruba outras |
| TRUNCATE escapava das triggers e o `ON UPDATE CASCADE` | `BEFORE TRUNCATE`, `ON UPDATE RESTRICT`, limpeza só no `_teste` |
| Afirmações erradas: lista de PINs fracos, limite do PIN, FKs para `User`, tipo de data | corrigidas na §2 e na §4 |

## 13. Para autorizar

1. As decisões D1–D7 (ou "siga as recomendações").
2. A migration `pdv_operadores` **no banco local**, com o preenchimento da §4.3.
3. A mudança fora do PDV da §5.4 (D7).
