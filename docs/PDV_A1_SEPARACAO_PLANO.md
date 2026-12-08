# PDV — Fase A1: separar o PDV do ERP (para autorização)

Data: 07/12/2026 · Branch: `feat/pdv-a1-separacao` (a partir de `feat/pdv-arquitetura-local`, PR #393) · Base: [PDV_ARQUITETURA_LOCAL_PLANO.md](PDV_ARQUITETURA_LOCAL_PLANO.md) §4, aprovado pelo Eli em 07/12/2026 (D-A1 a D-A8).

**Aprovado pelo Eli em 08/12/2026** (§16): todas as decisões pelas recomendações, e começar pelo PR (b). O plano passou por uma revisão independente antes da aprovação (§15). Migrations, scripts com `--aplicar` e deploy continuam pedindo autorização no momento de cada um (§17).

Nomes de pessoas, categorias e valores nos exemplos são fictícios.

## 1. O que a A1 resolve

Hoje o PDV só funciona dentro do ERP. Ele lê do ERP:
- o usuário e as permissões;
- o cardápio e a empresa.

E grava na auditoria e nos avisos do ERP.

A fase A3 vai instalar o PDV num servidor da loja **sem o ERP**. Para isso, a A1 dá ao PDV a sua própria versão de cada uma dessas coisas. O ERP fica ligado só por **vínculos externos**: um id do ERP guardado como texto, sem chave estrangeira.

**Para quem opera, nada muda.** O PDV continua na nuvem, no mesmo servidor e no mesmo banco do ERP. O caixa, o garçom e o gerente entram, lançam e fecham como hoje. O que muda é de onde o PDV lê.

**Duas regras guiam a fase:**

1. **O histórico não é reescrito.**
   - Toda pessoa que já aparece no PDV vira uma `PdvPessoa` **com o mesmo id** do usuário do ERP.
   - Toda categoria já usada vira uma `PdvCategoria` **com o mesmo id** da categoria do ERP.
   - Nenhuma linha de turno, conta, item, pagamento ou evento é alterada. A conferência de antes e depois prova isso (§6.5).
2. **Tudo o que o PDV ainda precisa do ERP passa por uma só porta**, a "ponte com o ERP" (§5). No servidor da loja (A3), a ponte é trocada por uma versão vazia, e o PDV funciona sem ela.

**Fica fora:**
- o servidor da loja, o instalador e o build próprio (A3);
- a sincronização loja ↔ nuvem e o painel na nuvem (A4);
- o código da emissão de NFC-e (Fase 2 (c), em outra sessão);
- Agile, faturamento, estoque, DRE e Caixa Operacional, que continuam intocados.

**Situação de produção:** nenhuma migration do PDV foi aplicada em produção (ver `docs/pdv/ROLLBACK.md`).
- A A1 roda **só no banco local**, que tem dados de teste das Fases 1, 1B e 2.
- No dia em que o PDV for para produção, as tabelas do PDV nascem vazias. O preenchimento só cria as pessoas com permissão do PDV e as categorias ativas.

## 2. Condições que valem a fase inteira

1. **Migration só no banco local**, e **só com a sua autorização**. `pg_dump` antes de aplicar.
2. **As migrations da A1 só acrescentam**: criam tabelas, acrescentam valores de enum e preenchem. Não alteram coluna, não apagam e não reescrevem nada que existe (§6).
   - Tirar ou trocar restrição fica numa migration de **contração**, com autorização própria (§7).
3. **Regras de sempre:**
   - dinheiro em `Decimal`;
   - fuso America/Sao_Paulo;
   - nenhuma senha, PIN, hash, token, código de uso único ou `FISCAL_CHAVE_MESTRA` em log, resposta, evento ou documento.
4. **Fronteiras do PDV:** ele não grava em faturamento, estoque, DRE nem Caixa Operacional. O Agile não é tocado.
5. **O hash da senha do PDV (o "PIN") continua numa tabela própria, `PdvSenha`**, separada do cadastro da pessoa.
   - Nenhuma resposta da API devolve o hash.
   - O cadastro da pessoa só sabe "tem senha / bloqueada".
   - Assim, na A4, a sincronização manda a pessoa para a nuvem e deixa o hash na loja (arquitetura §5). O código de cadastro de senha (§8.4) segue a mesma regra.
6. **A Fase 2 (c) corre em paralelo** na worktree `wt-pdv-fase1`, branch `feat/pdv-fase-2-c`. A A1 não mexe no código da emissão.
   - Tudo o que toca `fiscal/` ou as telas fiscais fica para o último PR (§9).
   - As migrations da A1 só são criadas depois que as da 2 (c) estiverem na pilha (§6, §12 R-A1-1).

## 3. O que existe hoje, conferido no código

Conferido em 07/12/2026:
- imports de fora e `prisma.<modelo>` em `backend/src/modules/pdv` e `backend/src/modules/fiscal`;
- relações do Prisma e SQL cru nos mesmos módulos;
- o schema a partir da linha 5103 de `backend/prisma/schema.prisma`;
- as telas em `frontend/src/pages/pdv`.

### 3.1 O que o backend do PDV lê ou grava do ERP

| Dependência | Onde no código | Uso |
|---|---|---|
| **Sessão do ERP** (`getSessionUser`, `requestIp`) | `pdv.routes.ts:5` e `:61` (`autorDaSessao`) | Toda rota `/pdv` identifica o autor pela sessão do ERP |
| **Guarda global do ERP** (`requireMenuAccess`) | `app.ts:186`, antes de `/pdv` (`app.ts:240`). O `/pdv-aparelho` (`app.ts:185`) não passa por ela | Permissão de menu e ação do ERP. **Também barra a conta com troca de senha obrigatória** (`menu-permissions.ts:772-777`, `MUST_CHANGE_PASSWORD`) |
| **Permissões do ERP** (`getEffectiveModulePermissions`, `resolvePermissionContext`, `permissaoQueLibera`) | `pdv.acesso.ts:6` e `:128-133` | No aparelho pareado, confere a pessoa identificada com a regra da rota equivalente do ERP |
| **`userHasPermission`** e os tipos `MenuId`, `PermissionAction`, `SessionUser` | `senha.service.ts:10-11`, `:44` (`temPermissao`) e `:195`; `pdv.acesso.ts:7` | Quem vende, supervisiona e administra. `temPermissao` também é usado por `supervisao`, `identificacao` e `resumo` |
| **`User`** (nome, ativo, cargo) | `prisma.user` em `identificacao.service.ts:55,82,100`, `pdv.acesso.ts:129`, `senha.service.ts:42,191`, `supervisao.service.ts:16`, `caixa.service.ts:390`, `turno.service.ts:286`, `rastreabilidade.service.ts:70,166`, `resumo.texto.ts:44`, `resumo.service.ts:222,232` | Grade de nomes, quem está ativo, nomes no resumo e na rastreabilidade, cargo para a permissão. Várias leituras são em lote |
| **`UserMenuPermission`** e `RoleMenuPermission` | Pelas funções de permissão acima | O que cada um pode no PDV: chaves `pdv`, `pdv-turno`, `pdv-supervisao`, `pdv-cadastros`, `pdv-fiscal` |
| **`DishCategory`, por consulta** | `cadastros.service.ts:31` (lista ativas por `sortOrder` e nome), `:61`, `:102` | Escolher e validar a categoria do produto e do modificador |
| **`DishCategory`, pela relação `PdvProduto.categoria`** | `cadastros.service.ts:25` (`include: { categoria }`); `catalogo.service.ts:41-42` (ordena e lê `categoria.name`); `fiscal/cadastros.service.ts:219,234` | Nome da categoria no cadastro, no catálogo e no cadastro fiscal |
| Ligações com o cardápio no banco | `PdvProduto.categoriaId`, `dishId`, `productId`: FKs em `20261210090000_pdv_nucleo`, linhas 469, 472 e 475. `PdvModificadorOpcao.categoriaId` **não tem FK** | |
| **`Dish`**, **`Product`** | `cadastros.service.ts:63-64` | Validar ficha técnica e insumo (para o CMV do ERP) |
| **`Company`** | `fiscal/cadastros.service.ts:81,125` e `FiscalEmitente.companyId` (obrigatório, sem FK) | Escolher a empresa que emite |
| **`AuditLog`** (helper `auditLog`) | Escrita: `aparelho`, `auditoria`, `cadastros`, `caixa`, `pedido`, `resumo`, `senha`, `supervisao`, `turno` e `fiscal/cadastros`. Leitura: contagem em `resumo.texto.ts:71` (`PDV_AUTOAPROVACAO_RECUSADA`) | Trilha das ações de gestão; o resumo conta as autoaprovações recusadas |
| **`Notification`** e **`NotificationRecipient`** | `resumo.service.ts:31` (`prisma.notification.findUnique`, por `dedupeKey`) e `:32-35` (`notifyUsers`, de `avisos/notifications.service.ts`) | Canal AVISO do resumo |
| **WhatsApp** (`sendWhatsAppText`, de `notifications/whatsapp.service.ts`) | `resumo.service.ts:12,40` | Canal WHATSAPP do resumo |
| **SQL cru** | `senha.service.ts:110-117` (`UPDATE "PdvSenha" … WHERE "userId"`) | Não toca o ERP, mas usa o nome da coluna `userId` (§4.5) |

**Vão juntos no build próprio**, porque não são do ERP:
- `config/database`, `shared/dinheiro`, `shared/fuso-sp` e `shared/validate-body`;
- os módulos `pdv/` e `fiscal/`, que importam um do outro:
  - o `fiscal/` usa `pdv.erros`, `documento` e `pdv.schema`;
  - o `pdv/` usa `bandeiras`, `cadastros.service` e `fiscal.schema`.

Nenhum outro módulo do ERP lê tabelas do PDV (conferido: nenhum `prisma.pdv*`, `turnoCaixa*` ou `fiscal*` fora de `pdv/` e `fiscal/`).

### 3.2 O que as telas do PDV leem do ERP

| Onde | Uso |
|---|---|
| `frontend/src/App.tsx:196-199` | Itens de menu `pdv`, `pdv-turno`, `pdv-cadastros`, `pdv-fiscal`, liberados por `canAccessModule` com a permissão do ERP |
| `pages/pdv/Pdv.tsx:44-48`, `TurnoDoCaixa.tsx:38`, `CadastrosDoPdv.tsx:45-46`, `fiscal/FiscalDoPdv.tsx:32-33` | Botões mostrados pelo `hasPermission` da sessão do ERP (`SessionContext`, `lib/permissions`) |
| `PdvTerminal.tsx` e telas do aparelho | Não usam a sessão do ERP: falam com `/pdv-aparelho` |

### 3.3 Ids de pessoa guardados sem chave estrangeira

Nenhuma destas colunas tem FK para `User`. Hoje todas guardam o id do usuário do ERP. Depois da A1, todas guardam o id da `PdvPessoa`, que **para quem já existe é o mesmo valor**.

| Tabela | Colunas |
|---|---|
| `TurnoCaixa` | `abertoPorId`, `fechadoPorId`, `liberadoComDiaAbertoPorId` |
| `TurnoCaixaMovimento` | `usuarioId`, `operadorId` |
| `PdvCaixa` | `responsavelId`, `entreguePorId`, `conferidoPorId` |
| `PdvAparelho` | `pareadoPorId`, `revogadoPorId` |
| `PdvPareamento` | `criadoPorId` |
| `PdvIdentificacao` | `operadorId` |
| `PdvSessao` | `operadorId` |
| `PdvComanda` | `abertaPorId` |
| `PdvPedido` | `fechadoPorId` |
| `PdvDivisao` (conta dividida) | `criadaPorId` |
| `PdvItemPedido`, `PdvPagamento` | `lancadoPorId`, `operadorId` |
| `PdvAjusteAuditoria` | `usuarioId`, `operadorId`, `supervisorId` |
| `PdvEvento` | `operadorId`, `supervisorId`, e `depois->>'pessoa'` nos eventos `SENHA_*` (`senha.service.ts:144,225`) |
| `PdvSenha` | `userId` (chave primária) |
| `PdvConfiguracao` | `atualizadoPorId` |
| `FiscalEmitente`, `FiscalCertificado`, `FiscalProduto` | `atualizadoPorId`, `enviadoPorId`, `conferidoPorId` |
| `AuditLog` (linhas `PDV_` e `FISCAL_`) | `userId`; e `entityId` quando `entity = 'PdvSenha'` |
| Fase 2 (c) em diante | `autorId`, `registradaPorId` e `supervisorId` das tabelas de nota, evento fiscal, lacuna e ocorrência: seguem a mesma regra |

**Continuam sendo id do ERP** (vínculo externo, não pessoa do PDV):

| Coluna | Por quê |
|---|---|
| `PdvEvento.usuarioSessaoId` | Diz por qual conta do ERP a ação entrou. Só existe quando a ação veio pelo `/pdv` do ERP |
| `PdvDestinatarioResumo.destino` com `canal = 'AVISO'` | O AVISO é uma notificação do ERP e vai para uma conta do ERP. Quem só recebe o resumo (o dono, por exemplo) não precisa ser pessoa do PDV |

### 3.4 Correção sobre a "identificação por código e PIN"

Hoje o aparelho pareado identifica a pessoa assim (`identificacao.service.ts`, `identificar`):
1. a pessoa **escolhe o nome na grade**;
2. digita a **senha do PDV de 6 dígitos**.

Não existe código de operador. O "código de operador" do §4 da arquitetura é novo. Nesta fase ele entra como coluna opcional; a tela de identificação por código é a decisão D-A1-9.

## 4. Os modelos novos

Todos em `schema.prisma`, depois dos modelos do PDV. Nomes de domínio em português, como o resto do PDV.

### 4.1 `PdvPessoa`: quem usa o PDV

| Campo | Tipo | Regra |
|---|---|---|
| `id` | `String @id @default(cuid())` | Para quem veio do ERP, **igual ao id do usuário**. Pessoas novas recebem cuid novo. O código **nunca** supõe que `id = usuarioErpId` (R-A1-4) |
| `nome` | `String` | Nome na grade e nos relatórios |
| `ativo` | `Boolean @default(true)` | Desligada no PDV. Inativa não aparece na grade, não se identifica e não autoriza |
| `papelId` | `String?` → `PdvPapel` (FK, `ON DELETE RESTRICT`) | Sem papel e sem ajuste = sem permissão |
| `codigoOperador` | `String? @unique` | Opcional; só usado se D-A1-9 = (b). Mínimo de 6 dígitos e limite de tentativas por aparelho, como a senha (`senha.service.ts:156-161`) |
| `usuarioErpId` | `String? @unique` | Vínculo externo com `User.id`, **sem FK** |
| `origem` | `String` | `MIGRACAO_A1`, `PDV` (criada no PDV) ou `VINCULO_ERP` (criada ao vincular uma conta do ERP, §8.5). Só informativo |
| `desativadaEm`, `desativadaPorId`, `motivoDesativacao` | opcionais | Quem desligou no PDV |
| `criadoEm`, `atualizadoEm`, `criadoPorId?` | | |

- **Trigger anti-DELETE**, com a função `pdv_bloquear_alteracao` da Fase 1B. A pessoa nunca some, porque o histórico aponta para ela. Desligar é `ativo = false`.
- **Não tem** hash, tentativas nem bloqueio: isso continua em `PdvSenha` (§2, item 5).
- **Ativo efetivo** = `ativo` **e** não desligada no ERP (§8.3). O "desligado no ERP" não é gravado aqui.

### 4.2 Permissões próprias: `PdvPapel`, `PdvPapelPermissao`, `PdvPessoaPermissao`

O desenho copia a regra que o ERP usa hoje (`combinarPermissoes`, `normalizePermission` e `permissionFromRow`, em `security/menu-permissions.ts:172-222` e `:345-367`). Assim a troca não muda o que ninguém pode.

| Tabela | Campos | Regra |
|---|---|---|
| `PdvPapel` | `id`, `nome @unique`, `descricao?`, `ativo`, `tudo Boolean @default(false)`, datas | Anti-DELETE |
| `PdvPapelPermissao` | `papelId`, `chave`, `ver`, `criar`, `editar`, `excluir`, `aprovar`, `administrar` | `@@unique([papelId, chave])`; CHECK `chave IN ('pdv','pdv-turno','pdv-supervisao','pdv-cadastros','pdv-fiscal')` |
| `PdvPessoaPermissao` | `pessoaId`, `chave`, as mesmas seis ações | Ajuste individual, como o `UserMenuPermission`. `@@unique([pessoaId, chave])`; mesmo CHECK |

**A conta, chave por chave, igual à do ERP:**

1. Papel com `tudo = true` (o equivalente ao ADMIN): tem tudo, **e o ajuste individual é ignorado**, como no ERP (`:346-348`).
2. Senão, se existe `PdvPessoaPermissao` para a chave, vale o ajuste, **mesmo com tudo falso**. Ajuste zerado **bloqueia**, como no ERP (`:365`, `overrides[menu] ?? role`). A tela mostra a diferença entre "sem ajuste" e "ajuste zerado".
3. Senão, vale o `PdvPapelPermissao` do papel.
4. Senão, nada.
5. Normalização: `administrar` dá tudo; qualquer ação dá `ver`; sem `ver` não há ação.

As chaves e as ações são as mesmas de hoje, para a tela e as regras de rota não mudarem. O PDV ganha tipos próprios, `ChavePdv` e `AcaoPdv`, no lugar de `MenuId` e `PermissionAction` do ERP.

### 4.3 `PdvCategoria`

| Campo | Regra |
|---|---|
| `id` | Para as que vieram do ERP, **igual ao id da `DishCategory`** |
| `nome` | Da `DishCategory.name`. Subcategoria vira `"Pai › Filho"`, porque o PDV não tem hierarquia (D-A1-6) |
| `ordem Int`, `ativa Boolean` | Copiados de `sortOrder` e `isActive` |
| `categoriaErpId String? @unique` | Vínculo externo, sem FK |
| datas | |

- `nome` **não é único**. No ERP, "Sobremesas" pode existir no salão e no delivery. A conferência lista os nomes repetidos (§6.5) para você decidir se renomeia.
- Anti-DELETE; desativar é `ativa = false`.
- **Até a contração (§7), a `PdvCategoria` é espelho das categorias do ERP** (§8.6). O PDV só cria categorias próprias depois dela.

### 4.4 `PdvAuditoria`

É a trilha das ações de gestão que hoje vão para o `AuditLog`:
- cadastros e configuração;
- senha e aparelho;
- turno e fiscal;
- autoaprovação recusada.

O `PdvEvento` continua sendo a trilha da operação.

| Campo | Origem |
|---|---|
| `id` | `TEXT`. Na cópia do histórico, o mesmo id do `AuditLog` |
| `em` | `createdAt` |
| `pessoaId?` | Quem fez (id de `PdvPessoa`) |
| `usuarioErpId?` | Conta do ERP da requisição, quando houver |
| `acao`, `entidade`, `entidadeId?` | Os mesmos textos de hoje (`PDV_SENHA_DEFINIDA`, `FISCAL_CERTIFICADO_ENVIADO`…) |
| `antes Json?`, `depois Json?`, `ip?`, `navegador?` | |
| `origem` | `PDV` (gravada pelo PDV) ou `AUDITLOG` (copiada) |
| `copiadaParaErpEm?` | Quando a cópia no `AuditLog` foi feita (D-A1-7). Vazio = a cópia ainda não aconteceu |

- Só inclusão: triggers recusam DELETE e TRUNCATE, como no `PdvEvento`.
- UPDATE só de `copiadaParaErpEm`, de vazio para preenchido. A trigger confere que nenhum outro campo mudou.
- Índices: `(acao, em)`, `(entidade, entidadeId)` e `(pessoaId, em)`.

### 4.5 `PdvCodigoSenha`: código de cadastro de senha

O código de uso único do §8.4. O desenho é o mesmo de `PdvPareamento`.

| Campo | Regra |
|---|---|
| `id`, `pessoaId` (FK para `PdvPessoa`) | |
| `codigoHash @unique` | Só o hash |
| `criadoPorId`, `criadoEm`, `expiraEm` | Vale 10 minutos |
| `usadoEm?`, `usadoNoAparelhoId?`, `canceladoEm?` | |

- Gerar um código novo cancela o anterior da mesma pessoa.
- Anti-DELETE.

### 4.6 Vínculos externos nos modelos que já existem

Nenhuma coluna nova nem renomeada no banco nesta fase. O nome muda **só no Prisma**, com `@map`, para o código já falar a língua nova:

| Modelo | Campo no código | Coluna no banco | PR |
|---|---|---|---|
| `PdvSenha` | `pessoaId` | `userId` | (c) |
| `PdvProduto` | `pratoErpId` | `dishId` | (c) |
| `PdvProduto` | `produtoErpId` | `productId` | (c) |
| `FiscalEmitente` | `empresaErpId` | `companyId` | **(g)**: é `fiscal/`, depois da 2 (c) |

**O PR (c) atualiza todos os usos desses campos:**
- `senha.service.ts`, `identificacao.service.ts` e `supervisao.service.ts`, para `pessoaId`;
- `cadastros.service.ts` e `pdv.schema.ts`, para `pratoErpId` e `produtoErpId`.

**O que não muda:**
- O SQL cru de `senha.service.ts:110-117` continua usando a coluna `"userId"`.
- **O JSON da API mantém os nomes de hoje** (`dishId`, `productId`). As telas não mudam por causa disso.

Até a contração, `PdvProduto` ainda tem no banco as FKs para `DishCategory`, `Dish` e `Product`, e as relações continuam declaradas no Prisma. **Nenhum código do PDV as usa**, nem por `include`/`select`; o teste de fronteira garante (§11).

## 5. A ponte com o ERP

Uma pasta nova, `backend/src/modules/pdv/erp/`, com três arquivos:

| Arquivo | Faz |
|---|---|
| `ponte.ts` | A interface `PonteErp`, mais `usarPonte()` e `ponte()` |
| `ponte-erp.ts` | A implementação dentro do ERP. **Único arquivo do PDV e do fiscal** que importa de `security/`, `avisos/` ou `notifications/`, ou que lê tabelas do ERP |
| `ponte-vazia.ts` | Sem ERP: tudo responde "não há ERP". Usada nos testes de "PDV sem ERP" e, na A3, no servidor da loja |

**O que a ponte oferece:**

| Função | Com ERP | Sem ERP |
|---|---|---|
| `contaDaSessao(request)` | `getSessionUser`. Recusa com 403 `MUST_CHANGE_PASSWORD` a conta com troca de senha obrigatória, como a guarda do ERP | `null`: o `/pdv` do ERP não existe |
| `usuarioAtivo(usuarioErpId)` | `User.isActive`. Usuário inexistente = `false` | `null`: não decide nada |
| `usuarios(ids[])` | Nome e ativo em lote (`User`) | lista vazia |
| `usuariosAtivos()` | Para "vincular conta do ERP" (§8.5) e para a lista de destinatários AVISO | lista vazia |
| `temPermissaoNoErp(usuarioErpId, chave, ação)`, `permissoesDoErp(usuarioErpId)`, `regraDaRotaNoErp(caminho, método)` | `userHasPermission`, `getEffectiveModulePermissions`, `resolvePermissionContext` + `permissaoQueLibera` | — |
| `categoriasDoErp()` | `DishCategory` ativas e as já usadas, com o pai | lista vazia |
| `pratoExiste(id)`, `produtoExiste(id)` | `Dish`, `Product` | `true` (o vínculo é só texto) |
| `empresas()`, `empresaAtiva(id)` | `Company` | lista vazia / `true` |
| `auditarNoErp(registro)` | Grava no `AuditLog` | nada |
| `avisoJaEnviado(chave)`, `avisar(usuarioErpId, …)` | `Notification.dedupeKey` e `notifyUsers` | `PULADO`, "sem ERP" |
| `enviarWhatsApp(destino, texto)` | `sendWhatsAppText` | `PULADO` (na A4, quem envia é a nuvem) |

**Como as funções de permissão do ERP são usadas:**
- **No PR (b)** elas mantêm o comportamento de hoje.
- **Do PR (d) em diante** só servem ao script de conferência (§6.4) e ao teste de equivalência (§11). O PDV passa a decidir com as tabelas dele.

**A escolha da ponte** é feita uma vez na subida do servidor. Na A1, o `app.ts` do ERP continua como está, e o PDV usa `ponte-erp` por padrão. A A3 cria o ponto de entrada da loja, que chama `usarPonte(ponteVazia)`.

## 6. Migrations aditivas

### 6.0 Ordem e números

Os números das migrations ficam para depois: elas precisam vir **depois** das migrations da Fase 2 (c). Por isso:
- **o PR (c) só é aberto quando as migrations da 2 (c) estiverem na pilha** (§9);
- o preenchimento cobre também as colunas de pessoa que a 2 (c) criar. O teste de cobertura do §11 quebra se faltar alguma.

São duas migrations, pelo mesmo motivo da Fase 2: o PostgreSQL não usa um valor novo de enum na mesma transação em que ele foi criado.

| Migration | Conteúdo |
|---|---|
| `…_pdv_a1_enums` | `ALTER TYPE "PdvEventoTipo" ADD VALUE` para: `PESSOA_CRIADA`, `PESSOA_ALTERADA`, `PESSOA_DESLIGADA`, `PESSOA_RELIGADA`, `PAPEL_ALTERADO`, `CODIGO_SENHA_GERADO`, `CODIGO_SENHA_USADO`, `CODIGO_SENHA_FALHOU` |
| `…_pdv_a1_separacao` | Tabelas novas e preenchimento (§6.1 e §6.2) |

### 6.1 O que `…_pdv_a1_separacao` faz

1. `CREATE TABLE` de `PdvPessoa`, `PdvPapel`, `PdvPapelPermissao`, `PdvPessoaPermissao`, `PdvCategoria`, `PdvAuditoria` e `PdvCodigoSenha`.
   - Com índices e CHECKs.
   - Com as FKs **entre as tabelas novas**: `PdvPessoa.papelId`, `PdvPapelPermissao.papelId`, `PdvPessoaPermissao.pessoaId`, `PdvCodigoSenha.pessoaId`.
2. Triggers anti-DELETE e anti-TRUNCATE nas tabelas novas, mais a regra de UPDATE da `PdvAuditoria` (§4.4).
   - Reaproveitam `pdv_bloquear_alteracao()`, que já aceita a limpeza do banco `_teste`.
3. Preenchimento de pessoas, categorias e auditoria (§6.2).

**Não faz:**
- `ALTER` de coluna em tabela existente, `DROP` ou `UPDATE` em linha existente;
- FK nova em tabela existente.

Tudo isso fica na contração (§7).

### 6.2 Preenchimento, em SQL, dentro da migration

Sem tabela temporária: o mesmo `WITH` se repete onde for preciso. Ele também fica num arquivo de script idempotente, `backend/scripts/pdv-a1-preencher.sql`. O script **roda de novo antes dos PRs (d), (e) e (g)**, para cobrir pessoas e auditoria gravadas no meio do caminho (R-A1-11).

**Pessoas: uma por id usado, com o mesmo id.** Os ids usados são a união das colunas do §3.3:

```sql
WITH usados AS (
  SELECT DISTINCT id FROM (
    SELECT "abertoPorId" AS id FROM "TurnoCaixa"
    UNION ALL SELECT "fechadoPorId" FROM "TurnoCaixa"
    UNION ALL SELECT "liberadoComDiaAbertoPorId" FROM "TurnoCaixa"
    UNION ALL SELECT "usuarioId" FROM "TurnoCaixaMovimento"
    UNION ALL SELECT "operadorId" FROM "TurnoCaixaMovimento"
    UNION ALL SELECT "responsavelId" FROM "PdvCaixa"
    UNION ALL SELECT "entreguePorId" FROM "PdvCaixa"
    UNION ALL SELECT "conferidoPorId" FROM "PdvCaixa"
    UNION ALL SELECT "pareadoPorId" FROM "PdvAparelho"
    UNION ALL SELECT "revogadoPorId" FROM "PdvAparelho"
    UNION ALL SELECT "criadoPorId" FROM "PdvPareamento"
    UNION ALL SELECT "operadorId" FROM "PdvIdentificacao"
    UNION ALL SELECT "operadorId" FROM "PdvSessao"
    UNION ALL SELECT "abertaPorId" FROM "PdvComanda"
    UNION ALL SELECT "fechadoPorId" FROM "PdvPedido"
    UNION ALL SELECT "lancadoPorId" FROM "PdvItemPedido"
    UNION ALL SELECT "operadorId" FROM "PdvItemPedido"
    UNION ALL SELECT "lancadoPorId" FROM "PdvPagamento"
    UNION ALL SELECT "operadorId" FROM "PdvPagamento"
    UNION ALL SELECT "usuarioId" FROM "PdvAjusteAuditoria"
    UNION ALL SELECT "operadorId" FROM "PdvAjusteAuditoria"
    UNION ALL SELECT "supervisorId" FROM "PdvAjusteAuditoria"
    UNION ALL SELECT "operadorId" FROM "PdvEvento"
    UNION ALL SELECT "supervisorId" FROM "PdvEvento"
    UNION ALL SELECT "depois"->>'pessoa' FROM "PdvEvento" WHERE "tipo"::text LIKE 'SENHA\_%'
    UNION ALL SELECT "userId" FROM "PdvSenha"
    UNION ALL SELECT "atualizadoPorId" FROM "PdvConfiguracao"
    UNION ALL SELECT "atualizadoPorId" FROM "FiscalEmitente"
    UNION ALL SELECT "enviadoPorId" FROM "FiscalCertificado"
    UNION ALL SELECT "conferidoPorId" FROM "FiscalProduto"
    UNION ALL SELECT "userId" FROM "AuditLog" WHERE "action" LIKE 'PDV\_%' OR "action" LIKE 'FISCAL\_%'
    UNION ALL SELECT "entityId" FROM "AuditLog" WHERE "action" LIKE 'PDV\_SENHA\_%' AND "entity" = 'PdvSenha'
    -- + as colunas de pessoa da Fase 2 (c), conferidas pelo teste de cobertura
  ) t
  WHERE id IS NOT NULL AND id <> ''
)
INSERT INTO "PdvPessoa" ("id", "nome", "ativo", "usuarioErpId", "origem", "criadoEm", "atualizadoEm")
SELECT u."id", u."name", true, u."id", 'MIGRACAO_A1', now(), now()
FROM "User" u JOIN usados a ON a.id = u."id"
ON CONFLICT ("id") DO NOTHING;
```

**Id usado sem usuário no ERP (D-A1-2):** um segundo `INSERT`, com o mesmo `WITH`, cria uma pessoa inativa, sem vínculo, para o histórico ter nome:

```sql
-- WITH usados AS (… o mesmo de cima …)
INSERT INTO "PdvPessoa" ("id", "nome", "ativo", "usuarioErpId", "origem", "criadoEm", "atualizadoEm")
SELECT a.id, 'Pessoa sem cadastro no ERP', false, NULL, 'MIGRACAO_A1', now(), now()
FROM usados a LEFT JOIN "User" u ON u."id" = a.id
WHERE u."id" IS NULL
ON CONFLICT ("id") DO NOTHING;
```

Quem tem permissão do PDV mas nunca usou (um gerente novo, por exemplo) é criado pelo script do §6.4. A permissão efetiva depende de regras que hoje só existem no código (D-A1-1).

**Categorias: as usadas e as ativas, com o mesmo id** (D-A1-6). A subcategoria leva o nome do pai:

```sql
INSERT INTO "PdvCategoria" ("id", "nome", "ordem", "ativa", "categoriaErpId", "criadoEm", "atualizadoEm")
SELECT c."id",
       CASE WHEN p."id" IS NULL THEN c."name" ELSE p."name" || ' › ' || c."name" END,
       c."sortOrder", c."isActive", c."id", now(), now()
FROM "DishCategory" c
LEFT JOIN "DishCategory" p ON p."id" = c."parentId"
WHERE c."isActive"
   OR c."id" IN (SELECT "categoriaId" FROM "PdvProduto"
                 UNION SELECT "categoriaId" FROM "PdvModificadorOpcao" WHERE "categoriaId" IS NOT NULL)
ON CONFLICT ("id") DO NOTHING;
```

**Auditoria: cópia do histórico do PDV que está no `AuditLog`** (D-A1-8). O `AuditLog` não é alterado.

```sql
INSERT INTO "PdvAuditoria" ("id", "em", "pessoaId", "usuarioErpId", "acao", "entidade", "entidadeId",
                            "antes", "depois", "ip", "navegador", "origem", "copiadaParaErpEm")
SELECT l."id", l."createdAt", NULLIF(l."userId", ''), NULLIF(l."userId", ''), l."action", l."entity", l."entityId",
       l."previousValue", l."newValue", l."ipAddress", l."userAgent", 'AUDITLOG', l."createdAt"
FROM "AuditLog" l
WHERE l."action" LIKE 'PDV\_%' OR l."action" LIKE 'FISCAL\_%'
ON CONFLICT ("id") DO NOTHING;
```

Até o PR (d), o `AuditLog.userId` das linhas do PDV é sempre o id do usuário que agiu. Por isso ele serve para `pessoaId` (com o mesmo id) e para `usuarioErpId`. A partir do (d), a ponte (`auditarNoErp`) continua gravando em `userId` a conta do ERP ligada à pessoa (null para pessoa só do PDV) e põe o id da pessoa em `newValue.pessoaDoPdv` quando ele difere. Então o preenchimento do (e) usa `pessoaId = newValue.pessoaDoPdv ?? userId` e `usuarioErpId = userId`; como o corpo do script tem de continuar igual ao da migration, isso entra num passo 0, antes dele. Exceção conhecida, a corrigir no PR (g): o fiscal (`fiscal/cadastros.service.ts` e `fiscal/emissao/emissao.service.ts`) chama `auditLog` direto e grava o id da pessoa em `userId`; para pessoa vinculada no (d), o (e) precisa resolver essas linhas por `JOIN "PdvPessoa"`.

Todos os `INSERT` usam `ON CONFLICT DO NOTHING`. A migration roda uma vez, mas o script com o mesmo SQL pode rodar quantas vezes for preciso sem duplicar.

### 6.3 Pessoa criada depois do preenchimento

Há dois caminhos, ambos no PR (d) (§8.5):
- **pessoa só do PDV**: cuid novo, sem vínculo;
- **vincular uma conta do ERP**: o gestor escolhe a conta na lista da ponte; a pessoa ganha cuid novo e `usuarioErpId`.

### 6.4 Script de papéis e permissões (`backend/scripts/pdv-a1-papeis.ts`)

A permissão efetiva do ERP passa por regras em código:
- `ADMIN` tem tudo;
- vale o ajuste individual, senão o padrão do perfil;
- vale o nível de acesso antigo (`accessLevel`) quando as ações estão vazias.

Daria para escrever isso em SQL (são umas 30 linhas), mas seriam duas cópias da mesma regra. O script **usa as próprias funções do ERP, pela ponte**:

1. **Papéis:** cria um `PdvPapel` por perfil do ERP. As permissões vêm de `getRoleModulePermissions`, que já resolve o nível antigo, e não das colunas `can*` cruas.

   | Perfil do ERP | Papel no PDV |
   |---|---|
   | `ADMIN` | "Administrador", com `tudo = true` |
   | `GESTAO_COMPLETA` | "Gestão completa" |
   | `ESTOQUISTA` | "Estoquista" |
   | `VISUALIZACAO` | "Visualização" |
2. **Pessoas que faltam:** cria a `PdvPessoa` (mesmo id) de todo usuário **ativo** com alguma permissão do PDV que ainda não é pessoa.
3. **Papel e ajustes:** dá a cada pessoa com vínculo o papel do perfil dela. Cria `PdvPessoaPermissao` só nas chaves em que o efetivo dela difere do papel, inclusive o ajuste zerado.
4. **Conferência:** compara, pessoa por pessoa e chave por chave, **o efetivo do ERP com o efetivo do PDV**. Tem que dar **zero diferenças**.

**Como o script se comporta:**
- Por padrão só mostra o que faria; grava só com `--aplicar`.
- É idempotente: pode rodar de novo (antes do (d) e sempre que alguém mudar permissões no ERP antes do (d)).
- Imprime contagens e ids, nunca senha ou hash.
- Roda **só no banco local, com a sua autorização**. Em produção, entra no checklist do dia (R-A1-7).

### 6.5 Conferência de antes e depois

Arquivo `backend/scripts/pdv-a1-conferencia.sql`, rodado **antes** da migration e **depois** dela. Comparam-se os dois resultados.

- O arquivo inteiro roda dentro de `BEGIN TRANSACTION READ ONLY; … ROLLBACK;`.
- Usa a mesma CTE `usados` do §6.2.
- Nada é gravado.

**Antes:**

```sql
-- C1. Quantos ids de pessoa o PDV usa, e quantos não têm usuário no ERP (órfãos).
SELECT count(*) AS usados, count(*) FILTER (WHERE u."id" IS NULL) AS sem_usuario_no_erp
FROM usados a LEFT JOIN "User" u ON u."id" = a.id;

-- C2. Categorias usadas por modificador que não existem mais no ERP (o modificador não tem FK).
SELECT m."categoriaId" FROM "PdvModificadorOpcao" m
LEFT JOIN "DishCategory" c ON c."id" = m."categoriaId"
WHERE m."categoriaId" IS NOT NULL AND c."id" IS NULL;

-- C3. Linhas do PDV no AuditLog.
SELECT count(*) FROM "AuditLog" WHERE "action" LIKE 'PDV\_%' OR "action" LIKE 'FISCAL\_%';

-- C4. Impressão digital de cada tabela que já existe, uma consulta por tabela, ordenada pela chave primária.
SELECT 'PdvEvento' AS tabela, count(*) AS linhas,
       coalesce(md5(string_agg(t::text, '|' ORDER BY t."id")), 'vazia') AS digital
FROM "PdvEvento" t;
-- PdvSenha: ordena por "userId" e deixa de fora "tentativasFalhas", "bloqueadoAte" e "atualizadoEm",
-- que mudam com o uso normal; idem "ultimoUsoEm", "ultimoIp" e "ultimoNavegador" em PdvAparelho.
```

**Depois:**

```sql
-- D1. Todo id usado virou pessoa (tem que dar zero linhas).
SELECT a.id FROM usados a LEFT JOIN "PdvPessoa" p ON p."id" = a.id WHERE p."id" IS NULL;

-- D2. Pessoa migrada ativa, com nome e vínculo iguais aos do ERP (zero linhas).
SELECT p."id" FROM "PdvPessoa" p JOIN "User" u ON u."id" = p."id"
WHERE p."origem" = 'MIGRACAO_A1'
  AND (p."nome" <> u."name" OR NOT p."ativo" OR p."usuarioErpId" IS DISTINCT FROM u."id");

-- D3. Órfãos viraram pessoa inativa (bate com C1).
SELECT count(*) FROM "PdvPessoa" WHERE "origem" = 'MIGRACAO_A1' AND "usuarioErpId" IS NULL;

-- D4. Toda categoria usada existe no PDV (zero linhas, salvo os órfãos de C2).
SELECT x.id FROM (SELECT "categoriaId" AS id FROM "PdvProduto"
                  UNION SELECT "categoriaId" FROM "PdvModificadorOpcao" WHERE "categoriaId" IS NOT NULL) x
LEFT JOIN "PdvCategoria" c ON c."id" = x.id WHERE c."id" IS NULL;

-- D5. Nomes de categoria repetidos (para você decidir se renomeia).
SELECT "nome", count(*) FROM "PdvCategoria" GROUP BY "nome" HAVING count(*) > 1;

-- D6. Auditoria copiada (bate com C3).
SELECT count(*) FROM "PdvAuditoria" WHERE "origem" = 'AUDITLOG';

-- D7. Mesma impressão digital de C4 em todas as tabelas que já existiam:
--     compara com IS NOT DISTINCT FROM, tabela por tabela. O histórico não mudou.
```

Depois do script do §6.4, a saída dele tem que mostrar **zero diferenças** de permissão.

## 7. Migration de contração `…_pdv_a1_contracao` (autorização separada)

Ela só vem quando duas condições estiverem cumpridas:
- o código não usa mais as ligações antigas (PRs (d) e (e));
- a Fase 2 (c) está na pilha.

Não apaga dado; troca restrições.

**Antes de aplicar:** rodar o script de preenchimento (§6.2) e a conferência D4. Todo `categoriaId` em uso precisa existir em `PdvCategoria`, senão o `VALIDATE` do K2 falha.

| # | O quê | Por quê |
|---|---|---|
| K1 | `PdvProduto`: tira as FKs para `DishCategory`, `Dish` e `Product` | Sem isso, o banco da loja precisaria das tabelas do ERP |
| K2 | `PdvProduto.categoriaId` e `PdvModificadorOpcao.categoriaId`: FK para `PdvCategoria`. Cria com `NOT VALID` e depois faz `VALIDATE`; `ON DELETE RESTRICT ON UPDATE RESTRICT` | Integridade dentro do PDV. No Prisma, a relação `PdvProduto.categoria` passa a apontar para `PdvCategoria`, e o código lê `.nome` em vez de `.name` |
| K3 | `FiscalEmitente.companyId`: `DROP NOT NULL` | Emitente sem empresa do ERP (arquitetura §4) |
| K4 | `PdvSenha.userId` e `PdvIdentificacao.operadorId`: FK para `PdvPessoa`. Também com `NOT VALID` e depois `VALIDATE` (D-A1-3) | As duas tabelas vivas que decidem quem entra. A FK fica do lado de `PdvSenha`, então **"zerar senha"** (`senha.service.ts:215`, DELETE em `PdvSenha`) continua funcionando |
| K5 | `schema.prisma`: tira as relações de volta `pdvProdutos` e `pdvProdutosNativos` de `DishCategory`, `Dish` e `Product` | Só o schema; nenhuma coluna do ERP muda (F2, §13) |

As colunas `dishId`, `productId` e `companyId` **não são renomeadas** (D-A1-11). O nome novo existe só no Prisma.

## 8. O login próprio do PDV

### 8.1 Como cada um entra depois da A1

| Por onde | Quem é a pessoa | Quem decide a permissão | Muda para quem usa? |
|---|---|---|---|
| **Aparelho pareado** (`/pdv-terminal`, rotas `/pdv-aparelho`) | Escolhe o nome na grade e digita a senha do PDV | O papel e os ajustes da `PdvPessoa` | Não |
| **`/pdv` pelo login do ERP** (o gestor no celular) | A `PdvPessoa` com `usuarioErpId` igual à conta logada. Conta sem pessoa: 403 "Sua conta do ERP não está ligada a uma pessoa do PDV" | O papel e os ajustes da `PdvPessoa` (D-A1-4) | Não, se o script deu zero diferenças |
| **Gestão no aparelho, sem ERP** (novo, PR (f)) | Nome e senha **a cada ação**, como hoje em abrir turno e conferir caixa | `pdv-cadastros` administrar | Novo |
| **Painel na nuvem** com e-mail e senha | — | — | Fica para a A4 (D-A1-10) |

### 8.2 O que não pode quebrar

- **O token do aparelho** continua igual: hash no banco, sem expiração, revogável, só nas rotas do PDV. Nenhum aparelho precisa ser pareado de novo.
- **A identificação** continua igual:
  - grade de nomes e senha de 6 dígitos;
  - janela de 90 segundos no compartilhado;
  - "trocar";
  - bloqueio por pessoa depois de 5 erros.

  Só muda a origem do nome e do "ativo": `PdvPessoa` em vez de `User`.
- **A senha de cada pessoa continua valendo.** O hash fica em `PdvSenha`, na mesma linha. Ninguém recadastra senha.
- **A troca obrigatória de senha do ERP continua barrando o `/pdv`.** Hoje quem barra é a guarda do ERP; depois do F1, é a ponte (`contaDaSessao`).
- **Ninguém aprova a própria ação.** Hoje a regra está em três lugares:

  | Onde | Regra |
  |---|---|
  | `supervisao.service.ts`, `validarSupervisor` | Desconto, cancelamento etc.: compara quem autoriza com `autor.userId` e `autor.contaLogadaId` |
  | `turno.service.ts:88-93`, `validarLiberacao` | Liberar o dia anterior: a mesma comparação |
  | `caixa.service.ts:284-285` | Quem entregou ou responde pelo caixa não o confere |

  Depois da A1, `autor.userId` é a pessoa e `contaLogadaId` é a conta do ERP. A comparação passa a ser **entre pessoas**: o `Autor` ganha `pessoaDaContaLogadaId`, resolvida pelo vínculo.
  - Com ids iguais, isso já funciona hoje.
  - Com uma pessoa nova de id diferente, só funciona com a mudança. Há teste para os três lugares (§11).
- **`usuarioSessaoId` continua sendo id do ERP.** Hoje, em `evento.service.ts:42`, quando falta `contaLogadaId`, a coluna recebe `autor.userId`. Depois do PR (d) isso gravaria id de pessoa nessa coluna. A troca tira essa reserva.
- **As regras de rota** (qual chave e qual ação cada rota pede) hoje vêm de `resolvePermissionContext` do ERP (`menu-permissions.ts:510-514`, `:638-655`, e as regras gerais por método em `:741-748`).
  - O PDV ganha uma cópia em `pdv/permissoes.ts`.
  - Um teste compara as duas para **toda** rota registrada. O aparelho é testado com o prefixo `/pdv`, como em `pdv.acesso.ts:128`.

### 8.3 Pessoa com vínculo no ERP (D-A1-5)

Enquanto o PDV roda junto do ERP, quem é desligado no ERP precisa sair do PDV também.

- **Quando o PDV pergunta:** a cada identificação, a cada ação no aparelho e a cada ação no `/pdv`, se a pessoa tem `usuarioErpId`, o PDV pergunta à ponte `usuarioAtivo()`.
- **Ativo efetivo = `pessoa.ativo` E a resposta da ponte não é `false`.** Nada é gravado na pessoa. Por isso:
  - quem é religado no ERP volta ao PDV, como hoje;
  - quem é desligado no PDV continua fora, mesmo ativo no ERP.
- **Desligado no ERP:** a identificação acaba, com o mesmo motivo de hoje (`PESSOA_OU_SENHA_INATIVA`).
- **Sem ERP** (`null`): vale só o `ativo` da pessoa.
- **O nome** na grade e nos relatórios é o da pessoa. Ao vincular ou ao editar no PDV, a tela oferece "usar o nome do ERP".

### 8.4 Primeira senha sem o ERP (D-A1-12)

Hoje a primeira senha só é definida por quem está logado no ERP. Sem ERP, o caminho é este:

1. O gestor (`pdv-cadastros` administrar), no aparelho, gera um **código de cadastro de senha** para a pessoa.
   - 8 caracteres, uso único, vale 10 minutos.
   - Só o hash fica no banco (`PdvCodigoSenha`).
2. A pessoa toca no **próprio nome** na grade, digita o código e escolhe a própria senha.

**Risco que fica:** o gestor pode digitar o código ele mesmo e escolher a senha da pessoa (R-A1-12). Contenções:
- **O código só vale para a pessoa para quem foi gerado**, na entrada dela na grade.
- **Limite de tentativas** por aparelho, reaproveitando `pareamento.limite.ts`.
- **Eventos** `CODIGO_SENHA_GERADO` (quem gerou, para quem) e `CODIGO_SENHA_USADO` (em qual aparelho).
- **Aviso à pessoa** na primeira identificação: "sua senha foi definida por código em 07/12 às 21h — se não foi você, avise o gestor". Ela pode trocar a senha na hora.
- O gestor nunca recebe a senha pela API. O hash não sai do servidor onde foi gravado.

### 8.5 As telas

- **Cadastros do PDV › "Pessoas e papéis"** substitui a lista de pessoas de "Aparelhos e pessoas". Nela o gestor pode:
  - cadastrar pessoa só do PDV;
  - **vincular uma conta do ERP** (§6.3);
  - desligar e religar;
  - escolher papel e ajuste individual (mostrando "sem ajuste" e "ajuste zerado");
  - ver o estado da senha, sem hash;
  - gerar o código de cadastro de senha.
- **Botões das telas do PDV:** deixam de usar a permissão da sessão do ERP. Passam a usar `GET /pdv/eu`, que devolve a pessoa, o papel e as permissões efetivas no PDV. Mudam `Pdv.tsx`, `TurnoDoCaixa.tsx` e `CadastrosDoPdv.tsx`; `FiscalDoPdv.tsx` só muda no PR (g).
- **O menu do ERP** (`App.tsx:196-199`) **não muda.** Ele continua decidindo, pela permissão do ERP, se o item "PDV" aparece no menu de quem está logado no ERP. Abrir a tela é do ERP; o que a pessoa faz lá dentro é do PDV (§10).

### 8.6 Categorias até a contração

Até a contração, a `PdvCategoria` é espelho das categorias do ERP. O PDV chama `categoriasDoErp()` da ponte e acerta a `PdvCategoria` (cria as novas, atualiza nome, ordem e ativa):
- ao abrir os cadastros;
- antes de salvar um produto ou modificador.

Assim, uma categoria criada no ERP aparece no PDV sem passo manual. Depois da contração, o PDV cria as próprias categorias, e o espelho para.

## 9. PRs pequenos e empilhados

Cada PR tem:
- testes;
- revisão independente;
- validação no navegador local;
- atualização do `docs/pdv/ROLLBACK.md`;
- **nenhum deploy**. Depois de cada PR, parar.

| PR | Conteúdo | Migration | Depende de |
|---|---|---|---|
| **(a)** | Este plano | — | — |
| **(b) Ponte** | Cria a pasta `pdv/erp/`. Todo acesso ao ERP de `pdv/` passa pela ponte, **sem mudar comportamento**. Cria o teste de fronteira (§11). `fiscal/` fica fora da fronteira até o PR (g) | Nenhuma | (a) |
| **(c) Tabelas novas** | As duas migrations aditivas (§6), os modelos no Prisma, os `@map` do §4.6 (menos o fiscal), o script de preenchimento, o script de papéis e a conferência. Nenhum serviço lê as tabelas novas ainda | Aditivas, local | (b) **e as migrations da 2 (c) na pilha** |
| **(d) Pessoas e permissões** | Os serviços passam a ler `PdvPessoa`, papéis e ajustes. Entram as regras de rota próprias, o F1, `contaDaSessao` com a troca obrigatória de senha, a autoaprovação entre pessoas, `GET /pdv/eu`, o ativo efetivo pela ponte, a aba "Pessoas e papéis" e "vincular conta do ERP" | Nenhuma (antes, roda de novo o preenchimento e o script de papéis) | (c), com zero diferenças |
| **(e) Catálogo, auditoria e resumo** | `PdvCategoria` como espelho (§8.6); `pratoErpId`/`produtoErpId` pela ponte; `PdvAuditoria` com cópia no `AuditLog` (D-A1-7); o resumo conta a autoaprovação na `PdvAuditoria`; AVISO e WhatsApp pela ponte | Nenhuma (antes, roda de novo o preenchimento da auditoria) | (d) |
| **(f) Gestão sem ERP** | Gestão no aparelho por nome e senha; código de cadastro de senha (§8.4); identificação por código só se D-A1-9 = (b) | Nenhuma | (e) |
| **(g) Contração e fiscal** | A migration de contração (§7). `fiscal/cadastros` passa pela ponte (empresas, auditoria, nome da categoria). Entram `empresaErpId`, a tela fiscal com `GET /pdv/eu` e as categorias próprias do PDV. `fiscal/` entra no teste de fronteira | Contração, local, **autorização própria** | (f) e a 2 (c) na pilha |

**Por que a ponte vem primeiro:** é a maior mudança de arquivos e não precisa de banco. Ela pode andar enquanto a 2 (c) termina. Se algo der errado, reverte-se um PR sem migration.

**Arquivos que a 2 (c) também deve mexer:** `pdv.routes.ts` (rotas `/fiscal/*`), `pdv.erros.ts` (`Autor`) e `security/menu-permissions.ts` (F4 da Fase 2).
- O (b) e o (d) fazem rebase sobre a 2 (c) antes de abrir.
- O teste de equivalência de regras roda de novo depois de cada rebase.

## 10. O que muda para quem opera no Pateo

**Nada no dia a dia.** As mesmas pessoas aparecem na grade, com as mesmas senhas e as mesmas permissões.

**Para o gestor, a partir do PR (d):**

| O quê | Onde fica |
|---|---|
| **Ver o PDV no menu do ERP** | Continua na tela de permissões de usuário do ERP (linhas "PDV: …") |
| **O que cada um pode fazer dentro do PDV** (vender, supervisionar, conferir, cadastrar, fiscal) | Passa para **Cadastros do PDV › Pessoas e papéis**. Mudar as ações nas linhas "PDV: …" do ERP deixa de mudar o que a pessoa faz no PDV (D-A1-4) |
| **Desligar alguém** | Desligar no ERP continua tirando a pessoa do PDV; religar no ERP devolve (§8.3) |
| **Pessoa nova que vai usar o PDV pelo login do ERP** | Precisa ser vinculada em "Pessoas e papéis" |

## 11. Testes

| Camada | Como |
|---|---|
| **Fronteira** (estático, fora de `__tests__/`) | Nenhum arquivo de `pdv/` (e de `fiscal/`, a partir do (g)) pode, **exceto `pdv/erp/ponte-erp.ts`**: importar de `security/`, `avisos/` ou `notifications/`; usar `prisma.user`, `userMenuPermission`, `roleMenuPermission`, `dishCategory`, `dish`, `product`, `company`, `auditLog`, `notification` ou `notificationRecipient`; fazer `include`/`select` de `categoria`, `dish` ou `product` em `pdvProduto` (até a contração); ter SQL cru com `"User"`, `"DishCategory"`, `"Dish"`, `"Product"`, `"Company"`, `"AuditLog"` ou `"Notification"` |
| **Cobertura das colunas de pessoa** (estático) | Lê o `schema.prisma` e confere que toda coluna de `Pdv*`, `TurnoCaixa*` e `Fiscal*` com nome `*PorId`, `operadorId`, `usuarioId`, `supervisorId`, `responsavelId`, `autorId` ou `userId` está na união do §6.2. A exceção são as tabelas novas da A1, listadas no teste. Coluna nova esquecida (inclusive da 2 (c)) quebra o teste |
| **Equivalência das regras de rota** | Para toda rota registrada em `pdvRouter` e `pdvAparelhoRouter` (lida da pilha do Express) e cada método, a regra do PDV dá a mesma chave e ação que `resolvePermissionContext` do ERP, com o prefixo `/pdv`. Cobre também as regras gerais por método (`menu-permissions.ts:741-748`) |
| **Equivalência das permissões** | Casos: ADMIN com ajuste (o ajuste é ignorado); perfil sem ajuste; ajuste individual; **ajuste zerado sobre perfil que libera** (bloqueia); só o nível de acesso antigo; `administrar` sozinho; ação sem `ver`. O PDV dá o mesmo resultado que `combinarPermissoes` |
| **Migrations** (banco `pdv_teste`) | Semeia histórico com várias pessoas, um id órfão, subcategoria, categorias com nome repetido, modificador com categoria apagada, eventos `SENHA_*` e linhas `PDV_`/`FISCAL_` no `AuditLog`. Aplica as duas migrations; roda a conferência; confere as impressões digitais; o script de preenchimento roda de novo sem duplicar |
| **Script de papéis** | Conferência sem gravar; `--aplicar`; zero diferenças; rodar duas vezes não muda nada; usuário inativo com permissão não vira pessoa ativa |
| **Aparelho pareado** (integração) | Parear, identificar, janela, trocar, sair, 5 erros bloqueiam, gestor libera, revogar, zerar senha. Tudo igual ao de hoje, agora com `PdvPessoa` |
| **Login do ERP** | Conta com pessoa entra e age. Conta sem pessoa: 403 com mensagem clara. Conta com troca de senha obrigatória: 403 `MUST_CHANGE_PASSWORD`. **Pessoa vinculada com id diferente do usuário: tudo funciona** (prova de que o código não supõe ids iguais) |
| **Desligar e religar** | Desligado no ERP: a identificação cai na próxima ação. Religado no ERP: volta. Desligado só no PDV: fica fora. Com a ponte vazia, vale só o `ativo` |
| **Autoaprovação** | Com pessoa de id diferente da conta do ERP: desconto pelo `/pdv` autorizado pela própria pessoa é recusado; liberação do dia anterior por quem abre é recusada; conferência do próprio caixa é recusada; `usuarioSessaoId` continua com o id do ERP |
| **Resumo** | O resumo de um turno antigo mostra a mesma contagem de autoaprovações antes e depois. O AVISO chega à conta do ERP certa. Com a ponte vazia: PULADO com motivo |
| **PDV sem ERP** | Com `ponte-vazia`: abrir turno, identificar, lançar, pagar, fechar, conferir caixa, resumo (AVISO e WhatsApp PULADO) e cadastros funcionam |
| **Código de cadastro de senha** | Uso único; vencido; já usado; usado por outra pessoa na grade; limite de tentativas; eventos gravados; aviso na primeira identificação; resposta sem hash |
| **Segurança** | Nenhuma resposta de pessoa traz hash nem código. Nenhum log com senha ou código. `GET /pdv/eu` só devolve a própria pessoa |
| **Telas** | Botões pelo `GET /pdv/eu`: pessoa com a ação no ERP e sem ela no PDV não vê o botão, e o contrário também |
| **Testes que já existem** | `pdv.integracao.test.ts` semeia `User`, `UserMenuPermission` e `DishCategory`: o (d) traz um ajudante de semente com `PdvPessoa` e papel. `pdv-permissions.test.ts` (que importa `security/`) continua como teste do ERP. A limpeza do banco de teste inclui as tabelas novas |
| **Regressão** | Suíte inteira do backend (~2200 testes) e do frontend verde |

**Validação local no Chrome:**
- parear um aparelho de teste;
- duas pessoas fictícias lançando;
- desconto autorizado por outra pessoa;
- conferência de caixa e resumo;
- o gestor no `/pdv` pelo login do ERP;
- a aba "Pessoas e papéis".

Telas em 1366 de largura e 390×844, declarando os limites.

**Diff:** mostra que Agile, faturamento do dia, Caixa Operacional, estoque, DRE e Cartões ficaram intocados, e que fora do PDV só mudou o que foi autorizado no §13.

## 12. Riscos

| # | Risco | Mitigação |
|---|---|---|
| R-A1-1 | Conflito com a Fase 2 (c), que mexe em `fiscal/`, `pdv.routes.ts` e `pdv.erros.ts`, e usa `temPermissao`, `auditLog` e `Autor` | `fiscal/` só no PR (g). A assinatura de `temPermissao(pessoaId, chave, ação)` só troca os tipos (`ChavePdv`, `AcaoPdv`, com os mesmos valores). `Autor` só ganha campos. As migrations só são criadas depois das da 2 (c). Rebase e testes de equivalência antes de cada PR |
| R-A1-2 | Alguém perde ou ganha permissão na troca | Script com zero diferenças antes do (d); testes de equivalência de regras e de cálculo |
| R-A1-3 | Desligado no ERP continua no PDV | Ativo efetivo pela ponte a cada identificação e ação (§8.3) |
| R-A1-4 | O código passa a supor que `PdvPessoa.id = User.id`, porque é verdade para os migrados | Resolver sempre pelo `usuarioErpId`. Teste com pessoa vinculada de id diferente em cada caminho (login do ERP, autoaprovação, AVISO) |
| R-A1-5 | Uma coluna de pessoa fica fora do preenchimento | Teste de cobertura que lê o schema; conferência D1 |
| R-A1-6 | Categorias com o mesmo nome confundem a tela | Subcategoria com o nome do pai. Conferência D5. Até a contração, renomear no ERP (a categoria é espelho); depois, no PDV |
| R-A1-7 | Em produção, a migration roda sozinha no boot do Render, mas o script de papéis não: ninguém teria permissão no PDV | O script entra no checklist do dia da produção, rodado por quem fizer o deploy, com a sua autorização, logo depois do boot. Enquanto não houver papel nenhum, o PDV recusa as rotas com o aviso "permissões do PDV ainda não configuradas" (o PR (d) implementa). Sem a conferência com zero diferenças, o (d) não vai para produção |
| R-A1-8 | A cópia no `AuditLog` falha e a ação de gestão volta erro | A `PdvAuditoria` grava na mesma transação da ação. A cópia no `AuditLog` vem depois, **com o mesmo id da linha da `PdvAuditoria`** (D-A1-13, com teste), com o `usuarioErpId` da pessoa em `userId` (ou vazio) e o nome dela em `newValue`. Se falhar, vai para o log do servidor com a ação e o id, `copiadaParaErpEm` fica vazio e uma rotina tenta de novo, sem desfazer a ação |
| R-A1-9 | As telas do PDV mostram ou escondem botões pela permissão do ERP | `GET /pdv/eu`; teste de tela |
| R-A1-10 | A fase é grande | Seis PRs pequenos; a ponte primeiro, sem banco |
| R-A1-11 | Pessoas e auditoria gravadas entre a migration (c) e os PRs (d)/(e) ficam sem cópia | O script de preenchimento, idempotente, roda de novo antes do (d), do (e) e do (g), seguido da conferência |
| R-A1-12 | O gestor usa o código de cadastro de senha para definir a senha de outra pessoa e se passar por ela | Código só para a pessoa certa; eventos de quem gerou e onde foi usado; aviso à pessoa na primeira identificação; limite de tentativas (§8.4) |
| R-A1-13 | Conta do ERP com senha temporária usa o PDV depois do F1 | `contaDaSessao` recusa `MUST_CHANGE_PASSWORD`, como a guarda do ERP; teste próprio |

## 13. Mudanças fora do PDV (cada uma precisa de autorização)

| # | Onde | O quê | PR |
|---|---|---|---|
| F1 | `backend/src/app.ts` | Se D-A1-4 = (a): `app.use("/pdv", pdvRouter)` vai para **antes** do `requireMenuAccess`, como já é o `/pdv-aparelho`. O PDV confere a sessão do ERP pela ponte, inclusive a troca obrigatória de senha, e decide a permissão | (d) |
| F2 | `backend/prisma/schema.prisma`, modelos `DishCategory`, `Dish`, `Product` | Tirar as relações de volta `pdvProdutos` e `pdvProdutosNativos`. Só o schema; nenhuma coluna do ERP muda | (g) |
| F3 | `backend/scripts/` | Arquivos novos: `pdv-a1-preencher.sql`, `pdv-a1-papeis.ts` e `pdv-a1-conferencia.sql` | (c) |

Nada muda em `security/`, `avisos/`, `notifications/` nem no menu do ERP (`App.tsx`). A ponte só **chama** o que já existe.

## 14. Como reverter (seção nova do `docs/pdv/ROLLBACK.md`)

Cada PR acrescenta a sua parte ao `docs/pdv/ROLLBACK.md`, como nas fases anteriores, com o SQL completo. O roteiro da A1 é este.

**Regra geral:** as pessoas e as categorias migradas têm **o mesmo id** do ERP. Por isso, voltar o código para a versão que lê do ERP funciona sem tocar em nenhuma linha do histórico.

**Ordem:** do mais novo para o mais antigo. Primeiro a contração (passo 2), depois o código, depois as migrations aditivas (passo 3).

### 1. Só código (PRs (b), (d), (e), (f))

`git revert` dos commits do PR, do mais novo para o mais antigo. Nenhum banco muda.

### 2. Contração (PR (g))

1. `pg_dump`.
2. Conferir que todo `PdvProduto.categoriaId`, `dishId` e `productId` ainda existe no ERP, e que `FiscalEmitente.companyId` não está vazio. Categoria ou produto criado só no PDV depois da contração impede recolocar a FK do ERP: listar e decidir caso a caso, antes.
3. Rodar numa transação:

```sql
BEGIN;
ALTER TABLE "PdvProduto" DROP CONSTRAINT IF EXISTS "PdvProduto_categoriaId_pdv_fkey";
ALTER TABLE "PdvModificadorOpcao" DROP CONSTRAINT IF EXISTS "PdvModificadorOpcao_categoriaId_fkey";
ALTER TABLE "PdvSenha" DROP CONSTRAINT IF EXISTS "PdvSenha_userId_fkey";
ALTER TABLE "PdvIdentificacao" DROP CONSTRAINT IF EXISTS "PdvIdentificacao_operadorId_fkey";
ALTER TABLE "PdvProduto" ADD CONSTRAINT "PdvProduto_categoriaId_fkey" FOREIGN KEY ("categoriaId") REFERENCES "DishCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PdvProduto" ADD CONSTRAINT "PdvProduto_dishId_fkey" FOREIGN KEY ("dishId") REFERENCES "Dish"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PdvProduto" ADD CONSTRAINT "PdvProduto_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "FiscalEmitente" ALTER COLUMN "companyId" SET NOT NULL;
DELETE FROM "_prisma_migrations" WHERE "migration_name" LIKE '%\_pdv\_a1\_contracao';
COMMIT;
```

Os nomes exatos das constraints são os que a migration de contração criar; o `ROLLBACK.md` do PR (g) os repete.

4. `git revert` do código do (g).

### 3. Migrations aditivas (PR (c))

1. Reverter antes o código dos PRs (d) em diante, **e o do próprio (c)** (modelos e `@map`).
2. `pg_dump`. As pessoas, papéis, categorias e códigos criados **depois** da A1 se perdem no passo seguinte.
   - **Ids de pessoa:** uma pessoa com id próprio que já lançou deixa no histórico um id sem usuário no ERP. Listar antes, com a união do §6.2: ids usados que não estão em `User`.
   - **Auditoria:** copiar para o `AuditLog` as linhas da `PdvAuditoria` com `origem = 'PDV'` e `copiadaParaErpEm` vazio, para a trilha não se perder.
3. Rodar numa transação:

```sql
BEGIN;
DROP TABLE IF EXISTS "PdvCodigoSenha";
DROP TABLE IF EXISTS "PdvAuditoria";
DROP TABLE IF EXISTS "PdvPessoaPermissao";
DROP TABLE IF EXISTS "PdvPapelPermissao";
DROP TABLE IF EXISTS "PdvPessoa";
DROP TABLE IF EXISTS "PdvPapel";
DROP TABLE IF EXISTS "PdvCategoria";
DELETE FROM "_prisma_migrations" WHERE "migration_name" LIKE '%\_pdv\_a1\_separacao' OR "migration_name" LIKE '%\_pdv\_a1\_enums';
COMMIT;
```

**Observações:**
- `DROP TABLE` leva junto as triggers da própria tabela. A função `pdv_bloquear_alteracao()` é compartilhada com as Fases 1B e 2 e **não é apagada**.
- Os valores novos de `PdvEventoTipo` **ficam**, porque o PostgreSQL não remove valor de enum. Eles não atrapalham o código antigo. Para tirar, só restaurando o `pg_dump`.
- O `AuditLog` e todas as tabelas que já existiam não foram alterados pela A1, então não há o que desfazer neles.

### 4. Script de papéis

Não precisa reverter à parte: as linhas dele somem no passo 3.

## 15. Revisão independente deste plano

Feita por um revisor de arquitetura em 07/12/2026. Ele leu o plano, a arquitetura, o schema e o código do PDV, do fiscal, das permissões e das telas. Os achados foram incorporados acima:

| Achado | Onde ficou |
|---|---|
| O ERP também é lido pela relação `PdvProduto.categoria`, que o teste de fronteira não pegaria | §3.1, §4.6, K2, §11 (fronteira barra `include`/`select` e SQL cru) |
| Tirar o `/pdv` da guarda do ERP perderia a troca obrigatória de senha | §5 (`contaDaSessao`), §8.2, R-A1-13, §11 |
| O menu e os botões das telas usam a permissão do ERP | §3.2, §8.5 (`GET /pdv/eu`; o menu do ERP fica como está), §10 |
| O código de cadastro de senha precisava de tabela, e os eventos novos, de valores de enum | §4.5, §6.0 (migration `…_pdv_a1_enums`) |
| Renomear `companyId` no PR (c) mexeria no `fiscal/` antes da 2 (c); os usos dos campos renomeados não estavam listados | §4.6 (fiscal no (g); usos e JSON da API) |
| A ordem das migrations conflitava com a 2 (c) | §6.0 e §9 (o (c) depende das migrations da 2 (c)) |
| A ponte não cobria permissões, auditoria e leituras em lote | §5 |
| A cópia da auditoria criaria `pessoaId` sem pessoa | §6.2 (`AuditLog.userId` e `entityId` de senha na união; `usuarioErpId`) |
| Faltava como criar pessoa depois do preenchimento | §6.3 e §8.5 ("vincular conta do ERP") |
| O código de cadastro de senha permite ao gestor se passar pela pessoa | §8.4 e R-A1-12 |
| Gravar "inativa" na leitura quebraria o religar no ERP | §4.1 e §8.3 (ativo efetivo, sem gravar) |
| Ajuste zerado e `tudo` precisavam seguir o ERP | §4.2 e §6.4; caso no §11 |
| A autoaprovação existe em três lugares; `usuarioSessaoId` receberia id de pessoa | §8.2 e §11 |
| Faltava o espelho de categorias e a conferência antes do K2; subcategorias | §4.3, §7, §8.6 |
| Ações entre o (c) e o (d)/(e) ficariam sem cópia | §6.2 (script idempotente) e R-A1-11 |
| A conferência não rodava como estava escrita (tabela temporária, chave de `PdvSenha`, tabela vazia, colunas que mudam com o uso) | §6.5 |
| Tabela temporária dentro da migration | §6.2 (CTE) |
| O destinatário AVISO não deve virar pessoa | §3.3 |
| Arquivos em comum com a 2 (c) | §9 e R-A1-1 |
| Testes existentes que semeiam `User` e `DishCategory` | §11 |
| O roteiro de reversão não era executável | §14 (ordem, SQL, função compartilhada, valores de enum, auditoria) |
| O PDV em produção sem ninguém autorizado | R-A1-7 |
| A cópia no `AuditLog` precisa do id do ERP | R-A1-8 e D-A1-7 |
| Código de operador curto é fácil de adivinhar | §4.1 e D-A1-9 |
| Ids de pessoa dentro de JSON | §3.3 e §6.2 |
| Ajustes menores (referência D-A9, ordem do catálogo, tipos importados, `id` em `TEXT`, `NOT VALID` no K4, "zerar senha" com FK, numeração) | Corrigidos no texto |

**Desvio consciente em relação à arquitetura:** o §4 dela diz que o ERP lê a auditoria do PDV "pela API". Na A1, enquanto PDV e ERP dividem o servidor, a cópia no `AuditLog` (D-A1-7) mantém a tela de auditoria do ERP funcionando. A API de leitura vem na A4.

## 16. Decisões para o Eli (recomendação em negrito)

**08/12/2026 — Eli: "Aprovo todas pelas recomendações, pode começar o PR (b)".** D-A1-1 a D-A1-12 aprovadas como recomendado abaixo.

**08/12/2026 — Eli: "Seguir as recomendações"** (achados da revisão do PR (c)). D-A1-13 e D-A1-14 aprovadas como recomendado abaixo; a D-A1-14 já entra no próprio PR (c).

| # | Tema | Opções | Recomendação |
|---|---|---|---|
| D-A1-1 | Quem vira `PdvPessoa` no preenchimento | (a) só os ids já usados pelo PDV; (b) os usados + todo usuário ativo com alguma permissão do PDV; (c) todos os usuários do ERP | **(b)**: ninguém que pode usar o PDV fica de fora, e o PDV não herda gente que nunca vai usá-lo |
| D-A1-2 | Id usado no histórico sem usuário no ERP | (a) criar pessoa inativa "Pessoa sem cadastro no ERP"; (b) parar a migration | **(a)**: o histórico continua com nome; as consultas C1 e D3 mostram quantos são. No banco local, órfãos podem vir de testes antigos |
| D-A1-3 | Chave estrangeira para `PdvPessoa` | (a) só em `PdvSenha` e `PdvIdentificacao`, na contração; (b) em todas as colunas de pessoa; (c) nenhuma | **(a)**: protege as duas tabelas que decidem quem entra. Nas tabelas de histórico, a FK obrigaria a nuvem (A4) a ter a pessoa antes de receber o evento; ali a integridade fica com o serviço e a conferência |
| D-A1-4 | Quem decide o que a pessoa faz no `/pdv` pelo login do ERP | (a) só o PDV (F1); o ERP continua decidindo só se o menu aparece; (b) os dois: a permissão do ERP e a do PDV | **(a)**: uma fonte só para as ações. Com (b), mudar num lugar e não no outro gera "não tenho permissão" difícil de explicar |
| D-A1-5 | "Ativo" de quem tem vínculo com o ERP | (a) o PDV pergunta ao ERP pela ponte a cada identificação e ação, sem gravar; (b) só o desligamento manual no PDV | **(a)**: desligar no ERP desliga no PDV e religar devolve, como hoje |
| D-A1-6 | Categorias copiadas | (a) as usadas + as ativas do salão (cardápio `CARDAPIO`); (b) as usadas + todas as ativas, salão e delivery; em ambas, subcategoria como "Pai › Filho" | **(b)**: a tela de cadastro mostra hoje todas as ativas; com (b) ela fica igual. Os nomes repetidos aparecem na consulta D5 |
| D-A1-7 | Auditoria das ações de gestão | (a) `PdvAuditoria` própria + cópia no `AuditLog` enquanto houver ERP, com o id do ERP; (b) só `PdvAuditoria`; (c) tipos novos no `PdvEvento` | **(a)**: a tela de auditoria do ERP continua mostrando as ações do PDV; sem ERP, a cópia não acontece. É o desvio consciente do §15 |
| D-A1-8 | Histórico do `AuditLog` | (a) copiar as linhas `PDV_` e `FISCAL_` para `PdvAuditoria`, com o mesmo id; (b) não copiar | **(a)**: o resumo de turnos antigos continua com as mesmas contagens, e a loja leva o histórico junto na A3 |
| D-A1-9 | Código de operador | (a) só a coluna agora (mínimo de 6 dígitos); a identificação por código na A3; (b) identificação por código já no PR (f); (c) não ter código | **(a)**: a grade de nomes funciona bem com a equipe do Pateo; o código ajuda casas com muita gente, que é o cenário da A3 |
| D-A1-10 | Contas do painel com e-mail e senha | (a) na A4, junto com o painel na nuvem; (b) já na A1 | **(a)**: na A1 o painel continua sendo o `/pdv` do ERP |
| D-A1-11 | Renomear `dishId`, `productId` e `companyId` no banco | (a) não; o nome novo só no Prisma (`@map`); (b) renomear na contração | **(a)**: renomear coluna quebra a volta para o código antigo, sem ganho para quem usa |
| D-A1-12 | Primeira senha sem o ERP | (a) código de cadastro de senha gerado pelo gestor no aparelho, no PR (f), com as contenções do §8.4; (b) deixar para a A3 | **(a)**: é o que falta para o PDV ser usável sem o ERP, e reaproveita o desenho do pareamento |
| D-A1-13 | Preenchimento rodado de novo depois do (d)/(e) duplicaria a auditoria que o PDV já gravou e copiou no `AuditLog` | (a) a cópia no `AuditLog` usa o mesmo id da linha da `PdvAuditoria`, e o `ON CONFLICT` do passo 4 a ignora; (b) `JOIN` com `PdvPessoa` no passo 4; (c) data de corte | **(a)**: uma linha só por ação, sem regra de data; o PR (e) tem teste que confere o id |
| D-A1-14 | `ativo` da pessoa migrada | (a) entra ativa toda pessoa que tem usuário no ERP; o desligamento no ERP chega pela ponte (D-A1-5); (b) copiar `User.isActive` | **(a)**: com (b), quem estava inativo no dia da migração ficaria desligado no PDV mesmo depois de religado no ERP, e o §4.1 já diz que o desligado no ERP não é gravado aqui |

## 17. Autorizações pedidas

1. **Decisões** D-A1-1 a D-A1-12 (ou as suas, se diferentes).
2. **Migrations aditivas** `…_pdv_a1_enums` e `…_pdv_a1_separacao` **no banco local**, com `pg_dump` antes. Os scripts `pdv-a1-preencher.sql` e `pdv-a1-papeis.ts` com `--aplicar` também só no banco local. As migrations são criadas depois das migrations da Fase 2 (c).
3. **Mudanças fora do PDV** F1 a F3 (§13).
4. **Começar pelo PR (b)**, a ponte, que não tem migration.

A migration de contração `…_pdv_a1_contracao` (§7) será pedida à parte, no PR (g). Deploy continua exigindo autorização própria.
