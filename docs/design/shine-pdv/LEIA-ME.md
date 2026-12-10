# Shine PDV · Pacote de design (sistema Faísca)

Fonte da verdade visual do frontend do Shine PDV. Tudo aqui foi aprovado. Em caso de conflito entre este arquivo e o HTML de referência, vale este arquivo.

## O que tem em cada pasta

| Pasta | Conteúdo | Como usar |
|---|---|---|
| `tokens/tokens.css` | Todas as variáveis `--sh-*` (cor, tipo, espaço, cantos, toque, sombra, véu) | Copiar sem alterar para `src/styles/tokens.css` |
| `marca/` | Símbolo, logotipo, favicon e versão preta para impressora térmica | Usar como estão. Ver "Marca" abaixo |
| `referencia-html/sistema/` | Pranchas de fundamentos, componentes e tokens | Ler para medidas e estados exatos. **Não copiar o HTML** |
| `referencia-html/telas/` | Uma prancha por tela, em 375 px (celular) e 1280 px (tablet/PC) | Idem: é a referência de layout, não é código de produção |
| `imagens/` | Opcional: PNGs exportados do canvas | Se houver, conferir o resultado contra elas |

### Como ler o HTML de referência

- Os arquivos `.dc.html` são pranchas do editor de design. Os elementos `<x-dc>`, `<helmet>`, `<sc-for>` e `<sc-if>` e o `<script type="text/x-dc">` são do editor e **não existem no app**.
- Os estilos estão inline com `var(--sh-*)`. As classes de apoio (`.btn`, `.btn-pri`, `.campo`, `.inp`, `.aviso`, `.chip`, `.mesa`, `.pag`, `.seg`, `.passo`, `.tecla`, `.pin`, `.nm`, `.avt`, `.topo`) estão no `<style>` de cada arquivo. Elas viram componentes React com CSS próprio.
- Os tamanhos de prancha são fixos (375×812 e 1280×800). O app é fluido: 375 vale para celular (até 767 px) e 1280 vale para tablet e PC (a partir de 768 px).
- Nomes, valores e produtos nas pranchas são fictícios.

## Marca

- O símbolo é uma faísca de quatro pontas num ladrilho açafrão, e o logotipo é "shine" em minúsculas grossas (Bricolage Grotesque 800).
- Abaixo de 32 px, use `simbolo-pequeno-*` (sem a faísca menor e com a faísca maior mais gorda).
- Impressora térmica de 80 mm: use `logotipo-preto-termica.svg`, só preto, sem cinza. Rasterizar em 1 bit antes de mandar para a impressora.
- Os SVGs de logotipo usam texto com a fonte Bricolage Grotesque. Antes de imprimir ou de usar fora do app, converter o texto em contorno ou rasterizar com a fonte carregada.

## Fontes (todas SIL OFL, embutidas no app)

| Papel | Família | Pesos |
|---|---|---|
| Títulos, números grandes, teclas | Bricolage Grotesque | 500, 800 |
| Interface e textos | Figtree | 400, 500, 600, 700 |
| Código de pareamento, NFC-e | IBM Plex Mono | 400, 600 |

Tudo local, em woff2. Nada de Google Fonts nem CDN em tempo de execução. Opção prática: pacotes `@fontsource` instalados pelo npm e importados no build.

## Regras do sistema

1. Tema claro apenas. Não fazer tema escuro.
2. Cores só por token: nenhum hex nem `rgb()` fora de `tokens.css`.
3. O açafrão (`--sh-acafrao`) é só marca e ação principal, nunca status. Texto sobre açafrão é sempre `--sh-tinta`.
4. Status (sucesso, aviso, erro) sempre com cor, ícone e texto. Nada é comunicado só por cor.
5. Alvo de toque mínimo de 48 px. Dinheiro, turno, PIN e teclado numérico usam 64 px.
6. Contraste WCAG AA (os pares de cor dos tokens já passam).
7. Foco visível: `outline: 3px solid var(--sh-foco); outline-offset: 2px`. Em campos, o foco é borda tinta mais anel açafrão de 3 px.
8. Números com `font-variant-numeric: tabular-nums`.
9. Ícones de traço de 2 px em grade de 24, com cor do texto. Ícone sozinho só com `aria-label`. Os desenhos estão em `referencia-html/sistema/Sistema-Fundamentos.dc.html`.
10. A observação de item abre pelo ícone "+", expansível, nunca como campo fixo.
11. O caixa se chama "Caixa Operacional Diário", com 1º e 2º turno.
12. Folhas e janelas usam o véu `--sh-veu`, `role="dialog"`, `aria-modal`, foco preso dentro e Esc para fechar, com o foco voltando ao botão que abriu.
13. Animações de no máximo `--sh-duracao` (120 ms). O menu e a navegação no celular respondem na hora.

