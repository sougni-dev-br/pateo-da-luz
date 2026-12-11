# Shine PDV: atualização das instalações

Plano de 11/12/2026, **aprovado pelo Eli** com as recomendações da seção 8. Feito: U1.

## 1. O pedido

> O PDV tem que ser de fácil atualização: assim que desenvolvermos uma atualização, onde ele estiver instalado,
> quando conectado à internet, deve aparecer a opção de atualização.

## 2. O que existe hoje

- O programa da loja (`backend/src/loja.ts`) não tem número de versão: `/api/health` não informa qual está rodando e
  os `package.json` estão parados em `0.1.0`.
- Não há pacote, instalador, serviço do Windows nem backup. São os PRs (f) e (g) do plano A3, ainda não feitos.
- As telas não usam *service worker*: celular e tablet pegam as telas do servidor ao recarregar.
- A loja usa as mesmas migrations do ERP, com as tabelas do ERP vazias (decisão D-A3-2). Uma atualização da loja
  pode, portanto, carregar migration que nasceu por causa do ERP.

## 3. Como funciona para quem usa

1. A loja procura versão nova ao ligar, a cada 6 horas e no botão **Procurar agora**.
2. Havendo versão, baixa e confere o pacote em segundo plano. Só depois de conferido aparece
   **"Atualização disponível"** na gestão, com o número, a data e o que mudou. O caixa vê só um aviso discreto.
3. O gestor, identificado com a senha, toca em **Atualizar agora**.
4. Se alguma condição não estiver atendida, a tela diz qual, em vez de começar:
   - turno de caixa fechado;
   - nenhuma nota em contingência ou sem resposta da SEFAZ;
   - fila de impressão vazia;
   - espaço em disco para o backup.
5. Durante a troca, os aparelhos mostram "Atualizando, aguarde". Ao fim, recarregam sozinhos.
6. A tela informa se deu certo ou se a loja voltou para a versão anterior, e por quê.

Sem internet, nada muda: o PDV continua vendendo na versão em que está.

## 4. Como funciona por dentro

### 4.1 O pacote

Um arquivo por versão com o programa compilado, as telas, o Node na versão fixada, o motor do Prisma, as migrations,
o XSD e as raízes ICP-Brasil. A loja nunca baixa código-fonte nem roda `npm install`.

Junto vai um **manifesto**: versão, data, texto do que mudou, tamanho, SHA-256 do arquivo, versão mínima de partida e,
quando houver, a data limite (`obrigatoriaAte`).

### 4.2 Assinatura

- O manifesto é assinado (Ed25519). A chave pública vai dentro do programa; a **privada fica com o Eli**, protegida por
  senha, com uma cópia guardada em outro lugar. Ela não entra no repositório nem no GitHub.
- A loja recusa: assinatura inválida, arquivo com SHA-256 diferente e versão **menor** que a instalada (senão alguém
  poderia reinstalar uma versão antiga com defeito conhecido).
- Perder a chave privada significa reinstalar cada loja à mão. Trocar de chave se faz numa atualização assinada pela
  antiga.

### 4.3 Quem troca o programa

O programa não substitui a si mesmo. Um **atualizador** separado, pequeno, instalado como tarefa do Windows, faz a
troca. As versões ficam em pastas separadas e um ponteiro diz qual está em uso:

```
C:\ShinePDV\versoes\1.4.0\
C:\ShinePDV\versoes\1.5.0\
C:\ShinePDV\atual        -> versoes\1.5.0
C:\ShinePDV\dados\       (configuração, chave mestra e backups; a atualização não toca)
```

Passos: conferir as condições, parar o serviço, fazer backup do banco, aplicar as migrations, apontar para a versão
nova, ligar e conferir a saúde (programa responde, informa a versão certa e o banco aceita consulta).

### 4.4 Quando dá errado

| Momento da falha | O que o atualizador faz |
|---|---|
| Download ou assinatura | Descarta; nada foi tocado |
| Backup | Não começa a troca |
| Migration, ou a versão nova não sobe | Volta o ponteiro e **restaura o backup**. Seguro porque a loja está fechada e nada foi vendido |
| Queda de energia no meio | Ao ligar, retoma do último passo registrado ou volta para a anterior |
| Defeito percebido depois de já ter vendido | Volta **só o programa**. Restaurar o banco apagaria vendas e notas emitidas |

