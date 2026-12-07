# PDV — Fase 1: relatório de entrega

Branch `feat/pdv-fase-1`, PR contra `feat/pdv-fase-0`. **Sem deploy.** A migration `pdv_nucleo` foi aplicada só no
banco local de teste, com a autorização dada para isso.

## 1. Fluxo validado no Chrome (extensão Claude in Chrome, servidores locais)

Backend local na porta 3361 com banco de teste próprio; frontend Vite na porta 5201. Dados fictícios.

| Passo | Resultado |
|---|---|
| Abrir turno | 1º turno, fundo R$ 200,00 |
| Mesa + lançar com modificador e "+" observação | Mesa 1: subtotal 94,80 · serviço 9,48 · total 104,28 |
| Transferir item e mudar de mesa | gravados em `PdvAjusteAuditoria` (TRANSFERENCIA_MESA) |
| Juntar contas | 4 pessoas · 100,30 / 10,03 / 110,33 (JUNCAO) |
| Pré-conta | dividida por 4 em 27,59 + 3 × 27,58, com "NÃO É DOCUMENTO FISCAL" |
| Taxa de serviço | removida (total 90,27) e reaplicada; as duas pedem PIN e motivo |
| Desconto com permissão | 10% = 10,03 com PIN; PIN errado mostra "PIN de supervisor inválido." |
| Cancelar item com PIN | café cancelado; desconto recalculado para 9,48 (abaixo do teto aprovado de 10,03); total 94,80 |
| CPF na nota | CPF inválido recusado; CPF fictício válido gravado |
| Dividir + pagar misto com troco | dinheiro 50,00 numa parte de 23,70 → troco 26,30 · Pix 23,70 · VR 47,40 |
| Fechar a conta | pedido FECHADO; todas as mesas livres |
| Fechar turno com diferença | dinheiro esperado 223,70, contado 220,00 → **−3,70**; Pix e VR sem diferença; observação gravada |

No banco ficou: `TurnoCaixa` FECHADO com observação; `TurnoCaixaContagem` por forma (esperado, contado,
diferença); `PdvPedido` com documento do consumidor, subtotal, desconto, taxa e total; itens com
`codigoVendido`, `descricaoVendida`, `unidade`, rateios e observação; pagamentos com campos de bandeira,
autorização, NSU e CNPJ da credenciadora (vazios no registro manual); 6 linhas em `PdvAjusteAuditoria`
com motivo, usuário e turno.

### Telas e tamanhos

- **1440×900: não foi possível.** A tela deste computador é menor; a janela do Chrome entrega no máximo
  1366×589 (1366×645 com a barra recolhida). Toda a validação de mesa usou **1366 de largura**.
- **390×844:** a janela do Chrome não encolheu por comando (janela maximizada). A validação móvel foi feita
  **no mesmo Chrome**, com o PDV dentro de um iframe de 390×844 na mesma origem; as media queries respondem
  à largura do iframe. Conferido: abrir turno, escolher terminal, mapa de mesas, diálogo como folha inferior,
  abas Produtos/Conta, rascunho, conta e pagamento; `scrollWidth` = 390 em todas (sem rolagem lateral).
  **Não é um celular de verdade:** falta conferir em iPhone (Safari/Chrome WebKit) e teclado virtual.
- A impressão da pré-conta foi conferida pelo conteúdo do componente de impressão (o diálogo de impressão do
  navegador trava a automação).
- O "tem certeza?" do fechamento de turno é um `window.confirm` nativo; na automação ele foi aceito por código.

## 2. Defeitos achados na validação e corrigidos neste PR

1. Rascunho abaixo da dobra em telas baixas → o rodapé do rascunho rola para a vista ao crescer.
2. Enter com a busca vazia não lançava o rascunho depois de um atalho → agora lança.
3. "Juntar contas" dizia "Conta de destino", ao contrário da descrição → "Trazer a conta".
4. Diálogo de PIN abria com o foco no "Fechar": os dígitos se perdiam e o Enter fechava sem pedir nada →
   foco vai ao visor quando só há um supervisor.
