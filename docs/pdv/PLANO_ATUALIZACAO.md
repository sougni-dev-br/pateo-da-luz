# Shine PDV: atualização das instalações

Plano de 11/12/2026, **aprovado pelo Eli** com as recomendações da seção 8. Feito: U1, U2, U3, U4 e U5 (U5 testado com serviço simulado; falta o teste no mini-PC, U6).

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

## 6.1 O que o U3 fixou (para o U5 e para quem publica)

**Onde a loja procura.** `PDV_ATUALIZACAO_URL` (https, sem usuário, parâmetros ou âncora), `PDV_ATUALIZACAO_DIR` (caminho
completo) e `PDV_ATUALIZACAO_CANAL` (`estavel` por padrão). Sem endereço, a atualização fica desligada e a loja segue
vendendo; endereço inválido aparece como aviso na gestão.

**O que se publica no endereço.** `manifesto-piloto.json`, `manifesto-estavel.json`, cada um com o `.sig`, e o
`shine-pdv-X.Y.Z.tar.gz`. O montador grava `manifesto-X.Y.Z-canal.json`: ao enviar para o endereço, o arquivo é
renomeado para o nome do canal (o U6 ou um script de publicação faz isso).

**O que a loja guarda** em `PDV_ATUALIZACAO_DIR`: `baixados\X.Y.Z\` com o pacote (somente leitura), o manifesto e a
assinatura exatamente como vieram, e `estado.json` (última procura, último erro, o que está disponível e a maior
`publicadaEm` aceita **por canal**). A pasta da versão entra inteira ou não entra.

**Contrato com o atualizador (U5).**
- o atualizador cria o arquivo `aplicando` na pasta de atualização ao começar e o apaga ao terminar; enquanto ele existir,
  a procura não baixa, não apaga e não grava nada;
- confere o pacote contra o `manifesto.json` e a assinatura guardados, com a chave pública do programa, e só então usa;
- **ACL ainda não foi aplicada**: a pasta continua com a permissão que o instalador der. O U5/U6 precisa deixá-la gravável
  só por SYSTEM e administradores (o U3 só marca o pacote como somente leitura).

**Condições** (tela do gestor e, no U5, antes de trocar): turno fechado (inclui "em conferência"), nenhuma nota em
contingência, nenhuma comanda na fila, e espaço livre para 3x o pacote + 2x o banco (a mesma conta decide se o download
começa).

**Aviso.** Quem opera vê só "Há uma atualização do PDV"; o texto do que mudou e as condições são da gestão (aba
Atualização, nome e senha de quem administra os cadastros). `obrigatoriaAte` mostra o prazo desde o começo, mais forte
nos últimos 7 dias, e passado o prazo diz que a emissão pode ser recusada. Nada bloqueia a venda.

**Ainda não existe** rota nem botão que aplique: o teste confere que `/aplicar` responde 404.

## 6.2 O que o U4 fixou (backup e restauração; para o U5)

- Variáveis: `PDV_BACKUP_DIR` (pasta, caminho completo; sem ela o backup fica desligado e o programa avisa no log), `PDV_BACKUP_COPIA_DIR` (segundo meio, outro lugar/disco), `PDV_PG_BIN` (pasta `bin` do PostgreSQL; os programas precisam ser da MESMA versão do banco, senão o backup é recusado na hora).
- Comando: `node dist/loja-backup.js fazer [--motivo diario|antes-de-atualizar] | listar | conferir <arquivo> | restaurar <arquivo> --confirmo`. `fazer` devolve **código 2** se o segundo meio está configurado e a cópia falhou: o atualizador NÃO segue nesse caso. Restaurar exige administrador do computador e o programa PARADO.
- Backup: `pg_dump` formato custom em `shine-pdv-<AAAAMMDDTHHMMSS>Z-<motivo>.dump` + `.json` (SHA-256, tamanho, versão do programa). Conferido com `pg_restore --list`, copiado e conferido no segundo meio. Senha só por `PGPASSWORD`. Diário automático dentro do programa (5 min depois de ligar e a cada hora, se o último diário tem mais de 24 h). Retenção: 14 diários, 5 de cada "antes-de-…", e o mais novo de cada tipo nunca sai.
- Restauração: só se NADA entrou depois do backup (pedido, pagamento, nota, turno; contado duas vezes, antes e depois de guardar o estado de agora). Senão: voltar só o programa. Restaura de uma cópia conferida; o script gerado só pode ter SQL comum e blocos de dados (comandos do psql como `\!` são recusados); `DROP SCHEMA public` + recriação numa transação só; antes guarda um backup `antes-de-restaurar` (restaurar tem volta).
- Revisão de segurança (agente independente), tratado: script com comandos do psql, data do manifesto (futuro/diferente do nome), arquivo trocado entre conferir e restaurar, venda no intervalo, retenção, lock_timeout. **Ainda por fazer (U5/U6):** ACL restrita na pasta de backups e do `DATABASE_URL`; manifesto assinado (HMAC com chave fora da pasta); conferir `--version` do `pg_restore`/`psql`; exigir PostgreSQL com `\restrict` (16.10+/17.6+) e papel do banco sem superusuário; limpar resíduos `.restauracao-*`/`*.parcial` ao ligar; conferência profunda dos dados do dump.

## 6.2.1 Permissões: o que o SYSTEM lê e escreve

O atualizador roda como SYSTEM e a loja como uma conta de poucos poderes. Regra: **o atualizador não escreve, apaga nem executa nada a partir de pasta que a conta da loja escreve.**

- `protegido\` (dentro da pasta de instalação; só SYSTEM e administradores): backups `antes-de-atualizar` e `antes-de-restaurar`, a pasta temporária da restauração e o registro do atualizador (`protegido\logs`). O backup diário segue em `backups\`, e de lá só o diário é aceito.
- Segunda cópia: com `PDV_BACKUP_COPIA_DIR` definido, o atualizador exige `PDV_BACKUP_COPIA_PROTEGIDA_DIR`, numa pasta que só administradores escrevem.
- O script de restauração só roda se começar com `\restrict` e terminar com o `\unrestrict` da mesma chave (PostgreSQL 16.10+, 17.6+ ou 18): nesse modo o `psql` recusa comandos como `\!`.
- O pacote baixado é apagado pela própria loja, na procura seguinte.
- **Instalação já feita:** rodar de novo o roteiro do administrador (ou copiar o `lancador.mjs` novo para a raiz): o lançador fica fora das versões e a atualização não o troca.
- O restaurar manual precisa de `PDV_INSTALACAO_DIR` no ambiente para achar os backups de `protegido\`.

## 6.3 O que o U5 fixou (atualizador; para o U6)

**Como o gestor aciona.** Na aba Atualização, **Atualizar agora** (só com as condições em ordem e com o atualizador instalado) pede confirmação e chama `POST /api/pdv-atualizacao/aplicar { versao }`. A rota só confere (gestor, versão que ele viu, condições, nada em andamento), grava `pedido.json` (um só: o segundo toque é recusado) e dispara a tarefa agendada `PDV_ATUALIZADOR_TAREFA` (`schtasks /Run`). Quem troca é o **atualizador** (`dist/atualizador.js`), que confere tudo de novo por conta própria: assinatura, SHA-256, versão posterior, condições. A tela acompanha ("Atualizando, aguarde") e mostra o resultado, que o gestor dispensa com **Entendi**.

**Variáveis do atualizador** (tarefa agendada): `PDV_INSTALACAO_DIR` (tem `versoes\X.Y.Z\` e `atual.json`), `PDV_ATUALIZACAO_DIR`, `PDV_ATUALIZACAO_CANAL`, `PDV_SERVICO_NOME`, `PDV_VERSAO_INICIAL` (só até existir `atual.json`), `DATABASE_URL`, `PDV_BACKUP_DIR` (+ `PDV_PG_BIN`), `PORT`. No programa da loja: `PDV_ATUALIZADOR_TAREFA`.

**Passos e volta.** Abre o pacote (leitor próprio de tar: só arquivo e pasta comuns, nome seguro, limites) em `versoes\X.novo` → confere `package.json` e `dist\loja.js` → para o serviço (`sc.exe`) → backup `antes-de-atualizar` (cópia no segundo meio configurada que falhou = não segue) → `prisma migrate deploy` com o Node e o Prisma do pacote novo → grava `atual.json` (`{versao, anterior}`) → liga → confere `/api/health` (versão certa) e uma consulta ao banco. Qualquer falha: para, reaponta para a anterior (só se ela existe de verdade), **restaura o banco só se nada foi vendido depois do backup** (senão volta só o programa e diz por quê), liga a anterior, confere a saúde e remove a pasta incompleta. Se a anterior também não sobe, o resultado é `falhou`, pedindo ajuda. Queda de energia: ao rodar de novo, o atualizador lê `estado\aplicando` e termina (se a versão nova está de pé) ou desfaz. Ficam no disco a versão em uso e a anterior.

**Onde fica cada coisa** (para o ACL do U6): `PDV_ATUALIZACAO_DIR\estado\` é só do atualizador (`aplicando`, `resultado.json`, `atualizador.lock`, `em-uso\` com a cópia do pacote conferido); o programa da loja só **lê** (a procura respeita `estado\aplicando`). `baixados\`, `pedido.json` e `dispensado.json` o programa da loja escreve.

**Revisão de segurança (agente independente), tratado no código:** o pacote é conferido e usado na MESMA leitura (cópia para `estado\em-uso`); registro de troca forjado (versão de destino não posterior, versão para onde voltar sem programa, apagar a versão em uso) não derruba a loja; um atualizador por vez (bloqueio com PID); pedido descartado se chega no meio de outra troca; pedido gravado de forma exclusiva; o filho que roda as migrations recebe só `DATABASE_URL`, `PATH`, etc.; `PDV_VERSAO_INICIAL` obrigatória sem ponteiro; nomes de serviço/tarefa só alfanuméricos no começo; caracteres de controle e nomes 8.3 recusados no pacote; pastas contam no limite; senha codificada mascarada.

## 6.4 U6, parte já feita (sem máquina): o lançador

`backend/src/instalacao/lancador.mjs` (vai no pacote em `instalacao\\`; o instalador o copia para `C:\\ShinePDV\\lancador.mjs`, fora das versões). É o que o serviço liga: lê `dados\\loja.env` (KEY=valor; o que o serviço já definiu vale mais), lê `atual.json`, roda `versoes\\X\\node\\node.exe versoes\\X\\dist\\loja.js`, guarda a saída em `dados\\logs\\` e sai com o mesmo código do programa. `lancador.mjs atualizador` roda o atualizador da versão em uso com a mesma configuração (é o comando da tarefa agendada). Falta o instalador (pastas, ACL, serviço, tarefa) e o teste no mini-PC, que dependem de decisão e de máquina.

**Modo de produção da loja (15/12).** O `instalacao.env` e o `servico.xml` levam `NODE_ENV=production`, então a loja confere o ambiente ao subir (chave fiscal, raízes da SEFAZ, telas) e recusa a subida se faltar algo. As raízes ICP-Brasil e as telas vêm na própria versão (o lançador aponta para elas). A **chave fiscal** é uma por loja: `chave-fiscal.ps1` (gerado junto, rodar como administrador depois de criar o `loja.env`) gera 32 bytes aleatórios, grava no `loja.env` sem mostrar e nunca troca uma chave existente. **Guarde uma cópia do `loja.env` fora do computador**: sem a chave, os certificados guardados no banco não abrem. A impressão pela rede liga sozinha (`PDV_IMPRESSAO_REDE=0` desliga). Em produção o endereço 127.x deixa de valer para impressora e a SEFAZ simulada é recusada: o teste de instalação não usa nenhuma das duas. Lojas já instaladas não mudam: o `instalacao.env` delas só muda reinstalando.

**Instalação gerada (WinSW, decisão do Eli em 11/12).** `npx tsx scripts/pdv/gerar-instalacao.ts --saida <pasta> [--raiz C:\\ShinePDV]` gera `servico.xml` (WinSW: liga `node\\node.exe lancador.mjs`, reinicia sozinho, conta `NT AUTHORITY\\LocalService`), `tarefa.xml` (SYSTEM, ao ligar, `IgnoreNew`, `lancador.mjs atualizador`), `instalar.ps1` e `lancador.mjs`. Quem roda é um administrador no mini-PC, com o `WinSW-x64.exe` v2.14.2 na mesma pasta (SHA-256 `77bc980a…2448`, conferido pelo roteiro antes de qualquer coisa). O roteiro cria as pastas, fecha as permissões (SYSTEM/Administradores controlam tudo; o serviço só lê o programa e escreve em `dados`, `backups` e `atualizacao`, e só lê `atualizacao\\estado`), instala o serviço e a tarefa e **não liga nada**: antes se coloca a primeira versão em `versoes\\X.Y.Z`, o `node.exe` estável em `node\\`, o `atual.json` e `dados\\loja.env` (com a senha do banco). Testado: texto gerado, XML válido, sintaxe do PowerShell. **Não testado em máquina**: instalar o serviço, as permissões de verdade e uma troca real.

**U6 precisa (ACL e instalação) — falta testar no mini-PC; ainda sem fazer:** `C:\ShinePDV` (raiz, `versoes\`, `dados\`, `PDV_BACKUP_DIR`) e `PDV_ATUALIZACAO_DIR\estado\` graváveis só por SYSTEM e administradores (o resto da pasta das atualizações, gravável pelo usuário do serviço); `loja.env` e `instalacao.env` ficam na raiz (o serviço só lê) e `instalacao.env` vence qualquer outra fonte; a tarefa do atualizador tem permissão de ler e disparar só para a conta do serviço (testado: `LocalService` dispara a tarefa SYSTEM); tarefa agendada com `MultipleInstancesPolicy=IgnoreNew`, rodando o `dist/atualizador.js` da versão em uso também ao ligar o computador (recuperação); o serviço lendo `atual.json` para escolher qual `versoes\X\dist\loja.js` ligar; usuário do banco sem superusuário e `migrate deploy` com usuário reduzido; tela "Atualizando, aguarde" nos aparelhos enquanto o programa está parado (hoje só a gestão acompanha); teste de atualização e de falha no mini-PC; política de migration que só acrescenta conferida no pipeline de publicação.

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
