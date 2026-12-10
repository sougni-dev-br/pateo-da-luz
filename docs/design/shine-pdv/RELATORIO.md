# Shine PDV: relatório da implementação

Branch `feat/shine-pdv-design`, a partir de `feat/pdv-a3-b-telas-da-loja` (PR 435). Nada foi para produção.

## O que ficou pronto

| Etapa | Entrega |
|---|---|
| 1 | Design no repositório, `tokens.css`, fontes locais com licença, marca, favicon e nome |
| 2 | Componentes em `frontend/src/ui` e a rota `/dev/componentes` |
| 3 | Telas 1 (parear), 2 (quem vai atender), 3 (caixa fechado) e 3b (PIN) |
| 4 | Telas 4 (mesas), 5 (lançamento) e 5b (conta no celular) |
| 5 | Tela 6 (fechamento e conta dividida) |
| 6 | Rota só de leitura `GET /pdv-aparelho/situacao` e a tela 7 (sem internet) |

## Verificações

- Testes do PDV no frontend: 245 passando. Testes novos do servidor (`situacao`, fronteira e regras de rota): passando.
- Tipos sem erro; lint com 58 avisos e 0 erros (os mesmos de antes); build do ERP e build da loja passando.
- Chrome, sobre uma cópia local descartável do banco, em 390×844, 1280×800 e 1440×900: sem rolagem horizontal.
- Fluxos no navegador: parear (telas), abrir caixa com PIN, escolher atendente, abrir mesa, lançar, enviar para produção,
  dividir e desfazer, receber, emitir NFC-e na SEFAZ simulada, autorizada e em contingência.
- Nas telas medidas a 1440×900: nenhum texto abaixo do contraste AA, nenhum controle sem nome, nenhum alvo menor que
  48 px, nenhum recurso carregado de fora.
- Teclado: a folha da conta prende o foco, fecha com Esc e devolve o foco ao botão que a abriu.
- Revisão de código: 2 defeitos graves e 1 médio, os três corrigidos com teste (diálogos atrás da folha no celular,
  Enter fechando a janela do PIN, filtro "Livres" vazio).

## O que NÃO foi verificado

- axe ou Lighthouse: não estão instalados. A conferência de contraste e de nomes acima foi feita por script próprio.
- Navegação só por teclado em todas as telas: testada apenas na folha da conta e na janela do PIN.
- iPhone de verdade e impressão do cupom em impressora térmica.
- Rede cortada de fato (DevTools offline). A tela 7 foi vista com a resposta do servidor simulada; a venda com a SEFAZ
  fora do ar foi feita de verdade na simulação.

## Diferenças intencionais em relação às pranchas

- "Mesa nº" com teclado continua sendo a primeira tela; o mapa abre em "Ver mesas".
- Conta à esquerda e produtos à direita, como a equipe já usa. O pagamento fica na coluna da conta, que alarga.
- PIN com 6 dígitos (a prancha mostra 4).
- Sem total vendido antes da identificação e sem painel do turno.
- "Registrar" e "Fechar a parte" continuam separados; a divisão é só em partes iguais.
- − e + valem só antes de lançar; o que a prancha não desenha ficou em "Mais ações".
- O botão de lançar mantém o rótulo "Lançar na conta" (o catálogo não diz o que vai para a cozinha).
- A tela 7 não tem "Ver fila de notas": a fila é vista em Gestão › Cupons, com a senha do gestor.
- "SEFAZ ok" quer dizer "há internet e nenhuma nota parada"; o sistema não consulta o serviço de status da SEFAZ.
- Ícone PNG do app (iPhone) não gerado.

## Dados que o servidor ainda não fornece

- Tentativas restantes da senha, resumo do turno e do último fechamento, nome do computador da loja.
- A pré-conta ainda traz o nome do restaurante escrito no código (`ImpressaoPreConta.tsx`).

## Mudança no servidor

Uma rota, autenticada pelo token do aparelho: conta as notas em contingência, lê o nome do emitente e abre e fecha uma
conexão TCP com o servidor da SEFAZ, no máximo uma vez a cada 30 s. Não emite, não transmite e não grava.