5. Esc dentro de um diálogo também saía da conta → atalhos da tela ignoram teclas vindas de diálogo.
6. Diálogos abertos pelo menu "…" do item perdiam o foco para o botão do menu → `RowMenu` (design system)
   ganhou a opção `abreDialogo`, **opt-in**: as outras telas não mudam.
7. Pagamento em dinheiro acima da parte numa conta dividida registrava o valor entregue contra a conta toda,
   sem troco → registra só a parte e mostra o troco daquela pessoa.
8. Cartão de produto a 390 px: o código ficava espremido sob o preço → o código é cortado com reticências.

Cada um tem teste (PDV 21 testes de tela; `RowMenu` 4).

## 3. Testes e build

- Backend: suíte completa **7079 passaram, 34 pulados** (470 arquivos); PDV: 76 testes (cálculo, divisão,
  troco, desconto, arredondamento, idempotência, PIN e turno) contra banco de teste local; `tsc` limpo.
- Frontend: suíte completa **4639 passaram** (389 arquivos); `tsc --noEmit` limpo; `vite build` ok.

## 4. O que não mudou (prova pelo diff)

`git diff feat/pdv-fase-0...HEAD --name-only` não lista nenhum arquivo de Agile, faturamento do dia
(`RevenueEntry`), `Cash.tsx` / Caixa Operacional Diário, estoque, DRE/CMV, Cartões ou delivery. Os arquivos
compartilhados só ganham linhas: `schema.prisma` (+413, só modelos novos), `app.ts` (+3, rota `/pdv`),
`menu-permissions.ts` (4 menus do PDV), `App.tsx` (rotas e menu do PDV; o menu móvel abre sem animação só
em `/pdv`), `design-system/index.ts` (+3) e `RowMenu.tsx` (opção nova, opt-in).

## 5. Pendências conhecidas (não resolvidas nesta fase)

Das revisões de código, ainda abertas:

- Escritas aceitas sem sessão de terminal ativa.
- Sem triggers anti-DELETE e sem alguns índices únicos parciais; `turnoId` ausente em `PdvComanda`.
- Desfazer importação de produtos pode cair em erro de chave estrangeira (P2003).
- CPF completo nas respostas da API (LGPD: mascarar).
- Fechamento de turno não é às cegas (o esperado aparece antes da contagem).
- Falta saída administrativa para sessão presa num terminal.
- Sem lista de PINs fracos e sem limite de taxa nas rotas do PDV.
- `clientId` reaproveitado de outra conta não é recusado de forma explícita.
- Numeração de comandas de balcão pode colidir em uso simultâneo.

Vistos na validação:

- Na conta dividida, o troco é mostrado mas **não fica gravado** (o turno mostra "Troco dado R$ 0,00");
  o dinheiro esperado na gaveta está certo.
- Depois de fechar o 1º turno, a tela de abertura ainda sugere "1º turno".
- No diálogo de PIN com motivo, é preciso Tab para chegar ao visor.
- Débito e crédito aparecem como formas de pagamento só com registro manual (maquininha fica para a fase final).

## 6. Autoaprovação corrigida (antes da Fase 2)

Ninguém aprova a própria ação, nem quem tem a permissão de supervisão:

- **Backend:** `validarSupervisor` recusa com 403 quando o supervisor indicado é quem está operando, antes de
  conferir o PIN (não gasta tentativa nem revela se o PIN estava certo) e grava `PDV_AUTOAPROVACAO_RECUSADA`
  no log de auditoria. `GET /pdv/supervisores` não lista quem está operando.
- **Tela:** sem outra pessoa disponível, o diálogo explica e não mostra teclado nem botão de autorizar.
- **Conferido:** teste de integração no banco local, teste de tela, e no Chrome a chamada direta à API
  (contornando a tela) voltou 403 com a trilha gravada.

## 7. Reversão

Ver [ROLLBACK.md](ROLLBACK.md).
