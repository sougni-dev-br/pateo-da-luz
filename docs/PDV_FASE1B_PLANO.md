# PDV — Fase 1B: operadores, caixas, rastreabilidade e resumo do dia (para autorização)

Data: 07/12/2026 · Branch: `feat/pdv-fase-1b` (a partir de `feat/pdv-fase-1`, PR #380) · Migration proposta: `20261211090000_pdv_operadores`

**Nada foi implementado ainda.** Este documento é o plano. Ele foi revisado uma vez por um revisor independente (§13) e incorpora as decisões do Eli de 07/12/2026 (§11), inclusive o login próprio do PDV (D7, §3.2).

A implementação começa só depois de três autorizações:

1. a migration, que será aplicada **só no banco local**, como na Fase 1;
2. as mudanças fora do PDV descritas na §6 (agora só a rota do PDV fora do login do ERP e, se houver provedor, o e-mail);
3. as escolhas que ainda faltam na §11.

## 1. Por que esta fase vem antes da Fase 2

O sistema é pensado para atender **outros restaurantes também**, e cada casa opera de um jeito:

- atendimento calmo pelo celular, cada pessoa com o próprio login;
- atendimento rápido num PC, quase sempre com tela touch;
- terminal compartilhado, em que várias pessoas lançam e um responsável fecha;
- **um ou mais caixas** (por exemplo, salão e bar), ou um caixa por pessoa, que fecha e entrega ao gestor.

O Pateo ainda tem o efeito sanfona: dias cheios e dias parados.

Hoje o PDV só sabe **quem está logado**. A regra "ninguém aprova a própria ação" (em vigor no PR #380) só protege de verdade se o sistema souber quem fez cada ação.

Isso tem que estar resolvido antes da NFC-e (Fase 2): depois que houver nota autorizada, mudar quem registrou a venda fica muito mais caro.

**Fora desta fase:** várias empresas separadas no mesmo banco (multiempresa). O padrão do ERP hoje é uma operação só. Cada restaurante novo terá a própria instalação e configurará o PDV pelas telas desta fase.

## 2. O que existe hoje (Fase 1), conferido no código

| Onde | Como é hoje | Consequência |
|---|---|---|
| `lancadoPorId` (itens e pagamentos), `usuarioId` (ajustes) | usuário logado | não sabe quem estava no terminal |
| Trilha | só os ajustes (`PdvAjusteAuditoria`) | lançar, observação, enviar à produção, pré-conta e fechar não deixam rastro |
| `PdvSessao` | exigida só para abrir a comanda; abrir uma sessão fecha as outras do mesmo usuário (`turno.service.ts:210`) | escritas sem sessão; o gerente que abre o PDV no celular derruba o PC |
| Login do ERP | uma sessão por usuário (409 `SESSION_CONFLICT`) e queda depois de 30 minutos sem uso (`security-utils.ts:22`) | um PC logado na conta de uma pessoa cai sozinho no dia parado e conflita com o celular dela |
| Turno | um caixa só para a casa; o esperado sai para quem vê o turno; a sangria acima do esperado é recusada (`turno.service.ts:85-87`) | não há vários caixas nem caixa por pessoa; a contagem não é às cegas, e a recusa da sangria revela o esperado |
| Troco | um valor só, no pedido | não dá para saber de qual gaveta saiu; na conta dividida, nem é gravado |
| PIN de supervisor | 6 dígitos, bcrypt, lista de fracos, 5 erros bloqueiam aquele supervisor por 15 minutos | vira a **senha do PDV** de cada pessoa (§3.1) |
| Resumos | o ERP já envia WhatsApp pelo Baileys (`notifications/whatsapp.service.ts`), com lista de destinatários, e manda um resumo diário montado sobre o Agile | o PDV pode **reaproveitar o envio** sem mexer nele; **não existe e-mail** no backend |

## 3. O que a Fase 1B entrega

### 3.1 Senha do PDV: uma chave por pessoa

Cada pessoa que usa o PDV tem **uma senha do PDV só**, decisão do Eli (D2 e D3). A mesma senha serve para duas coisas:

- **identificar quem está lançando**, no terminal compartilhado;
- **autorizar**, se a pessoa tiver a permissão de supervisão (gerente, supervisor): desconto, cancelamento, estorno, remoção da taxa e conferência de caixa.

**Como funciona:**

- **Escolhida pela própria pessoa**, na primeira vez logada no ERP (ou com o gestor zerando e a pessoa definindo uma nova); depois pode trocar no próprio aparelho do PDV, com a senha atual.
- **6 dígitos numéricos**, para caber no teclado touch.
- Lista de senhas fracas recusadas (000000, 123456, datas óbvias…).
- Guardada com **bcrypt**, como o PIN de hoje. O gestor pode bloquear ou zerar a senha, mas nunca a vê.
- **A pessoa escolhe o nome e digita a senha.** Como a senha não é única, o sistema precisa saber de quem é. A grade mostra só quem pode lançar naquele terminal, com botões grandes.
- **Erros contam por pessoa:** 5 erros bloqueiam aquela pessoa por 5 minutos, com evento e aviso ao gestor.
  - Assim ninguém varre senhas: cada nome tem só 5 tentativas.
  - Ninguém trava o terminal inteiro de propósito.
  - Quem fica bloqueado é só quem errou, e o gestor pode desbloquear.
- **A senha nunca vai** para log, evento, resposta ou resumo.
- **O PIN de supervisor atual passa a ser a senha do PDV** dessas pessoas. A migration copia o hash; ninguém precisa recadastrar.

**Autoaprovação:** quem autoriza não pode ser **quem fez a ação** (a pessoa identificada no aparelho, ou a pessoa logada no ERP). Na prática: o atendente pede o desconto, o gerente toca no próprio nome e digita a senha dele. Se o gerente pedir o desconto, outra pessoa com supervisão precisa autorizar.

### 3.2 Login próprio do PDV: o aparelho fica logado

Decisão do Eli (D7, 07/12/2026): **"o PDV fica logado sem cair, sem precisar fazer login o tempo todo. Podemos fazer login separado só para PDV"**.

O PDV ganha um acesso **separado do login do ERP**. Quem fica logado é o **aparelho** (o PC do salão, o tablet do caixa, o celular de um atendente), não uma pessoa. As pessoas só se identificam com nome e senha do PDV (§3.1).

**Por que não usar o login do ERP:** hoje o login do ERP cai depois de 30 minutos sem uso, aceita uma sessão por usuário (o celular derruba o PC) e guarda o token em `sessionStorage`, que some quando a aba fecha. Num dia parado, o PC do salão pediria login várias vezes.

**Como o aparelho é pareado (uma vez só):**

1. O gestor, logado no ERP com `pdv-cadastros` admin, abre **Cadastros › Aparelhos**, escolhe o terminal e toca em **"Parear aparelho"**.
2. A tela mostra um **código de pareamento**: 8 caracteres, uso único, vale 10 minutos.
3. No aparelho, abre o endereço do PDV (`/pdv-terminal`), que **não passa pelo login do ERP**, e digita o código.
4. O servidor devolve um **token do aparelho** longo e aleatório (256 bits). O aparelho guarda o token; o servidor guarda **só o hash**.

**O que mantém o aparelho logado:**

- O token **não expira** por inatividade nem por tempo. Desligar o PC, fechar o navegador ou passar o dia parado não derruba nada.
- Ele **não ocupa sessão de usuário do ERP**: não há o conflito 409, nem a queda de 30 minutos, nem disputa com o celular de ninguém.
- Ele só cai quando o gestor **revoga** o aparelho (com motivo e evento) ou desativa o terminal. A revogação vale na próxima requisição.
- Cada uso grava a hora, o IP e o navegador, e a tela de Aparelhos mostra o último uso.

**O que o token do aparelho permite, sozinho:** só as rotas do PDV, e só abrir a tela e a grade de nomes. **Nenhuma ação** acontece sem uma pessoa identificada com a própria senha. O token nunca é aceito nas rotas do ERP.

**Onde o token fica:** no `localStorage` do aparelho, enviado como `Authorization: Bearer` só para as rotas do PDV. Cookie não serve: o frontend (SiteGround) e o backend (Render) estão em domínios diferentes, e o Safari do iPhone bloqueia cookie de outro domínio. O risco e a contenção estão na §12.

**O PDV dentro do ERP continua:** quem está logado no ERP (o gestor no próprio celular, por exemplo) segue usando `/pdv` como hoje, e as ações saem no nome dele (forma LOGIN).

### 3.2.1 Dois modos de aparelho

| Modo | Para quem | Quem fez a ação |
|---|---|---|
| **Pessoal** | celular de um atendente; caixa de quem trabalha sozinho | quem se identificou: a pessoa digita nome e senha uma vez e **fica identificada** até tocar em "sair", o turno fechar ou a senha ser bloqueada |
| **Compartilhado** | PC do salão ou do caixa, touch | quem tocou no nome e digitou a senha, por uma janela curta (D2b) |

Nos dois modos:

- a permissão conferida é **a da pessoa identificada**, a cada ação; o aparelho não tem permissão própria;
- quem usa o aparelho não herda nada de ninguém;
- a pessoa nunca precisa saber a senha do ERP.

**Na tela do PC compartilhado:**

- a grade **"Quem está lançando?"** mostra os nomes, e em seguida vem o teclado da senha;
- no topo fica **"Lançando como: Atendente A · trocar"**;
- a identificação vale por uma **janela** (D2b), renovada a cada ação. "Trocar", ou a janela vencer, pede de novo **sem perder o rascunho**;
- a identificação ativa fica no servidor (§4.2), então bloquear a senha ou tocar em "trocar" vale na hora.

**Ações de gestão no aparelho:** abrir turno, entregar e conferir caixa usam a mesma grade, só que **sem janela**, nos dois modos. Cada uma pede nome e senha na hora e confere a permissão **da pessoa**. Assim o gerente fecha o caixa no próprio PC sem fazer login no ERP.

**Pelo login do ERP, e só por ele:** cadastros, pareamento e revogação de aparelhos, e a primeira definição da senha do PDV. Trocar a própria senha pode ser feito no aparelho, com a senha atual.

### 3.3 Caixas: um ou mais, fixos ou por pessoa

Cada casa escolhe o modo em Cadastros. O modo é copiado para o turno quando ele abre e não muda com o turno aberto.

| Modo | Como funciona |
|---|---|
| **Caixas fixos** (o atual, ampliado) | A casa cadastra **um ou mais pontos de caixa** (ex.: "Caixa do salão", "Caixa do bar"). Cada terminal pertence a um ponto. Em cada turno, cada ponto tem o seu caixa, com fundo de troco e um responsável. O que é recebido num terminal entra no caixa do ponto dele, em nome de quem recebeu. O Pateo começa com um ponto. |
| **Caixa por pessoa** | Cada pessoa abre o próprio caixa (com fundo), recebe e faz sangria nele, e entrega. Só recebe pagamento quem tem caixa aberto. |

**Fechamento obrigatório, todo dia** (decisão do Eli, D4: "o caixa tem que ser batido diariamente"):

1. **Entrega com contagem às cegas.** Quem entrega conta a gaveta forma por forma sem ver o esperado. A API não devolve o esperado antes disso, e há teste provando.
2. **Conferência por outra pessoa.** Quem confere não pode ser quem entregou. Ela vê o esperado, a contagem e a diferença, pode recontar (a recontagem fica gravada) e registra a justificativa de qualquer diferença.
3. **O turno só fecha** com todos os caixas **conferidos**. A conferência pode ser feita no PC, com nome e senha, ou no celular do gestor.
4. **O dia seguinte não abre com o anterior por bater.** Abrir o primeiro turno do dia é recusado enquanto houver turno de dia anterior sem fechar. Quem tem supervisão pode liberar com senha e motivo, para não parar a casa, e a liberação vira evento e sai no resumo como alerta.

**A sangria acima do esperado** deixa de ser recusada, porque a recusa revelava o esperado. Ela é aceita e marcada para quem confere.

**O esperado de cada caixa** soma os pagamentos aprovados **naquele caixa**, com o troco **de cada pagamento**. Isso vale também para conta ainda aberta, então não aparece diferença falsa. O troco por pagamento também resolve a pendência "troco da conta dividida não gravado".

### 3.4 Resumo do turno e do dia (D4)

Quando um turno é **conferido e fechado**, o sistema manda o **resumo do turno**. Quando o último turno do dia fecha, manda o **resumo do dia**.

**O que o resumo traz:**

- **Vendas:** total, número de contas, pessoas, ticket médio e taxa de serviço.
- **Por forma de pagamento:** dinheiro, Pix, crédito, débito e vales.
- **Caixas:** por caixa, o esperado, o contado e a diferença, quem entregou e quem conferiu, e a justificativa.
- **Sangrias e suprimentos**, com destaque para sangria acima do esperado.
- **Descontos, cancelamentos, estornos e remoções de taxa:** quantidade e valor, e quem pediu e quem autorizou.
- **Alertas:**
  - diferença de caixa acima de um limite configurável;
  - liberação de dia sem fechar;
  - pessoa bloqueada por erro de senha;
  - autoaprovação recusada.
- **Não traz:** CPF, senha, PIN nem dados de cliente.

**Canais:**

| Canal | Como | Situação |
|---|---|---|
| **Aviso no ERP** | módulo de avisos que já existe | pronto para usar |
| **WhatsApp** | `sendWhatsAppText`, que já existe, para os destinatários cadastrados | funciona hoje pelo Baileys. A migração para a API oficial da Meta está parada (perfil restrito); quando sair, o resumo passa a ir por ela sem mudar o PDV |
| **E-mail** | **não existe no backend**; precisa de um provedor de envio com credencial guardada fora do repositório (`<REDACTED>`) | depende da decisão D8 |

**Regras de envio:**

- O envio acontece **depois** do fechamento, fora da transação. Falha no envio nunca impede o fechamento.
- Cada envio fica registrado, com o resultado: enviado, falhou ou pulado. Há uma retentativa e um botão **"reenviar resumo"** no turno.
- O mesmo resumo não é enviado duas vezes.
- Os destinatários são configurados no PDV, com nome, canal e se recebem o do turno, o do dia ou os dois.

### 3.5 Trilha completa

Toda ação do PDV gera um **evento** que o banco impede de alterar ou apagar. Isso cobre:

- **Conta:** abrir conta, lançar item (um evento por item), observação, pessoas, enviar à produção, pré-conta e pedir a conta.
- **Ajustes:** transferir, juntar, desconto, acréscimo, taxa, CPF/CNPJ e cancelar.
- **Pagamento:** receber, estornar e fechar a conta.
- **Caixa:**
  - abrir caixa, sangria e suprimento;
  - entregar e conferir;
  - liberar dia anterior.
- **Acesso:**
  - parear e revogar aparelhos; pareamento com código errado;
  - abrir e encerrar sessões;
  - identificações, saídas e erros de senha;
  - bloqueios.
- **Resumo:** envio de cada resumo.

Cada evento grava:

- hora;
- terminal, aparelho e sessão;
- conta logada no ERP, quando a ação veio pelo `/pdv` do ERP;
- **quem fez**, e se foi por login ou por senha do PDV;
- quem autorizou;
- motivo;
- antes e depois.

**Nunca** grava CPF completo nem senha.

Cada conta ganha a aba **"Histórico"**, por exemplo: "19:42 · Atendente B lançou 2× Prato executivo · PC do salão".

Há também uma **consulta de rastreabilidade**, somente leitura, com filtros por dia, turno, caixa, pessoa, terminal e tipo, e exportação em CSV.

### 3.6 Pendências da Fase 1 que esta fase fecha

| Pendência | Como fecha |
|---|---|
| Escritas sem sessão | toda escrita de atendimento exige sessão válida (§5.2) |
| Sem triggers anti-DELETE | triggers em venda, item, pagamento, ajuste e evento (§4.4) |
| Fechamento não é às cegas | §3.3, garantido pela API |
| Sessão presa num terminal | o gestor encerra, com motivo e evento |
| PC que cai de login no dia parado | aparelho pareado com login próprio do PDV (§3.2) |
| Troco da conta dividida não gravado | troco por pagamento |

**Ficam para depois:**

- CPF mascarado na API, num PR pequeno antes da Fase 2;
- numeração de comanda de balcão;
- vínculo da pessoa com o cadastro de funcionários do RH (gorjeta por atendente).

## 4. Migration `20261211090000_pdv_operadores`

**Só toca tabelas do PDV.** Segue o padrão da Fase 1:

- datas em `TIMESTAMP(3)`;
- ids de usuário sem FK para `User`, conferidos pelo serviço.

Antes do preenchimento, uma consulta procura ids órfãos. Se houver algum, a migration para e avisa.

### 4.1 Enums novos

| Enum | Valores |
|---|---|
| `PdvModoTerminal` | PESSOAL, COMPARTILHADO |
| `PdvModoCaixa` | FIXO, POR_PESSOA |
| `PdvCaixaStatus` | ABERTO, ENTREGUE, CONFERIDO |
| `PdvIdentificacaoForma` | LOGIN (pelo `/pdv` do ERP), SENHA_PDV (no aparelho) |
| `PdvCanalResumo` | AVISO, WHATSAPP, EMAIL |
| `PdvEnvioStatus` | PENDENTE, ENVIADO, FALHOU, PULADO |
| `PdvEventoTipo` | os da §3.5 (lista fechada na implementação) |

### 4.2 Tabelas novas

**`PdvSenha`** substitui `PdvSupervisorPin`, que é renomeada com os dados mantidos:

- **Colunas:** `userId` (PK), `senhaHash` (bcrypt), `tentativasFalhas`, `bloqueadoAte`, `ativo`, `definidaEm`.
- **Permissões:** quem pode autorizar continua vindo da permissão de supervisão, nunca da senha nem do cargo.

**`PdvAparelho`** é o aparelho pareado, com login próprio do PDV (§3.2):

- **Colunas:** `id`, `terminalId`, `nome`, `tokenHash` (SHA-256 do token, UNIQUE), `pareadoEm`, `pareadoPorId`, `ultimoUsoEm`, `ultimoIp`, `ultimoNavegador`, `revogadoEm`, `revogadoPorId`, `motivoRevogacao`.
- **Regras:**
  - sem data de validade: só a revogação ou o terminal inativo derrubam o aparelho;
  - o token em si nunca é gravado, nem em log nem em evento;
  - um terminal pode ter mais de um aparelho (um PC trocado não exige apagar o antigo; ele é revogado).

**`PdvPareamento`** é o código de pareamento de uso único:

- **Colunas:** `id`, `terminalId`, `codigoHash`, `criadoPorId`, `criadoEm`, `expiraEm` (10 minutos), `usadoEm`, `aparelhoId`, `tentativasFalhas`.
- **Regras:**
  - um código pendente por terminal; gerar outro invalida o anterior;
  - 5 códigos errados por IP em 10 minutos bloqueiam aquele IP no pareamento, com evento.

**`PdvIdentificacao`** guarda quem está lançando agora em cada sessão do aparelho:

- **Colunas:** `id`, `sessaoId`, `aparelhoId`, `operadorId`, `criadaEm`, `expiraEm` (vazio no modo pessoal), `revogadaEm`, `motivoFim` (trocar, sair, janela, turno fechado, senha bloqueada).
- **Regras:**
  - uma identificação ativa por sessão, com índice único parcial;
  - no modo compartilhado, a renovação acontece dentro da transação da ação;
  - no modo pessoal, fica ativa até "sair", o turno fechar ou a senha ser bloqueada.

**`PdvPontoCaixa`** é o ponto de caixa fixo:

- **Colunas:** `id`, `nome` (UNIQUE), `ativo`.
- A migration cria **"Caixa principal"**, para os dados da Fase 1.

**`PdvCaixa`** é a gaveta de um turno:

- **Colunas:**
  - `id`, `turnoId`, `modo`, `pontoCaixaId` (no modo fixo) e `responsavelId`;
  - `fundoTroco`, `status`, `legado` e `observacao`;
  - abertura: `abertoEm`;
  - entrega: `entregueEm` e `entreguePorId`;
  - conferência: `conferidoEm`, `conferidoPorId` e `justificativaDiferenca`.
- **Regras:**
  - modo fixo: `UNIQUE (turnoId, pontoCaixaId) WHERE modo='FIXO'`;
  - modo por pessoa: `UNIQUE (turnoId, responsavelId) WHERE modo='POR_PESSOA'`;
  - CHECK por status: ENTREGUE e CONFERIDO exigem quem entregou e quando;
  - CONFERIDO exige quem conferiu e quando, e (`legado` **ou** `conferidoPorId <> entreguePorId`).

**`PdvEvento`** é a trilha e só aceita inclusão:

- **Colunas:**
  - `id`, `chave` (UNIQUE, derivada do `clientId` da ação: `<clientId>:evt:<n>`), `em` e `tipo`;
  - referências opcionais: `turnoId`, `caixaId`, `pedidoId`, `comandaId`, `itemId` e `pagamentoId`;
  - `terminalId`, `aparelhoId`, `sessaoId`, `usuarioSessaoId` (só na forma LOGIN), `operadorId` e `forma`;
  - `supervisorId`, `motivo`, `antes` e `depois` (JSONB).
- **Índices:** por `(pedidoId, em)`, `(turnoId, em)`, `(operadorId, em)` e `(terminalId, em)`.
- **FKs** com `ON UPDATE RESTRICT`.

**`PdvDestinatarioResumo`**: `id`, `nome`, `canal`, `destino` (telefone ou e-mail), `recebeTurno`, `recebeDia`, `ativo`.

**`PdvEnvioResumo`**:

- **Colunas:** `id`, `chave` (UNIQUE: turno ou dia + destinatário), `turnoId`, `dataOperacional`, `destinatarioId`, `canal`, `status`, `tentativas`, `erro`, `enviadoEm`.
- **O que guarda:** só a situação do envio. O texto é sempre montado de novo, a partir do banco.

### 4.3 Colunas novas em tabelas do PDV

| Tabela | Colunas |
|---|---|
| `PdvTerminal` | `modo` (default PESSOAL), `janelaSegundos`, `pontoCaixaId` |
| `PdvSessao` | `aparelhoId` (vazio quando a sessão veio do `/pdv` do ERP); `usuarioId` passa a aceitar vazio na sessão do aparelho, com CHECK: tem aparelho **ou** usuário |
| `PdvConfiguracao` | `modoCaixa` (default FIXO), `limiteAlertaDiferenca` |
| `TurnoCaixa` | `modoCaixa` (copiado na abertura), `liberadoComDiaAbertoPorId`, `motivoLiberacao` |
| `PdvItemPedido`, `PdvPagamento`, `PdvAjusteAuditoria`, `TurnoCaixaMovimento` | `operadorId` |
| `PdvPagamento` | `caixaId`, `trocoValor` |
| `TurnoCaixaMovimento` | `caixaId`, `acimaDoEsperado` |
| `TurnoCaixaContagem` | `caixaId`, `contadoConferencia`; unicidade `(caixaId, forma)` no lugar de `(turnoId, forma)` |

**Preenchimento (só banco local):**

- `operadorId` recebe o valor de `lancadoPorId` ou de `usuarioId`.
- Os terminais vão para o "Caixa principal".
- Cada turno existente ganha um `PdvCaixa` FIXO e `legado`:
  - o turno fechado vira CONFERIDO legado, com quem fechou;
  - pagamentos, movimentos e contagens passam a apontar para esse caixa.
- O troco do pedido vai para o último pagamento em dinheiro desse pedido.
- `PdvSupervisorPin` é renomeada para `PdvSenha`, sem perder os hashes.
- Depois do preenchimento, as colunas novas viram NOT NULL.
- `TurnoCaixa.fundoTroco` e `PdvPedido.trocoValor` deixam de ser lidos e ficam para remoção numa fase seguinte.

### 4.4 Regras garantidas pelo banco e pelo serviço

| Regra | Onde |
|---|---|
| Evento não se altera nem se apaga | trigger `BEFORE UPDATE OR DELETE` e `BEFORE TRUNCATE` |
| Venda, item, pagamento e ajuste não se apagam | trigger `BEFORE DELETE` e `BEFORE TRUNCATE` |
| A limpeza dos testes continua funcionando | a suíte desliga as triggers **só no banco cujo nome termina em `_teste`** antes do `TRUNCATE`; `PdvEvento`, `PdvCaixa` e as tabelas do resumo entram na limpeza |
| Aparelho logado sem cair, e revogável | token longo; servidor guarda só o hash; sem expiração; revogação vale na próxima requisição |
| Token do aparelho não abre o ERP | middleware próprio do PDV; as rotas do ERP não conhecem esse token |
| Pareamento sem força bruta | código de uso único, 10 minutos, limite por IP |
| Senha do PDV | 5 erros bloqueiam **aquela pessoa** por 5 minutos; evento e aviso ao gestor |
| Permissão da pessoa, nunca do aparelho | serviço: a permissão conferida é a de quem se identificou; o aparelho não tem permissão própria |
| Pessoa ativa e com permissão a cada ação | serviço |
| Quem autoriza não é quem fez | serviço |
| Quem confere não é quem entregou | CHECK e serviço |
| Esperado só depois da entrega | serviço, com teste de API |
| Turno só fecha com todos os caixas conferidos | serviço |
| Dia seguinte só abre com o anterior batido, ou liberado por supervisão com motivo | serviço |
| Modo de caixa não muda com turno aberto | serviço |
| Ação, colunas e evento juntos | mesma transação |
| Resumo não trava o fechamento | envio depois da transação, com registro e retentativa |

### 4.5 Permissões (UPSERT idempotente)

Nenhum menu novo.

| Ação | Permissão |
|---|---|
| Definir a própria senha do PDV | `pdv` criar, logado no ERP; trocar também no aparelho, com a senha atual |
| Parear e revogar aparelhos | `pdv-cadastros` admin, logado no ERP |
| Bloquear, desbloquear ou zerar senha; terminais, pontos de caixa, modo de caixa e destinatários do resumo | `pdv-cadastros` admin |
| Abrir caixa e entregar | `pdv-turno` criar |
| Conferir, ver o esperado, liberar o dia anterior e reenviar o resumo | `pdv-turno` aprovar |
| Consulta de rastreabilidade | `pdv-turno` ver |

Nenhum dropdown fica vazio em silêncio. Se não houver ninguém com senha, sem ponto de caixa ou sem destinatário de resumo, a tela mostra o aviso e o caminho para cadastrar.

## 5. Backend

### 5.1 Serviços

**Novos:**

| Serviço | O que faz |
|---|---|
| `senha.service.ts` | substitui o PIN: definir, identificar, autorizar, bloquear e desbloquear |
| `aparelho.service.ts` | gerar código de pareamento, parear, conferir o token a cada requisição, registrar último uso, revogar |
| `identificacao.service.ts` | identificar, janela (compartilhado), sair (pessoal) e revogação |
| `pdv.acesso.ts` | middleware do PDV que aceita **ou** o login do ERP **ou** o token do aparelho, e monta o autor (aparelho + pessoa identificada) |
| `evento.service.ts` | `registrarEvento(tx, …)`, dentro da transação de toda ação |
| `caixa.service.ts` | pontos de caixa; abrir; sangria; entregar às cegas; conferir com recontagem; esperado por caixa; fechar turno; liberar o dia anterior |
| `resumo.service.ts` | monta os resumos do turno e do dia **só com dados do PDV**, sem ler Agile nem faturamento; envia pelos canais, registra e reenvia |

**Alterados:** `supervisao.service.ts` passa a usar a senha do PDV, com a autoaprovação comparando com quem fez; `pdv.routes.ts` troca o `getSessionUser` direto pelo middleware `pdv.acesso.ts`.

### 5.2 Sessão obrigatória, com isenções explícitas

**Exigem sessão válida** (`X-Pdv-Sessao`: aberta, do terminal informado, do turno aberto, do mesmo aparelho e, quando vem do aparelho, com identificação ativa):

- abrir conta;
- lançar, observação, pessoas e enviar;
- pré-conta, que passa de GET para **POST**;
- pedir a conta;
- transferir e juntar;
- desconto, acréscimo, taxa e CPF/CNPJ;
- cancelar;
- receber e estornar;
- fechar a conta.

**Isentas de sessão de atendimento:**

- abrir e fechar turno;
- caixa: abrir, sangria, entregar e conferir;
- liberar dia;
- cadastros, senha própria e sessões;
- consultas.

Quando uma dessas é feita no PC compartilhado, o evento grava o terminal e quem se identificou com nome e senha.

**Ganham `clientId`:** pedir a conta, pessoas, enviar, observação, consumidor, fechar e pré-conta.

### 5.3 Sessão do PDV

Abrir uma sessão **não fecha mais** as sessões do mesmo usuário em outros terminais. A regra é uma sessão aberta por terminal, que já existe no banco.

No aparelho, a sessão é do **aparelho**, não da pessoa: ela abre sozinha quando o aparelho entra no turno aberto e continua enquanto o turno estiver aberto. Trocar de pessoa não abre outra sessão; só troca a identificação.

**Rotas novas de acesso:** `POST /pdv/aparelho/parear` (código → token, sem login), `GET /pdv/aparelho/eu`, `POST /pdv/aparelho/identificar`, `POST /pdv/aparelho/sair`; e, com login do ERP, `POST /pdv/aparelhos/:terminalId/pareamento` e `POST /pdv/aparelhos/:id/revogar`.

## 6. Mudanças fora do PDV (cada uma precisa de autorização)

| # | Onde | O quê | Sem ela |
|---|---|---|---|
| F1 | `frontend/src/App.tsx` | A rota `/pdv-terminal` fica **fora** da trava de login e do layout do ERP (tela cheia, sem menu). Só acrescenta a rota; nada muda no login do ERP. O `security-utils.ts` **não muda**: a ideia anterior de dar 12 h de inatividade a uma conta do ERP saiu do plano. | Não há como o aparelho abrir o PDV sem login do ERP |
| F2 | `notifications/` | **Só uso**, sem alteração: o PDV chama `sendWhatsAppText` e o módulo de avisos que já existem. | Não se aplica |
| F3 | E-mail (novo) | Um serviço de envio de e-mail com o provedor escolhido (D8), credencial só em variável de ambiente. Fica em `notifications/` para servir ao ERP inteiro. | O resumo vai só por WhatsApp e aviso no ERP |

**Continua intocado:** Agile, faturamento do dia, Caixa Operacional Diário, estoque, DRE e Cartões. O resumo do PDV **não substitui** o resumo diário que existe hoje (que usa o Agile). Os dois convivem até a sessão do Agile decidir o contrário.

## 7. Telas

| Tela | Muda |
|---|---|
| Parear aparelho (`/pdv-terminal`, primeira vez) | campo do código de pareamento, em tela cheia; erro claro para código vencido ou usado |
| Aparelho (`/pdv-terminal`) | grade de nomes e teclado da senha (touch, alvos de 44 px ou mais); chip "Lançando como … · trocar" (compartilhado) ou "… · sair" (pessoal); a janela vencida não perde o rascunho; aparelho revogado volta para a tela de pareamento |
| Autorizar (desconto, cancelamento…) | a mesma grade, só com quem tem supervisão e sem quem fez a ação |
| Conta | aba **Histórico** |
| Turno do caixa | caixas do turno (status, quem é o responsável); "Entregar" às cegas; "Conferir" com esperado, contado, diferença, recontagem e justificativa; "Fechar turno" só com tudo conferido; "Reenviar resumo"; ao abrir com o dia anterior por bater, aviso e "Liberar com motivo" |
| Minha senha do PDV | definir ou trocar (substitui "Meu PIN") |
| Cadastros › Terminais | modo (pessoal ou compartilhado), janela, ponto de caixa |
| Cadastros › Aparelhos | aparelhos de cada terminal, último uso, "Parear aparelho" (mostra o código), "Revogar" com motivo |
| Cadastros › Pontos de caixa | um ou mais |
| Cadastros › Pessoas do PDV | quem pode lançar ou autorizar, se tem senha, bloqueio, último uso |
| Cadastros › Resumo | destinatários, canais, limite de alerta da diferença, "enviar teste" |
| Rastreabilidade | filtros e CSV |

No celular em modo pessoal, a pessoa se identifica uma vez no começo do turno; depois nada novo entra no caminho do atendimento.

## 8. Testes

**Senha:**
- definir e trocar; senhas fracas recusadas;
- 5 erros bloqueiam **só aquela pessoa**; desbloqueio pelo gestor;
- a senha não aparece em log, evento, resposta nem resumo;
- o PIN migrado continua funcionando.

**Aparelho (login próprio do PDV):**
- pareamento com código certo devolve o token; o banco guarda só o hash;
- código vencido, já usado ou trocado por outro é recusado; 5 erros por IP bloqueiam o pareamento;
- o token continua valendo depois de horas sem uso (relógio simulado: 30 dias parado);
- aparelho revogado ou terminal inativo é recusado na requisição seguinte;
- o token do aparelho é recusado em rotas do ERP (`401`);
- o token sozinho não faz nenhuma ação: sem pessoa identificada, toda escrita é recusada;
- abrir o PDV pelo login do ERP continua funcionando, com forma LOGIN.

**Identificação:**
- a permissão conferida é a da pessoa, a cada ação;
- compartilhado: a janela vence e pede de novo; "trocar" revoga na hora;
- pessoal: continua identificada até "sair", o turno fechar ou a senha ser bloqueada;
- pessoa inativa ou sem permissão é recusada a cada ação.

**Autoaprovação:**
- é recusada quando quem autoriza é quem fez a ação;
- passa quando outra pessoa autoriza.

**Sessão:** rotas de atendimento sem sessão, com sessão de outro terminal ou com turno fechado são recusadas; as rotas isentas funcionam; abrir sessão no celular não derruba o PC.

**Eventos:**
- cada ação gera os eventos certos, na mesma transação;
- se o evento falhar, a ação é desfeita;
- reenviar a mesma ação não duplica o evento.

**Triggers:** recusam UPDATE, DELETE e TRUNCATE onde devem, e a limpeza dos testes continua funcionando no banco `_teste`.

**Caixas:**
- Dois pontos fixos no mesmo turno: cada pagamento entra no caixa do ponto do terminal.
- Caixa por pessoa:
  - só recebe quem tem caixa aberto;
  - às cegas, a API não mostra o esperado antes da entrega;
  - sangria acima do esperado é aceita e fica marcada;
  - o esperado confere com o troco por pagamento e com conta aberta.
- Conferência:
  - quem entregou não confere;
  - a recontagem e a justificativa ficam gravadas.
- Fechamento:
  - o turno não fecha com caixa sem conferir;
  - o dia seguinte não abre com o anterior por bater;
  - a liberação exige supervisão e motivo;
  - o modo de caixa não muda com turno aberto.

**Resumo:**
- O conteúdo confere com os dados do turno e do dia, sem CPF nem senha.
- Envio:
  - a falha no envio não trava o fechamento;
  - envio bem-sucedido não se repete;
  - o reenvio manual funciona;
  - envio pulado sem destinatário fica registrado.
- O WhatsApp é testado com o envio simulado.

**Não regressão:** o fluxo inteiro da Fase 1 continua passando com um ponto de caixa.

**Migration:** o preenchimento roda numa cópia do banco local com os dados da Fase 1 (incluindo o caixa legado e o PIN virando senha), e para se houver ids órfãos.

**Fora do PDV:** o login do ERP continua igual (30 minutos, uma sessão por usuário), com teste; `/pdv-terminal` abre sem login do ERP e as outras rotas continuam exigindo login (F1).

**Suítes completas, `tsc` e build.**

## 9. Validação e entrega

**Fluxo no Chrome com a extensão:**

- **Aparelho:** parear uma aba como "PC do salão" com o código; fechar e reabrir o navegador e continuar logado; duas pessoas fictícias lançando na mesma conta; revogar o aparelho e ver a aba voltar à tela de pareamento.
- **Modo pessoal:** no iframe de 390×844, identificar uma vez e lançar várias vezes sem pedir de novo.
- **Autorização:**
  - desconto pedido por uma pessoa e autorizado por outra, com nome e senha;
  - autoaprovação recusada.
- **Caixas:**
  - dois pontos de caixa;
  - entrega às cegas, conferência por outra pessoa com diferença e justificativa;
  - turno fechado e resumo gerado.
  - **Envio real do WhatsApp só para um número de teste autorizado pelo Eli**; sem isso, o envio fica simulado e isso é declarado.
- **Dia seguinte:** bloqueado com o anterior por bater, e liberação com motivo.
- **Histórico, consulta e CSV.**

**Telas:** 1366 de largura (o máximo desta máquina; 1440×900 não é possível) e 390×844 no iframe do mesmo Chrome, **declarando os limites**. Falta celular real.

**Diff:** mostra que Agile, faturamento do dia, `Cash.tsx`, estoque, DRE e Cartões ficaram intocados, e que fora do PDV só mudou o que foi autorizado na §6.

**Entrega:** relatório e `ROLLBACK.md` (que remove as triggers antes de reverter). **Sem deploy.** Depois, parar.

**Quatro PRs empilhados:**

1. (a) migration, eventos, sessão obrigatória e triggers;
2. (b) senha do PDV, aparelho pareado com login próprio, modos pessoal e compartilhado;
3. (c) caixas fixos e por pessoa, entrega e conferência, fechamento diário;
4. (d) resumo do turno e do dia, e consulta de rastreabilidade.

## 10. O que muda para quem opera no Pateo

**Uma vez só, por aparelho:** o gestor gera o código em Cadastros › Aparelhos e digita no aparelho. Daí em diante o aparelho não pede login de novo.

**Celular (modo pessoal):** no começo do turno a pessoa toca no nome e digita a senha; depois atende como hoje. Cada conta ganha a aba Histórico.

**PC compartilhado:**
- liga, abre o PDV e ele já está logado como "PC do salão", mesmo depois de horas parado;
- a pessoa toca no próprio nome e digita a senha do PDV;
- lança enquanto a janela estiver aberta;
- quem vem depois toca em "trocar".

**Desconto ou cancelamento:** o gerente toca no nome dele e digita a mesma senha.

**Fim do turno:**
- quem fecha conta a gaveta sem ver o esperado;
- outra pessoa confere;
- o turno fecha e o resumo chega no WhatsApp.

**Dia seguinte:** só abre com o dia anterior batido.

## 11. Decisões

**Tomadas pelo Eli em 07/12/2026:**

| # | Decisão | Como entrou no plano |
|---|---|---|
| D1 | O sistema é para outros restaurantes também; pode ter um ou mais caixas | modos "caixas fixos" (um ou mais pontos) e "caixa por pessoa", configuráveis (§3.3) |
| D2 | A mesma chave serve para supervisor, gerente etc. | uma senha do PDV por pessoa, para identificar e para autorizar (§3.1) |
| D3 | Senha em vez de código gerado | escolhida pela pessoa, com nome mais senha e bloqueio por pessoa (§3.1) |
| D4 | O caixa é batido diariamente; depois de conferido e fechado cada turno, mandar e-mail ou WhatsApp com o resumo | conferência obrigatória, turno só fecha conferido, dia seguinte só abre com o anterior batido, resumo do turno e do dia (§3.3 e §3.4) |
| D7 | O PDV fica logado sem cair; login separado só para o PDV | aparelho pareado com token próprio, sem expiração e revogável; rota `/pdv-terminal` fora do login do ERP; a "conta do terminal" e a mudança de inatividade do ERP saíram do plano (§3.2) |

**Ainda faltam** (recomendação entre parênteses):

| # | Pergunta | Recomendação |
|---|---|---|
| D2b | Janela da identificação no PC compartilhado | 90 segundos, renovados a cada ação, mais o "trocar" |
| D5 | Senha do PDV: 6 dígitos numéricos? | sim, cabe no teclado touch, e o bloqueio por pessoa a torna segura |
| D6 | Cada pessoa precisa de usuário no ERP? | sim nesta fase, só com permissões do PDV (a tela "duplicar usuário" ajuda); ela usa só a senha do PDV e não precisa entrar no ERP no dia a dia |
| D8 | E-mail do resumo: qual provedor? | Resend ou Amazon SES, conta do Pateo, credencial só no servidor. Até lá, WhatsApp e aviso no ERP |
| D9 | Para quem vai o resumo e por qual canal | cadastrado na tela (§7); o Eli define as pessoas |
| D10 | Limite de diferença de caixa que vira alerta | R$ 5,00 por caixa, ajustável |

## 12. Riscos

| Risco | Contenção |
|---|---|
| Na janela, outra pessoa lança no nome de quem se identificou | janela curta, chip visível, "trocar" num toque; ajustável |
| Celular pessoal esquecido identificado | "sair" num toque; a identificação cai quando o turno fecha; o gestor revoga o aparelho |
| Token do aparelho no `localStorage` pode ser lido por um script malicioso na página (XSS) | o token só vale nas rotas do PDV e sozinho não faz nenhuma ação (toda ação pede pessoa com senha); revogação imediata; último uso e IP visíveis; nada de HTML sem escape nas telas do PDV |
| PC do salão roubado ou levado | revogar o aparelho em Cadastros › Aparelhos; sem a senha de uma pessoa, ninguém lança |
| Código de pareamento visto por outra pessoa | uso único, 10 minutos, gerado só por quem tem `pdv-cadastros` admin; o aparelho pareado aparece na lista e pode ser revogado |
| Senha vista por cima do ombro | a pessoa troca na hora; bloqueio por pessoa; tudo preso ao terminal e registrado; autorização sensível exige permissão de supervisão |
| Alguém erra de propósito a senha de um colega | o bloqueio é de 5 minutos, gera evento e aviso, e o gestor desbloqueia |
| O dia seguinte travado por falta de conferência | liberação com supervisão e motivo, que vira alerta no resumo |
| WhatsApp pelo Baileys cai (não é a API oficial) | o envio registra a falha, o aviso no ERP continua, e há "reenviar" |
| Mudar a contagem do turno para o caixa quebra a Fase 1 | preenchimento em cópia do banco local e teste de não regressão |
| A fase é grande | quatro PRs empilhados (§9) |

## 13. Revisão independente

A primeira versão deste plano foi revisada antes de chegar ao Eli. O que continua valendo, já adaptado à senha do PDV:

| Achado | Resposta no plano |
|---|---|
| Quem usava o PC herdava as permissões da conta logada (até para trocar o PIN do gerente) | o aparelho não tem permissão própria; permissão conferida na pessoa; gestão no PC só com nome e senha de quem tem a permissão |
| Código único escolhido revelava o código alheio | a senha não precisa ser única: a pessoa escolhe o nome antes |
| Força bruta contra um código curto | bloqueio por pessoa (5 tentativas por nome) |
| Token sem estado não era revogável | identificação guardada no servidor |
| "Toda escrita com sessão" quebrava turno e gestão; pré-conta era GET | isenções explícitas; pré-conta vira POST |
| Evento sem `clientId` em várias rotas | chave derivada; `clientId` acrescentado |
| Índice do caixa dependia de outra tabela | modo copiado para turno e caixa |
| Preenchimento de turno fechado não cabia no CHECK | caixa legado e CHECK por status |
| Contagem às cegas só valia na tela; sangria revelava o esperado | esperado escondido na API; sangria aceita e marcada |
| Troco só no pedido; conta aberta dava diferença falsa | troco por pagamento; esperado por caixa |
| Login único e queda de 30 minutos derrubavam o PC | login próprio do PDV por aparelho (D7), sem tocar no login do ERP; abrir sessão não derruba outras |
| TRUNCATE e `ON UPDATE CASCADE` | `BEFORE TRUNCATE`, `ON UPDATE RESTRICT`, limpeza só no `_teste` |
| Afirmações erradas sobre o código atual | corrigidas na §2 e na §4 |

## 14. Para autorizar

1. As decisões que faltam (D2b, D5, D6, D8–D10), ou "siga as recomendações".
2. A migration `pdv_operadores` **no banco local**, com o preenchimento da §4.3.
3. As mudanças fora do PDV: F1 (rota `/pdv-terminal` fora do login do ERP, em `App.tsx`) e, se houver provedor, F3 (e-mail).