## Componentes (`src/ui`)

| Componente | Variantes e estados | Referência |
|---|---|---|
| Botao | primário, secundário, escuro, perigo, fantasma · M 48, G 56, XG 64 · normal, pressionado, foco, desabilitado · só ícone | Sistema-Componentes |
| Campo | normal, foco, erro (ícone e mensagem), desabilitado · variante código (mono, hífen automático, formato ABCD-EF23, alfabeto sem 0/O/1/I) | Sistema-Componentes |
| Aviso | sucesso, aviso, erro, neutro · com ícone e título | Sistema-Componentes |
| ChipStatus | internet ok, SEFAZ ok, sem internet, contingência com contagem, SEFAZ fora do ar | Sistema-Componentes |
| Seletor (segmentado) | opção ativa, opção bloqueada com cadeado | T3 |
| Passo (quantidade) | − valor + com 48 px | T5 |
| MesaTile | livre (tracejada e "livre"), ocupada (preenchida, com tempo e valor), conta pedida (invertida, com ícone) | Sistema-Componentes, T4 |
| FormaPagamentoTile | 6 formas · selecionada com borda tinta, fundo açafrão suave e check | T6 |
| BotaoAtendente | avatar com iniciais e nome · selecionado | T2 |
| TecladoPIN | 3×4 com teclas de 64 px, apagar, Confirmar desabilitado até 4 dígitos | T3b |
| PontosPIN | cheio e vazio, mais o texto "N de 4 dígitos" com aria-live | T3b |
| Folha (bottom sheet) | véu, puxador, título e botão de recolher | T5b, T3b-375 |
| Janela (modal) | véu, centralizada, 440 px | T3b-1280 |
| BarraTopo | início (logo, turno, Gestão), contexto (voltar, título, subtítulo, chips) | todas |

## Telas

| # | Tela | Arquivos | Comportamento que importa |
|---|---|---|---|
| 1 | Parear aparelho | T1-Parear-375 / -1280 | Código ABCD-EF23 com hífen automático, nome do aparelho, aviso de servidor encontrado na rede local, botão Parear. No PC, painel açafrão com 3 passos |
| 2 | Início, caixa aberto | T2-Inicio-aberto-375 / -1280 | "Quem vai atender?" com 2 a 12 nomes (2 colunas no celular, 4 no PC). Chips de internet e SEFAZ. Gestão discreta. No PC, painel com o resumo do turno e Venda no balcão |
| 3 | Início, caixa fechado | T3-Inicio-fechado-375 / -1280 | Seletor de turno (o já fechado aparece bloqueado), fundo de troco, Abrir caixa. No PC, painel com o último fechamento |
| 3b | PIN do gerente | T3b-PIN-375 / -1280 | Abre ao tocar em Abrir caixa. Celular em folha, PC em janela. Erro mostra as tentativas restantes e o bloqueio temporário. No PC aceita teclado físico |
| 4 | Mapa de mesas | T4-Mesas-375 / -1280 | Até 100 mesas (4 colunas no celular, 10 no PC), com rolagem. Filtros com contagem, Balcão e "Ir para a mesa nº" (PC) |
| 5 | Lançamento | T5-Lancamento-375 / -1280 | Grupos, produtos e conta. No PC a conta fica ao lado. No celular, uma barra fixa mostra o total e o botão Ver conta |
| 5b | Ver conta | T5b-Ver-conta-375 | Folha com os itens, Passo, observação pelo "+", totais, Enviar para a cozinha e Fechar conta |
| 6 | Fechamento | T6-Fechamento-375 / -1280 | Total com serviço, dividir por N, status de cada pessoa, 6 formas de pagamento, recebido e troco, CPF na nota opcional, uma NFC-e por pessoa |
| 7 | Sem internet | T7-Sem-internet-375 / -1280 | Aviso amarelo "Sem internet: a venda segue e a nota sai em contingência", chips trocados, fila de notas. Nada bloqueia a venda |
