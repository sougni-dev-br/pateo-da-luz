# Guia: gerar e guardar a chave de assinatura do Shine PDV

Para quem faz: o Eli, uma única vez, no computador dele. Tempo: cerca de 15 minutos.
Decisão D-AT-3 do plano: a chave fica no computador do Eli, com senha e cópia em lugar separado.

## O que é e por que importa

- A **chave privada** assina cada versão do PDV. Sem a assinatura, nenhuma loja aceita a atualização.
- A **chave pública** vai dentro do programa e só serve para conferir a assinatura. Ela pode ir para o repositório.
- **Se a privada se perder**, nenhuma loja consegue mais receber atualização: seria preciso reinstalar uma por uma.
- **Se a privada vazar**, quem a tiver consegue publicar uma versão que as lojas aceitam. Por isso a senha e o cuidado.
- A privada **nunca** entra no repositório, no GitHub, no ERP, em e-mail ou em conversa de chat.

## Passo 1 — Escolher a senha

- Pelo menos 12 caracteres (o programa recusa menos), de preferência uma frase longa.
- Guarde a senha em um gerenciador de senhas (ou em papel, no cofre). **Nunca no mesmo lugar que o arquivo da chave.**
- Digite a senha só no terminal, quando o programa pedir. Ninguém precisa te pedir a senha, nem eu.

## Passo 2 — Escolher onde a chave fica

- Uma pasta **fora** de qualquer repositório, por exemplo `C:\Chaves\ShinePDV\` (o programa recusa pastas dentro de repositório).
- Só o seu usuário do Windows deve acessar essa pasta (propriedades → Segurança).

## Passo 3 — Gerar

No terminal, dentro da pasta `backend` do projeto:

```powershell
npx tsx scripts/pdv/gerar-chave.ts --saida C:\Chaves\ShinePDV\shine-pdv.pem
```

O programa pede a senha duas vezes, grava a privada no caminho dado (nunca por cima de um arquivo existente) e
grava a pública em `src/modules/pdv/atualizacao/chave-publica.ts`.

## Passo 4 — Conferir e guardar a pública no repositório

- Abra `chave-publica.ts`: deve ter um texto longo no lugar de `null`.
- Faça o commit **só desse arquivo**. A chave pública não é segredo.
- Importante: a partir desse commit, as versões do PDV só se atualizam se forem assinadas por esta chave.

## Passo 5 — Cópias da privada

Faça **duas** cópias do arquivo `.pem`, em lugares diferentes do computador:

1. Um pendrive guardado em lugar fechado (casa ou cofre da empresa).
2. Outro meio que não fique ligado a este computador (outro pendrive em outro local).

A senha continua guardada separada das cópias. Sem a senha, o arquivo não serve; sem o arquivo, a senha não serve.

## Passo 6 — Testar que a cópia funciona

1. Monte um pacote de teste com a chave (ver `ROTEIRO_TESTE_MINIPC.md`) usando a **cópia** do pendrive.
2. Se o pacote assinar sem erro, a cópia e a senha estão certas.

## O que fazer se...

| Situação | O que fazer |
|---|---|
| Esqueci a senha | Sem a senha a chave não abre. Se ainda há lojas sem a chave nova, é preciso gerar outra e reinstalar cada loja. Por isso a senha vai para um gerenciador. |
| Perdi o arquivo, mas tenho a cópia | Restaure a cópia. Nada muda para as lojas. |
| Perdi o arquivo e todas as cópias | Gerar outra chave com `--trocar` e reinstalar cada loja à mão. |
| Suspeito que vazou | Avise antes de publicar qualquer versão. A troca de chave deve ser feita por uma atualização assinada pela chave antiga, antes que alguém a use. |
| Trocar a chave sem motivo | Não faça: use `--trocar` apenas com a orientação do plano (§4.2). |

## O que ainda falta para a primeira versão real

- Gerar esta chave (este guia).
- Decidir o endereço onde as versões ficam publicadas (GitHub Releases, conforme o plano) e o canal piloto.
- Reunir os certificados raiz (ICP-Brasil) e o Node oficial que vão dentro do pacote; baixar exige autorização do Eli.
- Publicar uma versão é um deploy: só com autorização.
