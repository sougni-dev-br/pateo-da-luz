# PDV instalado na loja, separado do ERP — plano de arquitetura

> Documento de decisão, **aprovado pelo Eli em 07/12/2026** (§9). **Sem código, sem migration, sem deploy.** Escrito em 07/12/2026 a pedido do Eli, depois do PR (b) da Fase 2 (#392) e antes do PR (c).
> Substitui a "Fase 3 — offline-first no navegador" da auditoria (`docs/AUDITORIA_PDV.md`) e muda as decisões D-F2-2 e D-F2-10 do plano da Fase 2 (`docs/PDV_FASE2_PLANO.md`).

## 1. O problema

O Eli levantou três necessidades:

1. **O PDV precisa funcionar sem o ERP.** Outro restaurante pode querer só o PDV.
2. **Instalar na máquina da loja.** Muitas operações pedem o sistema rodando localmente.
3. **Sem internet, a loja não pode parar.**

Hoje o PDV não atende nenhuma das três:

| Ponto | Situação em 07/12/2026 |
|---|---|
| Onde roda | Dentro do servidor do ERP, na nuvem (Render), no mesmo banco |
| Sem internet | O caixa e o celular do garçom não alcançam o servidor. **Nada funciona**: lançar, fechar conta, imprimir pré-conta, emitir nota. O plano da Fase 2 aceitava isso até a Fase 3 (D-F2-10, "decidir com o contador") |
| Sem a SEFAZ | Coberto: o servidor emite em contingência offline (D-F2-2) |
| Separado do ERP | Não. O PDV lê do ERP: **usuários** (nome, ativo, cargo, senhas do PDV, permissões de menu), **cardápio** (`DishCategory`, `Dish`, `Product`), **empresas** (`Company`, emitente fiscal), **auditoria** (`AuditLog`) e **avisos** (`Notification`) |
| Vários clientes | Não. O ERP é de um restaurante só: nenhuma tabela diz "de qual cliente é este dado" |

**O que já ajuda:**
- o turno de caixa (`TurnoCaixa`, movimentos, contagens) já é do PDV;
- o motor fiscal (`fiscal/nfce`) não usa banco nem rede;
- todo registro tem `id` gerado no próprio servidor (cuid). Esse id serve de chave na sincronização. Algumas tabelas também têm `clientId` único, mas não todas: faltam em `TurnoCaixa`, `PdvCaixa`, `TurnoCaixaContagem`, `PdvSessao`, `PdvIdentificacao`, `PdvItemModificador` e `PdvAparelho`.

## 2. Recomendação: servidor da loja como principal, nuvem como espelho

```
        LOJA (rede local, funciona sem internet)                 NUVEM
 ┌──────────────────────────────────────────────┐      ┌───────────────────────────┐
 │  Caixa (navegador) ─┐                         │      │  Painel do PDV (dono,     │
 │  Tablet / celular ──┼──► SERVIDOR DA LOJA     │ ───► │  de casa): vendas, turnos │
 │  dos garçons        │    • PDV (API + telas)  │ ◄─── │  cardápio, preços, fiscal │
 │  Impressoras ◄──────┘    • banco local        │      │                           │
 │  térmicas (ESC/POS)      • motor NFC-e        │      │  ERP do Pateo (opcional): │
 │                          • fila de envio      │      │  lê as vendas da nuvem    │
 └──────────────────────────────┬───────────────┘      └───────────────────────────┘
                                │ SEFAZ-SP (quando houver internet)
```

- **Servidor da loja:** um computador do restaurante, sempre ligado, com o backend do PDV e um banco próprio. É **a fonte da verdade da operação**:
  - turnos, caixas, comandas, pedidos e pagamentos;
  - numeração e emissão das notas.

  Todos os aparelhos da loja falam com ele pela rede local, com ou sem internet.
- **Nuvem:** recebe uma cópia de tudo o que a loja faz, assim que há conexão. É **a fonte da verdade dos cadastros**:
  - cardápio, preços, cadastro fiscal, pessoas e configuração.

  Esses cadastros descem para a loja. É também por ela que o dono acompanha as vendas de fora.
- **ERP:** vira um **cliente** do PDV. Lê as vendas da nuvem por uma API, do mesmo jeito que hoje lê o Agile. O ERP fica opcional: um restaurante sem ERP usa só loja + nuvem.

**Por que um único dono por dado:** cada tabela tem um só lugar que escreve. A loja escreve a operação; a nuvem escreve os cadastros. Assim não existem duas versões da mesma conta para reconciliar. É a fonte de erro mais comum em sistemas offline.

### 2.1 Alternativas descartadas

| Alternativa | Por que não |
|---|---|
| **Nuvem principal + agente local** só para contingência e impressão (desenho da auditoria, §6.4) | Sem internet, o navegador precisaria trocar de servidor no meio do turno, e as duas pontas escreveriam vendas. Isso exige reconciliar conta por conta. A auditoria também registra que o Chrome pede permissão quando um site público fala com um endereço local ("Local Network Access"; data citada por fornecedores, não confirmada nas notas oficiais) |
| **Offline no navegador** (service worker + IndexedDB + fila) | Cada aparelho vira uma cópia. Dois garçons lançando na mesma mesa sem internet geram conflito, e a numeração fiscal não pode ficar em vários aparelhos. Também não resolve impressora nem certificado |
| **Tudo só na loja, sem nuvem** | Perde o acompanhamento de fora, o backup fora da loja e a ligação com o ERP |

## 3. O que muda no que já foi feito

| Peça | Muda? |
|---|---|
| Fase 1 (núcleo, turno, caixas, aparelhos, rastreabilidade) | **Pouco.** É o mesmo código, rodando no servidor da loja. O pareamento de aparelho e a identificação por código já servem ao uso local |
| Motor fiscal (PR b) | **Nada.** Roda igual na loja |
| Cadastros fiscais (PR a) | Continuam. O **certificado A1 e o CSC passam a ficar no servidor da loja**, cifrados com a chave mestra local (§6) |
| PR (c) emissão | **A lógica continua.** Muda onde roda (na loja) e a série da numeração (do servidor da loja; o campo "emissor" já existe no plano). A fila de transmissão passa a ser a regra, não a exceção |
| PR (e) contingência | Fica mais importante. Sem internet, a loja emite em contingência offline e transmite até o 1º dia útil seguinte (Ajuste SINIEF 19/16; fonte na auditoria §6.1). **Isso resolve a D-F2-10:** a nota sai na hora da venda, não depois |
| Ligações com o ERP (usuário, cardápio, empresa, auditoria, avisos) | **Mudam.** Ver §4 |

## 4. Separar o PDV do ERP

Cada dependência ganha uma versão própria do PDV, e o ERP só se liga por um "vínculo externo" (um id guardado como texto, sem chave estrangeira):

| Hoje lê do ERP | Passa a ser | Ligação com o ERP do Pateo |
|---|---|---|
| **Login do ERP**: sessão/JWT (`getSessionUser` em `pdv.routes.ts`) e permissões efetivas (`getEffectiveModulePermissions`, `resolvePermissionContext` em `pdv.acesso.ts`) | Login próprio do PDV: o aparelho pareado + código de operador + PIN (já existe para o terminal); para o painel, contas do próprio PDV | — |
| `User` (nome, ativo, cargo) | `PdvPessoa`: nome, ativo, papel no PDV, código de operador | `usuarioErpId` opcional, para o ERP saber quem vendeu |
| Ids de usuário do ERP guardados sem chave estrangeira: `PdvSenha.userId` (chave primária), `operadorId`, `abertoPorId`, `fechadoPorId`, `responsavelId`, `supervisorId`, `autorId`, `PdvDestinatarioResumo.destino` e outros | Passam a apontar para `PdvPessoa`. A migration cria uma `PdvPessoa` por usuário já usado, **com o mesmo id**, para não reescrever o histórico | — |
| `UserMenuPermission` (o que cada um pode no PDV) | Papéis e permissões do próprio PDV, editados no painel | Opcional: o ERP pode empurrar as permissões |
| `DishCategory` (em `PdvProduto` **e** em `PdvModificadorOpcao`), `Dish`, `Product` | `PdvCategoria` (nova); `PdvProduto` e `PdvModificadorOpcao` sem chave estrangeira para o ERP | `pratoErpId` / `produtoErpId` / `categoriaErpId` como texto, para a ficha técnica e o CMV do ERP |
| `Company` (`fiscal/cadastros.service.ts`) | `FiscalEmitente` já tem os dados; `companyId` (hoje obrigatório, sem chave estrangeira) vira **opcional** | `empresaErpId` opcional |
| `AuditLog` (helper `auditLog` do módulo security, usado em vários serviços; contagem em `resumo.texto.ts`) | Auditoria do próprio PDV (o `PdvEvento` já cobre quase tudo) | O ERP lê pela API |
| `Notification` e `NotificationRecipient` (resumo por WhatsApp) | Envio pela nuvem, quando houver internet | — |

Utilitários compartilhados que não são do ERP, mas vão junto no build próprio: `shared/dinheiro`, `shared/fuso-sp`, `shared/validate-body`.

**Regra do Pateo que continua:** o PDV não grava no faturamento, no Caixa Operacional, no estoque nem na DRE. O ERP **lê** as vendas e decide o que fazer, na sessão do Agile / Fase 4. A trilha do Agile continua intocada.

## 5. Sincronização

| Sentido | O que vai | Como |
|---|---|---|
| Loja → nuvem | Tudo o que a loja escreve: turnos, caixas, pedidos, itens, pagamentos, eventos, notas (XML), e também o que a loja grava das pessoas (hash do PIN, tentativas, bloqueio, pareamento de aparelho) | **Fila de saída (outbox)** no banco local, gravada na mesma transação da operação. Cada mensagem leva **uma sequência crescente da loja e a foto inteira da linha**, não só a mudança. A nuvem grava por `id` e **só aplica se a sequência for maior que a última aplicada daquela linha**. Assim reenviar não duplica, e uma cópia antiga não sobrescreve a nova (pedidos, comandas, turnos e caixas mudam de status depois de criados). Mensagem que falha sempre vai para uma fila de erros, com alerta, sem travar as outras |
| Nuvem → loja | Cardápio, preços, cadastro fiscal, pessoas, permissões, configuração | A loja pede "o que mudou desde a versão N". Cada mudança tem número de versão crescente |
| Sem internet | A fila cresce; a loja continua com a última versão dos cadastros | Aviso na tela quando a fila passa de X minutos sem enviar, ou quando a contingência se aproxima do prazo |

- **Pessoas: dono dividido.** O cadastro (nome, papel, ativo) é da nuvem e desce. O PIN, as tentativas, o bloqueio e o pareamento de aparelho são da loja e sobem. **O hash do PIN não sai da loja**; a nuvem guarda só "tem PIN / bloqueado". Efeito a aceitar: **uma pessoa desligada continua com PIN válido enquanto a loja estiver sem internet**, porque o "inativo" só chega quando a conexão voltar.
- **Cadastro fiscal: na loja.** O certificado A1 e o CSC são enviados só pela tela local do servidor da loja. A nuvem guarda o cadastro fiscal dos produtos (NCM, CFOP, etc.), não os segredos.
- **Versão do contrato:** a API de sincronização tem versão. A nuvem aceita a versão atual e a anterior, porque lojas e nuvem são atualizadas em momentos diferentes.
- **Cadastro editado na loja sem internet:** não é permitido, porque o dono do cadastro é a nuvem. Exceção a decidir (D-A4): "acabou o item", que é só disponibilidade e não muda preço.
- **Relógio:** a loja carimba a hora da operação com o relógio dela. O instalador liga a sincronização de horário do sistema (NTP), e o servidor compara com a hora da nuvem sempre que há internet. **Se a diferença passar de um limite (a definir; proposta: 5 minutos), a emissão de nota é bloqueada com aviso.** Hora errada também quebra o HTTPS e a validade do certificado. A hora da nota é fiscal (dhEmi).

## 6. O servidor da loja

| Tema | Proposta |
|---|---|
| Máquina | Mini-PC dedicado com Windows ou Linux, ligado em **nobreak**. Não usar o PC do caixa: se ele travar, a loja inteira para |
| Programa | O mesmo backend Node do PDV, com um ponto de entrada só do PDV (sem rotas do ERP), mais as telas do PDV num build próprio. Instalado como **serviço** que sobe com a máquina |
| Banco | **PostgreSQL local**, instalado como serviço pelo instalador. As migrations do PDV usam índices parciais, CHECKs e travas anti-DELETE próprias do PostgreSQL; SQLite exigiria reescrever tudo isso (D-A2) |
| Acesso na rede | IP fixo na rede da loja e HTTPS (sem ele, o celular não instala o PDV como app e alguns recursos do navegador ficam bloqueados). **Proposta:** um subdomínio de um domínio nosso (ex.: `loja1.pdv.<domínio>`) apontando para o IP local, com certificado público obtido por validação de DNS: nenhum aparelho precisa instalar nada. **Alternativa** (a da auditoria §6.4): autoridade certificadora própria, mas limitada ao domínio da loja (`nameConstraints`), porque uma raiz sem limite instalada no celular do garçom permite interceptar qualquer site. No iPhone a confiança nela é manual (Ajustes > Geral > Sobre > Ajustes de Confiança). Não usar nomes inventados como `.loja`; para nome só local, `home.arpa` |
| Impressão | O servidor imprime direto nas térmicas (ESC/POS) pela rede ou USB. Some a dependência da impressão do navegador |
| Certificado e CSC | Enviados só pela tela local e guardados no servidor da loja, cifrados com uma chave mestra local (`FISCAL_CHAVE_MESTRA` da loja, gerada na instalação). Como a chave mestra fica no mesmo disco, **disco cifrado (BitLocker/LUKS) é obrigatório**, ou a chave mestra protegida pelo sistema (DPAPI/TPM). A chave privada **nunca vai ao navegador nem à nuvem** |
| Notas em contingência | Antes de imprimir uma nota em contingência, o XML assinado é gravado **também num segundo meio local** (outro disco ou pendrive). Se o disco principal morrer antes da transmissão, a nota entregue ao cliente não se perde |
| Backup | A fila de envio já é um backup contínuo na nuvem. Além dela: `pg_dump` local diário e antes de toda atualização |
| Atualização | Versão assinada baixada da nuvem, aplicada **só com o turno fechado** e em janela de manutenção (também para as atualizações do Windows, que não podem reiniciar a máquina no serviço). `pg_dump` antes. O Prisma não desfaz migration: se ela falhar, **volta-se restaurando o dump** e a versão anterior do programa |
| Se o servidor da loja quebrar | Procedimento manual: instalar em outra máquina e restaurar da nuvem (cadastros, mais as operações já enviadas) ou do último `pg_dump`. **Sem troca automática para a nuvem**: ela criaria duas fontes de venda (D-A5) |
| **Numeração depois de restaurar** | Um dump antigo traz o contador de notas antigo: as próximas notas repetiriam números já usados (autorizados ou em contingência ainda no segundo meio). **Regra:** depois de qualquer restauração, o próximo número é o maior entre o dump, a nuvem e o segundo meio, **mais uma margem** (proposta: 1.000), ou uma série nova. O intervalo pulado é registrado em `FiscalLacuna`. Antes de reabrir a loja, transmitir as contingências do segundo meio |

## 7. Vender o PDV para outros restaurantes

É uma decisão de negócio. A arquitetura acima não bloqueia, e o que precisa nascer agora é pouco:

- **Agora (na fase A4):** o esquema da **nuvem** nasce com o **id da loja** (`lojaId`) em toda tabela **e dentro das chaves únicas**, senão a segunda loja colide com a primeira: `TurnoCaixa (dataOperacional, numero)`, `PdvMesa.numero`, `PdvProduto.codigo` e `atalho`, `PdvTerminal.nome`, `PdvPontoCaixa.nome`, e as linhas únicas de `PdvConfiguracao` e `FiscalEmitente`. O banco da loja continua sem `lojaId` (é uma loja só). Isso também serve a um segundo Pateo. A separação do §4 é pré-requisito.
- **Depois (D-A6), quando houver cliente:**
  - nuvem com um banco por cliente (mais simples e isolado para começar) ou um banco único com `clienteId` em tudo;
  - cadastro do cliente, licença, instalador para terceiros, suporte e LGPD (contrato de operador de dados);
  - responsabilidade técnica: quem vende o emissor aparece no grupo `infRespTec` da nota. Confirmar a exigência em SP.

## 8. Fases propostas

Cada fase segue o mesmo rito: plano, testes, revisão independente, validação local, `ROLLBACK.md`, PR **sem deploy**, parar.

| Fase | Conteúdo | Depende de |
|---|---|---|
| **A1. Separação do ERP** | §4: `PdvPessoa`, `PdvCategoria`, vínculos externos, permissões e auditoria próprias. Ainda roda na nuvem; para o usuário não muda nada | Migrations (só local, com autorização) |
| **A2. Fase 2 (c)–(e)** | Emissão, tela de notas, contingência e cancelamento, como no plano, com a série do emissor "servidor da loja" e a fila de transmissão como caminho normal | A1 não é obrigatória: pode correr em paralelo |
| **A3. Servidor da loja** | Ponto de entrada só do PDV, build das telas, instalador (serviço + PostgreSQL + HTTPS local), impressão ESC/POS, certificado local | A1 |
| **A4. Sincronização** | Fila de saída loja → nuvem, versões de cadastro nuvem → loja, painel na nuvem, API de leitura para o ERP | A3 |
| **A5. Piloto no Pateo** | Homologação da SEFAZ com o servidor da loja, teste de queda de internet com a loja aberta, procedimento de máquina quebrada | A2 + A4 |
| **A6. Multi-cliente** | §7 | Decisão de negócio |

**O PR (c) pode começar antes de A3**, porque a lógica de emissão é a mesma. O que não deve acontecer é **ligar a produção** com a nota emitida pela nuvem e depois migrar.

## 9. Decisões para o Eli

**07/12/2026 — Eli: "Aprovo todas".** D-A1 a D-A8 aprovadas pelas recomendações. D-A9 (orçamento e suporte) continua em aberto: não bloqueia A1 nem a Fase 2; bloqueia a compra das máquinas antes da A3.

| # | Decisão | Opções | Recomendação |
|---|---|---|---|
| D-A1 | Arquitetura | (a) servidor da loja principal + nuvem espelho; (b) nuvem principal + agente local; (c) offline no navegador | **(a)**, pelos motivos do §2.1 |
| D-A2 | Banco da loja | (a) PostgreSQL local; (b) SQLite | **(a)**: reaproveita migrations e travas |
| D-A3 | Máquina | (a) mini-PC dedicado + nobreak; (b) o PC do caixa | **(a)**. Precisa de orçamento seu |
| D-A4 | Editar cadastro na loja sem internet | (a) não, só a nuvem edita; (b) só "item esgotado" na loja; (c) tudo na loja | **(b)** |
| D-A5 | Servidor da loja quebrado | (a) restauração manual em outra máquina; (b) troca automática para a nuvem | **(a)** |
| D-A6 | Outros restaurantes | (a) decidir depois, nascendo com `lojaId`; (b) já fazer multi-cliente | **(a)** |
| D-A7 | Ordem | (a) A1 e A2 em paralelo, depois A3 e A4; (b) parar a Fase 2 até o servidor da loja ficar pronto | **(a)** |
| D-A8 | Se o servidor da loja quebrar no serviço | (a) aceitar a parada até a restauração; (b) máquina reserva pronta na loja; (c) réplica do banco no PC do caixa | **(b)**. A queda de internet já está coberta; a quebra da máquina não, sem reserva |
| D-A9 | Orçamento e suporte | Mini-PC, nobreak, rede cabeada, internet reserva (4G); quem atende fora do horário comercial | Precisa de você (em aberto) |

**Com o contador:** confirmar que a contingência offline emitida na loja durante a queda de internet atende a operação. Ela é prevista no Ajuste SINIEF 19/16 e substitui a opção "anotar no papel e emitir depois" da D-F2-10.

## 10. Riscos

| # | Risco | Mitigação |
|---|---|---|
| R-A1 | Máquina da loja quebra ou é desligada | Nobreak, serviço que sobe sozinho, alerta na nuvem quando a loja some, máquina reserva (D-A8), procedimento de restauração testado no piloto, numeração com margem (§6) |
| R-A2 | Internet cai por mais de um dia útil com notas em contingência | Aviso crescente na tela; transmitir por outra conexão (ex.: celular roteando). A regra específica de SP e a consequência de transmitir fora do prazo **não estão confirmadas**: levar ao contador |
| R-A3 | Certificado A1 roubado junto com a máquina | Disco cifrado obrigatório (§6); revogar e reemitir o certificado e o CSC |
| R-A3b | Banco ou dump vazado com hashes de PIN (PIN curto se quebra fora do sistema) | Hash do PIN com segredo próprio da loja (pepper) fora do banco; o hash não vai para a nuvem; bloqueio por tentativas |
| R-A3c | Pessoa desligada usa o PIN com a loja sem internet | Aceito como limite (§5); a desativação pode também ser feita na tela local pelo supervisor |
| R-A4 | Atualização quebra a loja no meio do turno | Atualizar só com turno fechado; `pg_dump` antes; volta automática |
| R-A5 | Fila de envio presa (erro que se repete) | Painel na nuvem com idade da fila; a operação local nunca depende da fila |
| R-A6 | Mais trabalho de suporte (instalação, rede, impressoras) | Instalador único e checklist de instalação. Para outros restaurantes, entra no custo da licença |
| R-A7 | Relógio da loja errado | NTP, conferência com a hora da nuvem e bloqueio da emissão acima do limite (§5). O limite que a SEFAZ aceita para dhEmi não foi conferido |

## 11. Fora deste documento

- Agile: continua fora da trilha.
- Maquininha/TEF (Fase 6). O servidor da loja facilita o TEF com pinpad, mas a decisão continua lá.
- Estoque, DRE e faturamento (Fase 4).
