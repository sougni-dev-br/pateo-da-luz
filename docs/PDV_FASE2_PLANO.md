# PDV — Fase 2: NFC-e e conformidade com a SEFAZ-SP (para autorização)

Data: 07/12/2026 · Branch: `feat/pdv-fase-2-plano` (empilhada sobre o CPF mascarado, #389) · Base normativa: [AUDITORIA_PDV.md](AUDITORIA_PDV.md) §1A e §6, consultada no mesmo dia.

Este documento é **só o plano**. Nenhuma migration foi criada ou aplicada, nenhum pacote foi instalado e nenhum código mudou. Tudo abaixo depende da sua autorização, item por item (§14).

Exemplos de produtos, valores e números neste documento são fictícios.

## 1. O que a Fase 2 resolve

Hoje o PDV nativo fecha a conta com um **documento não fiscal**. Vender assim em produção é infração (risco R12 da auditoria). Por isso o PDV não vai para produção antes desta fase.

A Fase 2 faz a conta fechada virar uma **NFC-e (modelo 65)** autorizada pela SEFAZ-SP, com tudo que a lei exige em volta:

- cadastro fiscal do emitente, dos produtos e do certificado;
- XML no leiaute 4.00 com o pacote de schemas vigente, assinado e validado antes do envio;
- autorização **síncrona**, uma nota por envio;
- QR Code e DANFE NFC-e impresso;
- contingência offline quando a SEFAZ não responde, com transmissão até o 1º dia útil seguinte;
- cancelamento em até 30 minutos;
- registro interno de números não usados (em SP não existe mais inutilização);
- guarda do XML por 5 anos e exportação para o contador.

**Fica fora:** estoque, faturamento do dia e DRE (Fase 4, depois da sessão do Agile), maquininha/TEF/Pix integrado (Fase 6), offline no navegador e agente local no caixa (Fase 3; ver D-F2-2), NF-e modelo 55 (P3).

## 2. Condições que valem a fase inteira

1. **Ambiente padrão: homologação.** A produção só liga com:
   - variável de ambiente `FISCAL_PRODUCAO_LIBERADA=1` no servidor;
   - configuração do emitente em PRODUÇÃO, feita por quem administra;
   - checklist do §12 completo;
   - **sua autorização própria**, separada do deploy.

   O banco sozinho não basta: sem a variável, o motor recusa produção.
2. **A chave privada do certificado nunca vai ao navegador.** O arquivo `.pfx` sobe uma vez pela tela de administração e fica cifrado no banco. Nenhuma resposta da API devolve o certificado, a senha ou o CSC; só metadados (titular, validade, impressão digital).
3. **Dinheiro nunca em float.** O XML sai de `Decimal`, com o mesmo rateio que o fechamento já grava por item.
4. **Fuso America/Sao_Paulo** em `dhEmi`, `dhCont` e prazos.
5. **Escrita idempotente:** reenviar o fechamento não gera segunda nota; cada envio à SEFAZ tem chave própria.
6. **Sem exclusão física** de nota, evento ou lacuna (triggers anti-DELETE, como na Fase 1B).
7. **Agile, faturamento do dia, Caixa Operacional, estoque, DRE e Cartões ficam intocados.**

## 3. O que existe hoje (Fases 1 e 1B), conferido no código

| O que a nota precisa | Onde já está |
|---|---|
| Itens com código e descrição congelados na venda | `PdvItemPedido.codigoVendido`, `descricaoVendida`, `unidade`, `quantidade`, `precoUnitario`, `valorBruto` |
| Desconto, acréscimo e taxa rateados por item (somam o total) | `descontoRateado`, `acrescimoRateado`, `taxaServicoRateada`, gravados no fechamento (`pedido.service.ts`, `ratearPorItens`) |
| Acréscimo como `vOutro` | `PdvPedido.acrescimoValor` |
| Pagamentos com forma e `tpIntegra` | `PdvPagamento.forma`, `integrado=false` (= `tpIntegra 2`). **Atenção:** as colunas `bandeira`, `autorizacao`, `nsu` e `cnpjCredenciadora` existem, mas o lançamento não preenche a credenciadora e a bandeira é texto livre. O PR (a) corrige (§6.4) |
| Preço com modificadores | `valorBruto = quantidade × (preço + modificadores)`; `precoUnitario` **não** inclui os modificadores. O XML usa preço + modificadores como `vUnCom` (§7.2) |
| Troco | `PdvPedido.trocoValor` (vira `vTroco`) |
| CPF/CNPJ do consumidor, validado e só com dígitos | `PdvPedido.consumidorDocumento` (a API devolve só o final, #389) |
| Tipo do documento | `PdvPedido.documentoTipo` (hoje só `NAO_FISCAL`) |
| Terminal e caixa de cada venda | `PdvSessao`, `PdvCaixa` |
| Feriados (prazo da contingência) | `payroll/holidays.ts` (`holidaysForYear`), só leitura |

**Não existe:** emitente, certificado, CSC, NCM/CFOP/CST por produto, numeração fiscal, nota, eventos fiscais, lacunas, tabela de tributos aproximados.

## 4. Decisões para você (recomendação em negrito)

| # | Tema | Opções | Recomendação |
|---|---|---|---|
| D-F2-1 | Quando a nota sai | (a) no "Fechar conta"; (b) botão separado "Emitir nota" depois de fechar | **(a)**. A conta paga vai para um estado novo, **"aguardando nota"**: itens e pagamentos ficam congelados. Autorizada ou em contingência, a conta fica FECHADA e o DANFE imprime. Rejeitada, o caixa vê o motivo em português e o que corrigir, corrige e reenvia. Enquanto houver conta aguardando nota, **o caixa não pode ser entregue** sem supervisor, e o reenvio continua possível com o turno em conferência (§7.4) |
| D-F2-2 | Contingência sem SEFAZ | (a) o próprio servidor emite em contingência offline quando a SEFAZ não responde; (b) agente local no caixa já nesta fase | **(a)**. Cobre a queda da SEFAZ com a internet do restaurante funcionando. **Muda uma decisão da auditoria** (§1A previa o agente local para a contingência): a queda da internet do restaurante passa para a Fase 3, junto com o offline no navegador e o agente local (que também imprime em ESC/POS). A numeração já nasce com o campo "emissor" para o agente entrar depois sem migration de dados |
| D-F2-3 | Impressão do DANFE NFC-e | (a) impressão do navegador, 80 mm, como a pré-conta; (b) ESC/POS direto | **(a)** nesta fase; ESC/POS vem com o agente local (Fase 3) |
| D-F2-4 | Conta dividida | (a) uma nota por conta, com vários pagamentos; (b) uma nota por pessoa | **(a)**. A NFC-e aceita vários `detPag`. Nota por pessoa exigiria dividir itens, que o PDV não faz |
| D-F2-5 | Taxa de serviço de 10% (P2) | (a) fora da nota; (b) `vOutro`; (c) outra forma que o contador indicar | **Implementar (a) e (b) atrás de configuração**, com (a) como padrão em homologação. O contador escolhe antes da produção. **Efeito de (a) nos pagamentos:** o cliente paga a taxa junto, mas a nota fica sem ela. No XML, a taxa sai dos pagamentos (primeiro do dinheiro, depois dos outros na proporção), para que pagamentos − troco = valor da nota; o caixa continua recebendo o valor cheio. Esse corte é testado em cada caso (§10) |
| D-F2-6 | Cancelamento depois de 30 minutos | (a) bloquear e orientar; (b) permitir "estorno gerencial" sem nota | **(a)**. Depois de 30 min o PDV não cancela a nota: registra a ocorrência com motivo e supervisor, e o caso vai para o contador (nota de entrada/devolução, se for o caso). **Dentro dos 30 min**, cancelar a nota cancela a conta e estorna os pagamentos na mesma operação, para o esperado do caixa bater (§7.4) |
| D-F2-7 | Produto sem cadastro fiscal completo | (a) bloqueia o lançamento; (b) avisa no lançamento e bloqueia só o fechamento | **(b)**. O aviso aparece no item; o fechamento recusa com a lista do que falta. Assim o salão não para por um cadastro |
| D-F2-8 | Versão do QR Code | v2 com CSC; v3 | **v2 + CSC**, como na auditoria. A v3 entra quando houver fonte oficial de SP |
| D-F2-9 | Onde fica o XML | (a) texto no Postgres; (b) comprimido no Postgres; (c) R2/S3 | **(b)** gzip em `bytea`, com exportação mensal em zip para o contador. Ver R-F2-4 |
| D-F2-10 | Sem internet no restaurante, até a Fase 3 | (a) não fecha conta: anota na comanda de papel e lança quando a conexão voltar, emitindo a nota nesse momento; (b) esperar a Fase 3 para ir a produção | **Decidir com o contador.** (a) emite a nota depois da venda, o que pode não ser aceito; (b) adia a produção. É a decisão de maior risco desta fase |
| D-F2-11 | Contingência quando a primeira nota pode ter chegado | (a) contingência com o **mesmo número**; (b) com **número novo** | **(b), revisada em 09/12 por decisão do Eli.** O Ajuste SINIEF 19/16 (cl. 11ª, §2º) e o Manual de Orientação (Contingência NFC-e, seção 4) **proíbem** reusar em contingência o número de uma NFC-e já transmitida em emissão normal: a contingência sai com o próximo número. Quando a SEFAZ volta, o PDV consulta a original: **autorizada → cancelamento por substituição (evento 110112)**, que aponta a chave da contingência (até 168 h, mesmo valor e itens); **não autorizada → o número vira lacuna interna** (em SP não há inutilização desde 01/11/2026; o contador informa pela lacuna). A venda fica com uma nota só, como queria a opção (a), pelo caminho que a lei manda. Nesta entrega o 110112 ainda não é emitido pelo PDV: a original autorizada vira ocorrência para o contador com o prazo de 168 h; o evento automático fica para o PR seguinte (depende do XSD oficial) |

## 5. Pré-requisitos seus (bloqueiam etapas, não o desenvolvimento)

| Item | Bloqueia | Observação |
|---|---|---|
| Certificado A1 (e-CNPJ ICP-Brasil) do CNPJ que vai emitir | O primeiro envio real à homologação (PR (c)) | Até lá, os testes usam um certificado gerado só para teste, que a SEFAZ não aceita |
| CSC e idCSC de **homologação** | O QR Code válido em homologação | Gerado no portal da NFC-e da SEFAZ-SP ("Gerenciar Cód Segurança") |
| Qual CNPJ emite | Cadastro do emitente | O ERP tem mais de uma empresa; a nota do salão sai de **um** CNPJ |
| P1 regime (CRT) | Produção | Define CSOSN ou CST, e os grupos de IBS/CBS (§7.5). Perguntar também se o regime específico de bares e restaurantes da LC 214/2025 e o tratamento da gorjeta mudam o cClassTrib e a P2 (**suspeita da revisão, a confirmar**) |
| P2 taxa de serviço | Produção | D-F2-5 |
| P3 NF-e 55 em evento corporativo | Produção | Fora desta fase; o modelo de dados reserva `modelo=55` |
| NCM, CFOP, CST/CSOSN, cClassTrib e CST IBS/CBS por produto | Produção | O contador indica o padrão por categoria; o PDV sugere e a pessoa confirma |
| Credenciamento para NFC-e e CSC de produção | Produção | Portaria SRE 40/2024, art. 2º |

## 6. Migrations `..._pdv_fiscal_enums` e `..._pdv_fiscal` (só adicionam)

Aplicadas **só no banco local** até autorização de deploy. Nada fora do PDV muda de estrutura.

### 6.1 Enums novos

| Enum | Valores |
|---|---|
| `FiscalAmbiente` | HOMOLOGACAO, PRODUCAO |
| `FiscalCrt` | SIMPLES (1), SIMPLES_EXCESSO (2), NORMAL (3), MEI (4) |
| `NotaEstado` | RASCUNHO, ASSINADA, ENVIADA, AUTORIZADA, REJEITADA, DENEGADA, CONTINGENCIA_PENDENTE, CANCELADA |
| `NotaTipoEmissao` | NORMAL (1), CONTINGENCIA_OFFLINE (9) |
| `EventoFiscalTipo` | ENVIO, RETORNO, CONSULTA, CANCELAMENTO, ENTRADA_CONTINGENCIA, TRANSMISSAO_CONTINGENCIA, ERRO_COMUNICACAO |
| `LacunaMotivo` | DENEGADA, RESERVADO_NAO_USADO, FALHA_ANTES_DO_ENVIO, ABANDONADA_COM_MOTIVO |
| `TaxaServicoNaNota` | FORA_DA_NOTA, OUTRAS_DESPESAS |
| `FiscalEmissor` | SERVIDOR, AGENTE_LOCAL (este só na Fase 3) |
| `PdvDocumentoTipo` | + NFCE (novo valor) |
| `PdvPedidoStatus` | + AGUARDANDO_NOTA (novo valor; D-F2-1) |

Os valores novos de enum existentes (`ADD VALUE`) vão numa migration própria, antes da principal, porque o PostgreSQL não usa um valor novo na mesma transação em que foi criado.

### 6.2 Tabelas novas

| Tabela | Campos principais | Regras |
|---|---|---|
| `FiscalEmitente` (linha única) | `companyId` (empresa do ERP que emite), CNPJ, IE, razão social, nome fantasia, endereço completo com código IBGE do município, `crt`, `ambiente` (padrão HOMOLOGACAO), `serieNfce`, `taxaServicoNaNota`, `idCscHomologacao`, `cscHomologacaoCifrado`, `idCscProducao`, `cscProducaoCifrado`, `atualizadoPorId` | CSC cifrado (§8.2); CHECK de CNPJ com 14 dígitos. A passagem para PRODUÇÃO não é regra do banco: o serviço exige o checklist do §12 e a variável `FISCAL_PRODUCAO_LIBERADA=1` |
| `FiscalCertificado` | `pfxCifrado bytea`, `senhaCifrada`, `titular`, `cnpj`, `validoDe`, `validoAte`, `impressaoDigital`, `ativo`, `enviadoPorId` | Um ativo por vez (índice único parcial); o CNPJ do certificado tem que bater com o emitente; aviso 30 dias antes de vencer |
| `FiscalProduto` | `pdvProdutoId @unique`, `ncm` (8 dígitos), `cest?`, `cfop` (4), `origem` (0–8), `cstIcms?` ou `csosn?`, `cClassTrib?`, `cstIbsCbs?`, `unidadeTributavel`, `completo` (gerado), `conferidoPorId`, `conferidoEm` | CHECK: `cstIcms` XOR `csosn`; CHECK de formatos; `completo` calculado no serviço conforme o CRT |
| `FiscalTributoAproximado` | `ncm`, `aliquotaFederal`, `aliquotaEstadual`, `aliquotaMunicipal`, `vigenciaInicio`, `vigenciaFim`, `versao`, `fonte` | Único por (`ncm`, `versao`); importado de arquivo (Lei 12.741/2012) |
| `FiscalNumeracao` | `modelo` (65), `serie`, `ambiente`, `emissor` (SERVIDOR nesta fase), `proximoNumero` | Único por (`modelo`, `serie`, `ambiente`); a série é exclusiva do emissor (o agente da Fase 3 terá a sua, como previa a auditoria). Reserva com `SELECT … FOR UPDATE` numa transação curta, **sem rede dentro** (§7.3) |
| `NotaFiscal` | `pedidoId`, `modelo`, `serie`, `numero`, `ambiente`, `tipoEmissao`, `chave @unique`, `estado`, `codigoNumerico`, `substituiNotaId?`, `xmlAssinadoGz`, `xmlAutorizadoGz`, `protocolo`, `cStat`, `xMotivo`, `dhEmi`, `dhCont?`, `xJust?`, `autorizadaEm`, `prazoTransmissaoAte`, `prazoCancelamentoAte`, `tentativas` | Uma linha por chave: **a chave nunca é reescrita**. Contingência, ou reenvio que muda a chave (mês novo), é uma linha nova apontando para a anterior em `substituiNotaId`. Índice único parcial por pedido só para `estado IN ('ENVIADA','AUTORIZADA','CONTINGENCIA_PENDENTE')`: no máximo uma nota viva por conta. Anti-DELETE |
| `NotaFiscalEvento` | `notaId`, `tipo`, `cStat`, `xMotivo`, `protocolo`, `xmlGz`, `em`, `autorId` | Só inserção (anti-UPDATE e anti-DELETE) |
| `FiscalLacuna` | `modelo`, `serie`, `ambiente`, `numero`, `motivo`, `observacao`, `registradaEm`, `registradaPorId` | Único por (`modelo`, `serie`, `ambiente`, `numero`); anti-DELETE |
| `FiscalOcorrencia` | `notaId`, `tipo` (CANCELAMENTO_FORA_DO_PRAZO, …), `motivo`, `supervisorId`, `em` | Registro do D-F2-6 para o contador |

### 6.3 Colunas novas em tabelas do PDV

| Tabela | Coluna | Uso |
|---|---|---|
| `PdvConfiguracao` | `emitirNfce Boolean @default(false)` | Liga a emissão. Desligado, o PDV segue com documento não fiscal **só em homologação/local** |
| `PdvPagamento` | `bandeiraCodigo?` (código `tBand`), `descricaoOutro?` (`xPag` da forma "outro") | §6.4 |

O estado "aguardando nota" é o novo valor `AGUARDANDO_NOTA` de `PdvPedidoStatus`, não um booleano ao lado do status.

### 6.4 Pagamentos prontos para a nota (entra no PR (a))

- Bandeira por lista de códigos (`tBand`), não texto livre.
- CNPJ da credenciadora: cadastro das credenciadoras usadas (configuração), escolhido no lançamento do cartão.
- Forma "outro" exige a descrição (`xPag`).
- Campos obrigatórios por forma conferidos no lançamento, não só na nota.

### 6.5 Permissões (UPSERT idempotente)

| Chave | Ações | Quem |
|---|---|---|
| `pdv-fiscal` | ver | consultar notas e abrir o DANFE |
| | editar | cadastro fiscal de produto |
| | aprovar | cancelar nota (com supervisor), reenviar pendente, registrar ocorrência, baixar XML e zip (com registro na trilha) |
| | admin | emitente, certificado, CSC, ambiente, tabela de tributos |

## 7. O motor fiscal (`backend/src/modules/fiscal/`, módulo novo)

Motor próprio em TypeScript (decisão D1 da auditoria). Não depende do PDV: recebe um "pedido fiscal" já calculado e devolve XML. Assim o mesmo pacote serve ao agente local na Fase 3.

### 7.1 Peças

| Arquivo | Faz |
|---|---|
| `montar.ts` | Monta o XML 4.00 da NFC-e a partir do pedido: `ide`, `emit`, `dest?`, `det` (com `prod`, `imposto`), `total`, `pag`, `infAdic`, `infRespTec?`. Tudo com `Decimal` e arredondamento de 2 casas no ponto certo |
| `chave.ts` | Chave de acesso de 44 dígitos e dígito verificador (módulo 11), código numérico aleatório |
| `qrcode.ts` | URL do QR Code v2 com hash do CSC; online e offline (com `digVal` e data) |
| `assinar.ts` | Assinatura XMLDSig enveloped, C14N, RSA-SHA1, com `xml-crypto`; o PFX é lido com `node-forge` (o `crypto` do Node não abre PKCS#12; aprovado pelo Eli em 07/12) |
| `validar.ts` | Validação contra os XSD oficiais versionados em `fiscal/xsd/` (xmllint-wasm, sem binário) |
| `sefaz.ts` | Cliente SOAP 1.2 com mTLS (`https` nativo, `pfx` e `passphrase`): autorização síncrona, consulta, status do serviço, evento de cancelamento. Timeout curto e configurável |
| `danfe.ts` | Dados do DANFE NFC-e para a tela de impressão (o HTML fica no frontend) |
| `cifra.ts` | AES-256-GCM para PFX, senha e CSC, com a chave mestra em `FISCAL_CHAVE_MESTRA` |

### 7.2 Regras do XML que o motor garante

- **Homologação:** o primeiro item sai com `xProd` = "NOTA FISCAL EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL" (rejeição 373). Fonte: bases de conhecimento de emissores; **conferir o texto exato no primeiro envio**.
- **Totais batem por construção:** soma dos `vProd`, `vDesc`, `vOutro` por item = totais da conta, usando o rateio já gravado no fechamento.
- **Item com modificadores:** `vUnCom` = preço + modificadores (o leiaute aceita até 10 casas), para `vProd = qCom × vUnCom` bater com o `valorBruto`; a descrição dos modificadores vai em `infAdProd`.
- **Taxa de serviço** conforme `taxaServicoNaNota` (D-F2-5): fora da nota (com o corte nos pagamentos), ou somada ao `vOutro` dos itens.
- **Pagamentos:** um `detPag` por pagamento aprovado; `tPag` mapeado da forma (dinheiro 01, crédito 03, débito 04, vale-alimentação 10, vale-refeição 11, Pix estático 20, outro 99 com `xPag`), `card` com `tpIntegra=2`, `CNPJ` da credenciadora, `tBand` e `cAut` quando houver; `vTroco` = pagamentos − valor da nota. **Os códigos são os conhecidos do leiaute e serão conferidos na tabela oficial vigente no PR (b).**
- **Item de valor zero** (cortesia) e o rateio: caso de teste próprio.
- **Consumidor:** `dest` só com CPF ou CNPJ, quando informado.
- **Lei 12.741:** `vTotTrib` por item e no total, pela tabela importada; mensagem em `infCpl`.
- **IBS/CBS (§7.5).**
- **Teto da NFC-e:** valor igual ou acima de R$ 200.000,00 exige NF-e (Ajuste SINIEF 19/16). O motor recusa antes de montar.

### 7.3 Ciclo de uma nota

**A chamada à SEFAZ nunca fica dentro de uma transação do banco.** Uma transação do Prisma desfaz tudo ao passar do tempo limite; com a rede dentro, uma nota autorizada poderia perder o número no banco. Por isso são três passos:

```
1. Transação curta: conta → AGUARDANDO_NOTA (itens e pagamentos congelados, rateio gravado);
   reserva o número (FOR UPDATE); monta, assina e valida; grava a nota como ENVIADA.
2. Fora de transação: envia à SEFAZ (síncrono, timeout curto).
3. Transação curta: grava o resultado.
      ├─ autorizada (100/150) → nota AUTORIZADA, conta FECHADA, imprime DANFE
      ├─ rejeitada → nota REJEITADA, conta continua AGUARDANDO_NOTA; corrigir e reenviar
      ├─ denegada → nota DENEGADA, número vai para FiscalLacuna, conta continua AGUARDANDO_NOTA
      └─ sem resposta → consulta pela chave; se a SEFAZ não responder:
           linha nova com tpEmis=9, PRÓXIMO número, mesma série (D-F2-11), dhCont e xJust,
           substituiNotaId = a original → CONTINGENCIA_PENDENTE, conta FECHADA,
           DANFE com a mensagem de contingência; transmissão automática depois
```

- **Recuperação:** uma rotina em segundo plano procura notas ENVIADA sem resultado (servidor reiniciou, resposta perdida) e consulta pela chave antes de qualquer outra ação.
- **Fechar de novo é idempotente:** se a conta já tem nota viva, o fechamento devolve a nota existente em vez de emitir outra.
- **Antes de cair em contingência, consulta pela chave.** Se a primeira nota foi autorizada, não se emite a segunda.
- **Reenvio depois da rejeição:** a nota é regerada com `dhEmi` novo, porque a NFC-e normal recusa emissão atrasada (**a confirmar no Manual de Orientação**). Se o mês virou, a chave muda (ela leva ano e mês), então vira linha nova com `substituiNotaId`. Se a correção mexe em item ou valor, o rateio é refeito.
- **Contingência rejeitada na transmissão:** o XML assinado é imutável no banco, então o PDV não a regenera: vira ocorrência para o contador (CONTINGENCIA_RECUSADA). Exceção: recusa por duplicidade (539) com a original autorizada → a original vale e o número da contingência vira lacuna. A original sem resposta é resolvida quando a SEFAZ volta: autorizada → evento 110112 (cancelamento por substituição; nesta entrega, ocorrência para o contador com prazo de 168 h); não autorizada → lacuna interna (D-F2-11).
- **Prazo da contingência:** 1º dia útil seguinte (Ajuste SINIEF 19/16, cl. 11ª; Portaria SRE 40/2024, art. 6º). Conta conservadora: **sábado conta como dia útil** e só domingos e feriados de `payroll/holidays.ts` são pulados, até confirmar a regra da SEFAZ. A transmissão tenta assim que a SEFAZ responde, sem esperar o prazo. Alerta no PDV e no resumo do turno.
- **Cancelamento:** evento 110111, só para nota AUTORIZADA, em até 30 minutos, com motivo (mínimo de 15 caracteres do leiaute) e supervisor. Fora do prazo, D-F2-6.

### 7.4 A conta, o caixa e o turno

| Situação | O que acontece |
|---|---|
| Conta AGUARDANDO_NOTA | Não aceita item, desconto, pagamento nem estorno. Aparece em destaque na lista de contas e no turno |
| Entregar o caixa com conta aguardando nota | Bloqueado; um supervisor pode liberar com motivo (evento e auditoria) |
| Encerrar as vendas do turno | Bloqueado com conta aguardando nota, como hoje com conta aberta |
| Reenviar com o turno em conferência | Permitido (a conta já foi paga; só falta a nota) |
| Cancelar a nota em até 30 min | Numa única operação: evento 110111 autorizado → conta CANCELADA → pagamentos estornados → trilha. Se a SEFAZ recusar o cancelamento, nada muda no PDV |
| Cancelar com o caixa já entregue | Não estorna sozinho: registra ocorrência para quem confere ajustar a diferença |
| Cancelar a conta depois da nota | Só pelo cancelamento da nota (acima); o cancelamento comum de conta continua exigindo conta aberta e sem pagamento |

### 7.5 IBS/CBS e Simples Nacional

As fontes divergem e mudam rápido. O motor implementa as variantes e a escolha segue o CRT (P1):

| CRT | O que o motor informa | Situação das fontes (07/12/2026) |
|---|---|---|
| 3 (Normal) | Grupo `IBSCBS` em todo item, desde o primeiro dia | Rejeição 1115 vale em homologação desde 01/07/2026; produção "implementação futura" (NT 2025.002-RTC v1.60) |
| 1 ou 2 (Simples) | Conforme NT 2026.005: com regime regular de IBS/CBS, grupos `gIBSUF`, `gIBSMun`, `gCBS`; sem regime regular, `gTribSN` | NT 2026.005 v1.01 cita produção em 14/12/2026; fontes secundárias falam em obrigatoriedade em 04/01/2027. **Não confirmado em fonte oficial** |

Antes do PR (b), conferir no Portal Nacional da NF-e a versão vigente das NTs e do pacote de schemas (a auditoria registrou PL_010i v1.02). O pacote fica versionado no repositório, e a troca de versão é um PR próprio com regressão.

## 8. Segurança

### 8.1 Certificado

- Sobe pela tela de administração (`pdv-fiscal admin`), uma vez. O servidor valida a senha, extrai titular, CNPJ e validade, confere o CNPJ com o emitente e guarda **o PFX e a senha cifrados**.
- O PFX nunca é devolvido. Trocar o certificado = subir outro; o anterior fica inativo, sem exclusão.
- O PFX só é decifrado em memória no momento de assinar ou abrir a conexão mTLS.

### 8.2 Chave mestra

- `FISCAL_CHAVE_MESTRA` (32 bytes, base64) só no ambiente do servidor (Render / `.env` local). Nunca no repositório, nunca no navegador.
- Sem a variável, o módulo fiscal não liga e diz por quê.
- Cada valor cifrado guarda o identificador da chave (`keyId`) e usa o id da linha como dado associado da cifra: um valor copiado para outra linha não decifra. Trocar a chave é gradual: a nova cifra o que for gravado, e um script recifra o resto, com `pg_dump` antes.

### 8.3 Logs e telas

- Nenhum log grava XML completo, CPF, PFX, senha ou CSC. Erros da SEFAZ vão com `cStat` e `xMotivo`.
- A tela de notas mostra CPF só pelo final, como o #389.
- **O XML traz o CPF inteiro** (é o documento fiscal). Por isso baixar XML ou o zip exige `pdv-fiscal aprovar` e cada download fica na trilha; quem só tem `ver` abre o DANFE, que mostra o consumidor como a lei pede.

## 9. Telas

| Onde | O quê |
|---|---|
| Cadastros do PDV › **Fiscal** (admin) | Emitente, ambiente, certificado (subir, ver validade), CSC, série, taxa de serviço na nota, importação da tabela de tributos |
| Cadastros do PDV › Produtos | Aba "Fiscal" no produto, com sugestão pela categoria e selo "completo/incompleto"; filtro "sem cadastro fiscal" |
| Lançamento | Aviso no item sem cadastro fiscal (D-F2-7) |
| Fechamento | Estados: emitindo, autorizada (imprime), rejeitada (motivo em português e o que fazer), contingência (imprime com aviso) |
| **Notas fiscais** (nova aba em Turno do caixa) | Lista por dia/turno, estado, total; abrir DANFE, baixar XML, cancelar (até 30 min), reenviar pendente; lacunas; contingências e prazo |
| Exportação | Zip mensal de XML autorizados, cancelamentos e relatório de lacunas, para o contador |

### 9.1 Sem internet no restaurante (até a Fase 3)

O PDV não fecha conta sem servidor. É a decisão D-F2-10, com o contador. A Fase 3 resolve com o agente local.

## 10. Testes

| Camada | Como |
|---|---|
| Chave de acesso, DV, QR Code | Unitários com casos de referência do Manual de Orientação |
| Montagem | XML "dourado" por cenário: conta simples, desconto, acréscimo, taxa fora e dentro da nota, vários pagamentos, troco, CPF, CNPJ, CRT 1 e CRT 3 |
| Validação | Todo XML de teste passa no XSD oficial; um XML propositalmente errado tem que falhar |
| Assinatura | Assina com um certificado gerado no teste e confere a assinatura com outra biblioteca |
| SEFAZ | Servidor SOAP falso nos testes: autorizada, rejeitada, denegada, timeout, duplicidade (consulta acha a autorizada) |
| Integração | Banco `pdv_teste`: fechamento com nota; rejeição e reenvio; contingência e transmissão; duplicidade na transmissão (D-F2-11); cancelamento dentro do prazo com estorno dos pagamentos e esperado do caixa certo; cancelamento fora do prazo; lacuna; idempotência do fechar; recuperação de nota ENVIADA sem resposta; entrega do caixa bloqueada com conta aguardando nota; permissões 401/403 |
| Montagem (casos extras) | Taxa fora da nota paga em dinheiro, em cartão e misto (pagamentos − troco = valor da nota); item com modificadores; item de valor zero |
| Concorrência | Dois fechamentos ao mesmo tempo não pegam o mesmo número; nenhuma transação fica aberta durante a chamada à SEFAZ |
| Segurança | Nenhuma resposta da API contém PFX, senha, CSC ou CPF inteiro; logs sem XML |
| Homologação real | Só com o certificado e o CSC de homologação: no PR (c), 1 nota autorizada e 1 rejeitada de propósito; no PR (e), 1 cancelamento e 1 contingência transmitida |

## 11. Cinco PRs empilhados

1. **(a) Cadastros fiscais:** migrations, permissões, emitente, certificado, CSC, cadastro fiscal do produto, tabela de tributos, pagamentos prontos para a nota (§6.4) e telas de cadastro. **Não emite nada.**
2. **(b) Motor:** montar, chave, QR Code, assinar, validar com XSD oficial. Testes com XML dourado. **Sem rede.**
3. **(c) Emissão no fechamento:** cliente SEFAZ, os três passos do §7.3, estado AGUARDANDO_NOTA e regras do §7.4, rejeição e reenvio, recuperação, DANFE. Envio real à homologação **só quando o certificado e o CSC existirem**; antes disso, só com o servidor falso, e isso fica declarado.
4. **(d) Tela de notas:** lista, DANFE de novo, XML com permissão, reenviar pendente, lacunas.
5. **(e) Contingência, cancelamento e guarda:** contingência offline pelo servidor, transmissão, prazo e duplicidade, cancelamento em 30 min com estorno, ocorrências, exportação para o contador.

Cada PR: testes, revisão independente, validação no navegador local, `ROLLBACK.md`, **sem deploy**, e parar.

## 12. Checklist para ligar produção (nada disto nesta fase)

- [ ] P1, P2 e P3 definidos com o contador
- [ ] Cadastro fiscal completo em todos os produtos ativos
- [ ] Credenciamento, CSC de produção e certificado válido
- [ ] Notas de homologação conferidas pelo contador
- [ ] Plano pago do banco (R-F2-4) e do servidor (o plano gratuito dorme, R7)
- [ ] Procedimento sem internet aprovado (§9.1)
- [ ] `pg_dump` antes; migration em produção com sua autorização; `FISCAL_PRODUCAO_LIBERADA=1` com sua autorização

## 13. Riscos

| # | Risco | Mitigação |
|---|---|---|
| R-F2-1 | Norma muda durante a fase (cerca de 2 NTs por mês no fim de 2026) | Schemas versionados; conferir as NTs antes dos PRs (b) e (c); `docs/FISCAL_MANUTENCAO.md` com o que acompanhar |
| R-F2-2 | Duplicidade: a SEFAZ autoriza, mas a resposta não chega | Consulta pela chave antes de qualquer contingência ou reenvio |
| R-F2-3 | Contingência não transmitida no prazo | Transmissão automática, alerta no PDV e no resumo do turno, lista na tela de notas |
| R-F2-4 | XML de 5 anos no Postgres do plano gratuito | gzip (D-F2-9). Estimativa **a medir** no PR (c); se não couber, R2/S3 com a mesma cifra |
| R-F2-5 | Certificado vence sem aviso | Aviso 30 dias antes, no PDV e no resumo do turno |
| R-F2-6 | Chave mestra perdida = certificado e CSC ilegíveis | Guardar a chave fora do servidor também; o certificado pode ser subido de novo |
| R-F2-7 | Servidor do plano gratuito dorme e o fechamento demora | Já é R7 da auditoria; plano pago antes do uso real |
| R-F2-8 | Texto exato de regras (homologação, contingência no DANFE) só confirmado em fontes secundárias | Conferir no Manual de Orientação ao Contribuinte e no primeiro envio à homologação |
| R-F2-9 | Sem internet o salão não fecha conta até a Fase 3 | D-F2-10, com o contador |
| R-F2-10 | Conta presa em "aguardando nota" no fim do turno | Destaque na tela, reenvio com o turno em conferência, liberação supervisionada da entrega |
| R-F2-11 | Regras citadas de memória pela revisão (duplicidade 539, emissão atrasada 704, códigos de `tPag`/`tBand`) | Conferir no Manual de Orientação antes dos PRs (b) e (e); nenhum código entra sem a tabela oficial |

## 13A. Revisão independente deste plano

Feita por um revisor de arquitetura em 07/12/2026, lendo o plano, a auditoria e o código. Os achados altos e médios já estão incorporados acima:

| Achado | Onde ficou |
|---|---|
| Chamada à SEFAZ dentro da transação do fechamento perderia o número | §7.3 (três passos e recuperação) |
| Contingência com o mesmo número pode dar duplicidade | D-F2-11 (mantido o mesmo número, com o tratamento da duplicidade, a conferir no Manual) |
| Taxa fora da nota faz os pagamentos passarem do valor da nota | D-F2-5 e §10 |
| "Nota pendente" como booleano ao lado do status travaria turno e caixa | `AGUARDANDO_NOTA` (§6.3) e §7.4 |
| Cancelar a nota não estornava os pagamentos | D-F2-6 e §7.4 |
| Modificadores quebram `vProd = qCom × vUnCom` | §3 e §7.2 |
| Índice "uma nota ativa" mal definido; chave reescrita | §6.2 (`substituiNotaId`, índice só para notas vivas) |
| Reenvio depois de rejeição com `dhEmi` antigo | §7.3 |
| Credenciadora e bandeira não gravadas no lançamento | §3 e §6.4 (PR (a)) |
| Desvio da auditoria sobre o agente local sem registro | D-F2-2 e `FiscalEmissor` |
| XML e zip com CPF inteiro para quem só vê | §8.3 e §6.5 |
| Chave mestra sem versão nem vínculo à linha | §8.2 |
| Regime de bares e restaurantes na LC 214 | §5 (P1, a confirmar) |
| Prazo da contingência com o calendário da folha | §7.3 (conta conservadora) |
| PR (c) grande demais | §11 (cinco PRs) |
| Procedimento sem internet escondido no texto | D-F2-10 |

## 14. Mudanças fora do PDV (cada uma precisa de autorização)

| # | Onde | O quê |
|---|---|---|
| F1 | `backend/src/modules/fiscal/` | Módulo novo (não altera nada que existe) |
| F2 | `backend/package.json` | Pacotes novos: `xml-crypto` (≥ 6.0.1, corrige CVE-2025-29774/29775) e `xmllint-wasm`. Ambos MIT. Depois, aprovado pelo Eli em 07/12: `node-forge` (BSD-3/GPL-2, ≥ 1.3.2) para ler o PFX |
| F3 | Variáveis de ambiente | `FISCAL_CHAVE_MESTRA`, `FISCAL_PRODUCAO_LIBERADA` (local agora; Render só no deploy) |
| F4 | `security/menu-permissions.ts` | Rotas `/pdv/fiscal/*` com `pdv-fiscal` |
| F5 | `payroll/holidays.ts` | **Só leitura** (prazo da contingência) |
| F6 | Frontend `api/client.ts` | Download do XML e do zip |

## 15. Autorizações pedidas

1. Decisões D-F2-1 a D-F2-11 (ou as suas, se diferentes). D-F2-10 depende do contador.
2. Migrations `..._pdv_fiscal_enums` e `..._pdv_fiscal` **no banco local**.
3. Mudanças F1 a F6.
4. Começar pelo PR (a).

O envio real à homologação (PR (c)) depende do certificado e do CSC de homologação. Produção continua exigindo autorização própria e o checklist do §12.

## Fontes

As da auditoria (§6.1), mais, para pontos novos deste plano (fontes secundárias, a confirmar no Manual de Orientação):

- Rejeição 373 em homologação: [Oobj](https://oobj.com.br/bc/rejeicao-373-como-resolver/)
- Contingência offline (tpEmis 9, mesma série, nova chave): [nfe.io](https://nfe.io/docs/documentacao/nota-fiscal-consumidor/integracao-api/contingencia-offline-nfce/), [SEFAZ-PE](https://www.sefaz.pe.gov.br/Servicos/Nota-Fiscal-de-Consumidor-Eletronica/Paginas/contingencia.aspx)
- Teto de R$ 200.000 da NFC-e: [Ajuste SINIEF 19/16](https://www.normaslegais.com.br/legislacao/ajuste-sinief-19-2016.htm)
- Simples Nacional e IBS/CBS (NT 2026.005): [Inventti](https://inventti.com.br/?p=25412), [Bling](https://ajuda.bling.com.br/hc/pt-br/articles/35704385019031-Quem-pode-emitir-notas-fiscais-com-a-Reforma-Tribut%C3%A1ria)
