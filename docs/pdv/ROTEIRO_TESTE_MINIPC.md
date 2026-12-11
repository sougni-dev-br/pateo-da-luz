# Roteiro de teste: instalar e atualizar o Shine PDV numa máquina de teste

Para o Eli rodar numa máquina **separada** (um mini-PC de teste ou uma máquina virtual do Windows). **Nunca** na máquina da loja nem no seu computador de trabalho. Nada aqui toca em produção, no ERP ou no Agile. Se algo der errado, a máquina de teste se refaz; anote o que viu e me traga.

Quem faz cada coisa: **[Você]** na máquina de teste; **[Eu]** no computador de desenvolvimento.

## 0. O que precisa estar pronto antes

| Item | Quem | Observação |
|---|---|---|
| Máquina de teste com Windows 10/11, conta de administrador | Você | Máquina virtual serve. Tire uma "foto" (snapshot) antes de começar. |
| PostgreSQL (versão 16 ou superior) instalado na máquina de teste | Você | Banco vazio chamado `pdv_teste`. Anote a senha só para você. |
| `node.exe` do Node 22 | Eu | Já vai no zip (v22.24.0, de nodejs.org, SHA-256 do zip `4263b6f7…3366` conferido). |
| `WinSW-x64.exe` v2.14.2 | Eu | Já baixado e conferido (SHA-256 `77bc980a…2448`). |
| Chave de assinatura **de teste** | Você | Só a Parte B precisa. Use uma chave de teste, nunca a definitiva. |

## Parte A: instalar (não precisa de assinatura nem de internet)

Objetivo: provar que o serviço instala, liga, reinicia sozinho e que as permissões estão certas.

1. **[Eu]** Já gerei `C:\Projeto_pateo_Claude\teste-minipc\shine-pdv-teste-parte-a.zip` (a pasta `instalacao`, com o WinSW já conferido, e a pasta `versao-0.1.0`, **sem assinatura, só para este teste**). Copie o zip para a máquina de teste (pen drive ou pasta compartilhada) e extraia, por exemplo, em `C:\Teste`.
2. **[Você]** Na máquina de teste, abra o **PowerShell como administrador**, entre na pasta `C:\Teste\instalacao` e rode `.\instalar.ps1` (se o Windows bloquear scripts: `Set-ExecutionPolicy -Scope Process Bypass` antes). Esperado: termina com "Pronto" e **não liga** nada. Se aparecer "SHA-256 diferente", pare e me avise.
3. **[Você]** Copie a pasta `C:\Teste\versao-0.1.0` para `C:\ShinePDV\versoes\0.1.0` (o conteúdo, de modo que exista `C:\ShinePDV\versoes\0.1.0\dist\loja.js`), o `node.exe` (que vem no zip, na pasta `node`) para `C:\ShinePDV\node\` e crie `C:\ShinePDV\atual.json` com `{"versao":"0.1.0","anterior":null,"trocadoEm":"2026-12-12T12:00:00.000Z"}`.
4. **[Você]** Crie `C:\ShinePDV\dados\loja.env` com as linhas abaixo (troque `SENHA` pela do seu banco de teste; **não** me mande essa senha):
   ```
   DATABASE_URL=postgresql://postgres:SENHA@127.0.0.1:5432/pdv_teste
   PORT=3401
   PDV_VERSAO_INICIAL=0.1.0
   PDV_ATUALIZACAO_CANAL=piloto
   ```
5. **[Você]** Ligue o serviço: `Start-Service ShinePDV`. Abra `http://127.0.0.1:3401/api/health` no navegador da máquina de teste.

Confira e anote **sim/não** em cada linha:

- [ ] O endereço de saúde responde com a versão `0.1.0`.
- [ ] `C:\ShinePDV\dados\logs\loja-<data>.log` existe e diz "ligando a versão 0.1.0".
- [ ] Parar o processo `node.exe` do serviço pelo Gerenciador de Tarefas: em até ~1 minuto ele volta sozinho.
- [ ] Reiniciar a máquina: o serviço volta sozinho, sem ninguém entrar no Windows.
- [ ] Abrir o PDV de outro aparelho da mesma rede (`http://<ip-da-máquina>:3401`) funciona. Se não abrir, o problema provável é o firewall: anote.
- [ ] Permissões: numa janela de PowerShell **sem** administrador, tentar criar um arquivo em `C:\ShinePDV\versoes` e em `C:\ShinePDV\atualizacao\estado` deve dar **acesso negado**. Em `C:\ShinePDV\dados` e `C:\ShinePDV\backups` o serviço escreve (o backup diário aparece em `backups` no dia seguinte, ou rodando o backup manual da tela).
- [ ] A tarefa `ShinePDV-Atualizador` aparece no Agendador de Tarefas, conta SYSTEM, "Não iniciar uma nova instância" nas regras de várias instâncias.

## Parte B: atualizar de verdade (precisa de chave de teste e de um endereço https)

Objetivo: provar o caminho todo: aviso na tela → botão → troca → conferência → e a **volta** quando dá errado.

**Pré-requisitos que ainda dependem de decisão do Eli:**
- Uma chave de teste gerada (`scripts/pdv/gerar-chave.ts`, guardada fora do repositório) e a **pública gravada** em `chave-publica.ts`. Enquanto estiver vazia, a loja recusa qualquer atualização (de propósito). O pacote `0.1.0` da Parte A precisa ter sido montado já com essa chave.
- Um endereço **https** onde ficam os arquivos de teste (`manifesto-piloto.json`, sua assinatura e o pacote). Publicar, mesmo de teste, precisa da autorização do Eli. Com ele, acrescente no `loja.env` a linha `PDV_ATUALIZACAO_URL=https://...` e reinicie o serviço.
- Duas versões de teste montadas por mim: `0.1.1` (boa) e `0.1.2` (de propósito defeituosa: sobe o programa, mas a saúde falha).

Cenários (anote o que a tela mostra e o que o `atualizador-<data>.log` diz):

1. **Atualização boa.** A tela de Atualização avisa "versão 0.1.1 disponível" → **Atualizar agora** → confirmar. Esperado: "Atualizando, aguarde", o programa fica parado por alguns minutos, volta na `0.1.1`; resultado "atualizada"; `C:\ShinePDV\versoes` guarda só `0.1.1` e `0.1.0`; o saúde mostra `0.1.1`. Antes dela, aparece um backup "antes-de-atualizar".
2. **Venda em andamento.** Com uma comanda aberta (ou caixa aberto), o botão fica desabilitado e diz por quê. Feche e tente de novo.
3. **Versão defeituosa (a que não sobe).** Atualize para `0.1.2`. Esperado: o atualizador volta sozinho para a `0.1.1`, o resultado diz "voltou" com o motivo, e as vendas feitas no teste continuam lá. **Faça antes uma venda de teste** para conferir.
4. **Queda de energia no meio.** Comece uma atualização boa e, enquanto o aviso "Atualizando" aparece, **desligue a máquina virtual à força**. Ao ligar de novo, o atualizador deve terminar ou desfazer sozinho (resultado "atualizada" ou "voltou") e o PDV deve voltar a responder. Se ficar parado, anote o conteúdo de `C:\ShinePDV\atualizacao\estado\aplicando` e do log.
5. **Arquivo adulterado.** Troque um byte do pacote publicado e tente atualizar: esperado, recusa ("SHA-256 não confere") e **nada** muda na loja.
6. **Dois toques seguidos** em Atualizar agora: só um pedido vale; o segundo diz que já há atualização em andamento.

## O que me trazer

Para cada item: **sim / não / estranho**, mais, se for "não" ou "estranho": a mensagem da tela (foto serve) e os arquivos `atualizador-<data>.log` e `loja-<data>.log` de `C:\ShinePDV\dados\logs`. **Antes de enviar um log, confira que não tem senha** (a senha do banco é mascarada, mas olhe mesmo assim).

## O que este teste NÃO cobre

- A tela "Atualizando, aguarde" nos **aparelhos de venda** (hoje só a gestão acompanha); fica para depois.
- Atualização com internet ruim ou instável; testar na loja real, no canal piloto.
- O certificado fiscal e o envio de nota fiscal (raízes ICP-Brasil), que vêm com o pacote final.