A última linha exige uma regra para todas as versões: **migration só acrescenta**. Remover ou renomear coluna só duas
versões depois de o programa ter parado de usá-la. Assim a versão anterior roda no banco novo. Um teste na publicação
recusa pacote com `DROP` ou `RENAME` sem liberação explícita.

### 4.5 Atualização obrigatória

Quando a SEFAZ muda uma regra com prazo, a versão leva `obrigatoriaAte`. A loja mostra o prazo desde o começo e o aviso
fica mais forte nos últimos 7 dias. **A loja não é bloqueada nem atualiza sozinha**: passado o prazo, o aviso diz que a
emissão pode ser recusada.

### 4.6 Banco de produção

Na loja, a atualização aplica migration no banco de produção dela. O toque do gestor em **Atualizar agora** é a
autorização, o backup é obrigatório e sem ele a troca não começa. Isso vale só para a loja: o ERP continua com a regra
de hoje (migration em produção apenas com autorização, depois de `pg_dump`).

## 5. Publicação de uma versão

1. Junta-se o que vai na versão e roda-se a suíte.
2. Um comando monta o pacote, calcula o SHA-256 e assina (pede a senha da chave).
3. Publica primeiro no canal **piloto**. Depois de alguns dias sem problema, o mesmo pacote vai para o canal
   **estável**. Cada loja segue um canal.

Publicar versão é um deploy: só com autorização.

## 6. PRs

| PR | Entrega | Precisa de máquina? |
|---|---|---|
| U1 | Número de versão no programa e nas telas; telas recarregam quando a versão do servidor muda | Não |
| U2 | Montar e assinar o pacote; conferir assinatura, SHA-256 e versão | Não |
| U3 | Procurar, baixar e mostrar "Atualização disponível", com as condições (ainda sem aplicar) | Não |
| U4 | Backup e restauração do banco (a parte de backup do PR (f) da A3) | Não |
| U5 | Atualizador: trocar, conferir e voltar | Teste no computador do Eli |
| U6 | Instalação como serviço e teste de atualização e de falha no mini-PC (dentro do PR (g)) | **Sim** |

Ficam para o U3 e o U5, apontados na revisão de segurança do U2:

- a conferência e o uso do pacote são sobre a **mesma cópia**, numa pasta que só SYSTEM e administradores escrevem;
  `C:\\ShinePDV` recebe permissão explícita (pasta na raiz de `C:` costuma aceitar escrita de qualquer usuário);
- a loja guarda a maior `publicadaEm` já aceita, para não receber de volta um manifesto antigo. Versão retirada se
  resolve publicando outra com número maior.

Cada um com testes primeiro, revisão independente e como desfazer. O atualizador roda como administrador e recebe
arquivo da internet: U2 e U5 passam por revisão de segurança.

A primeira instalação em cada loja continua manual. A atualização automática vale a partir dela.

## 7. Fora deste plano

- Painel nosso com a versão de cada loja: depende da nuvem (A4).
- Licença e cobrança para outros restaurantes.
- Atualização do Windows, do PostgreSQL de versão principal e firmware das impressoras.

## 8. Decisões para o Eli (recomendação em negrito)

| # | Decisão | Opções |
|---|---|---|
| D-AT-1 | Onde publicar os pacotes | **(a) Releases do GitHub** (sem custo; o código já é público, e a assinatura é o que protege); (b) servidor próprio (mais controle, mais um serviço para manter e pagar) |
| D-AT-2 | Quem aplica | **(a) o gestor, pelo botão**; (b) sozinha de madrugada, com opção de adiar |
| D-AT-3 | Chave de assinatura | **(a) no seu computador, com senha e cópia em lugar separado**; (b) em dispositivo físico (token), quando houver cliente de fora |
| D-AT-4 | Canal piloto antes do estável | **(a) sim**; (b) um canal só, enquanto houver uma loja |
| D-AT-5 | Quando começar | **(a) U1 a U4 agora, que não pedem equipamento**; (b) junto com a compra do mini-PC |
