# PDV — fase A3: o servidor da loja

Data: 09/12/2026 · Só documento: sem código, migration ou deploy. Exemplos fictícios.
Base: `docs/PDV_ARQUITETURA_LOCAL_PLANO.md` (aprovado em 07/12, D-A1..D-A8). As fases A1 e A2 estão escritas, sem merge e sem deploy.

## 1. O que a A3 entrega

Um computador na loja que roda o PDV sozinho: servidor, telas, banco próprio, impressoras e certificado fiscal. Caixa, tablet e celular falam com ele pela rede local. Sem internet a loja continua vendendo e a nota sai em contingência.

**Não entrega:** cópia na nuvem, painel de fora, cadastro vindo da nuvem (tudo isso é a A4) e a ida à produção (A5). **Um servidor só com a A3 não vai à produção:** o backup ficaria dentro da própria loja.

## 2. O que existe hoje, conferido no código em 09/12

| Ponto | Situação |
|---|---|
| Banco vazio | As 262 migrations aplicam num PostgreSQL vazio, sem erro (testado hoje): 249 tabelas, a maioria do ERP e vazias na loja. **Não nasce ninguém:** 0 pessoas, 0 papéis, 0 terminais |
| Ponte com o ERP | `pdv/erp/ponte-vazia.ts` já existe. Mas `ponte.ts` importa `ponte-erp.ts` direto, e por ele vêm o login do ERP, os avisos e o WhatsApp. Um programa da loja montado hoje levaria esse código junto |
| Telas sem o ERP | `/pdv-terminal` faz venda, turno, caixa, cadastros e fiscal. Não faz: cancelar NFC-e (nem por substituição), registrar ocorrência fiscal, baixar XML e exportar o mês. A rastreabilidade já existe no servidor da gestão; só a tela a esconde |
| Certificado | Desde o #410, certificado, senha e CSC podem ser enviados pela gestão de qualquer aparelho pareado. A arquitetura aprovada diz "só pela tela local do servidor" |
| SEFAZ | A conexão só confia nas raízes ICP-Brasil se `FISCAL_SEFAZ_CA_ARQUIVO` apontar para o arquivo delas |
| Servidor | Não há ponto de entrada só do PDV, e o backend não serve as telas |
| HTTPS | Obrigatório, não opcional: as telas usam `crypto.randomUUID`, que o navegador só libera em conexão segura. Em `http://` num IP da rede, a venda quebra |
| IP de quem chama | `ipDoAparelho` confia no último `X-Forwarded-For`. Isso é certo atrás do proxy do Render. **Sem proxy, o próprio aparelho escreve esse cabeçalho** e escapa do limite de tentativas por endereço |
| Impressão | O servidor imprime só a comanda de produção (térmica de rede). Pré-conta e cupom fiscal saem pela impressão do navegador |
| PIN | bcrypt, sem segredo fora do banco. O risco R-A3b da arquitetura previa um |

## 3. Desenho

```
 Caixa / tablet / celular ── HTTPS na rede local ──► SERVIDOR DA LOJA
                                                     ├─ programa "PDV loja" (telas + /api/pdv-aparelho)
                                                     ├─ PostgreSQL (só atende a própria máquina)
                                                     ├─ NFC-e: assina e transmite ──► SEFAZ-SP
                                                     └─ térmicas na rede (ESC/POS)
```

### 3.1 Programa da loja

- Entrada própria (`src/loja.ts`): monta só `/api/pdv-aparelho`, `/api/health` e as telas. Sem `/pdv` (login do ERP), `/auth` ou qualquer rota do ERP.
- O próprio programa atende o HTTPS, **sem proxy na frente** (com um, toda conexão pareceria vir da própria máquina). Até o PR (g) ele só escuta em `127.0.0.1`.
- Liga só duas rotinas: recuperação e contingência das notas, e fila de impressão.
- A ponte se inverte: `ponte.ts` deixa de importar `ponte-erp`; quem o registra é a entrada do ERP. **Sem registro, `ponte()` dá erro** (nunca cai calada na ponte vazia). Um teste sobe o `app.ts` do ERP e confere `temErp`; outro confere que o pacote da loja não contém `security/`, `avisos/`, `notifications/` nem `ponte-erp`.
- Certificado, senha, CSC e emitente só aceitam conexão da própria máquina (loopback).
- Empacotado com só o que a entrada alcança, mais o XSD, o validador de XML e o motor do Prisma. Node com versão fixa (a mesma do ERP).
- Ambiente fixado pelo instalador: `TZ=UTC`, `NODE_ENV=production`, `PDV_IMPRESSAO_REDE=1`, chave mestra própria da loja, e `FISCAL_SEFAZ_CA_ARQUIVO` com o arquivo das raízes ICP-Brasil, que vai no pacote. `FISCAL_PRODUCAO_LIBERADA` fica ausente até a A5.
- Telas: um build só do PDV, com a tela do aparelho na raiz. O ERP não vai junto.

### 3.2 Primeira instalação

Um comando, rodado uma vez no próprio servidor:

1. cria os papéis e permissões padrão do PDV (hoje eles saem de um script que lê os perfis do ERP);
2. cria o primeiro gestor e mostra um código para ele cadastrar a própria senha;
3. cria o terminal do caixa, o ponto de caixa e um código de pareamento.

Recusa rodar se já houver gestor. Os códigos aparecem na tela, valem uma vez e vencem em 10 minutos, como os de hoje. O comando pede **dois gestores**. Para o caso de PIN esquecido, bloqueio ou saída do gestor, há um comando de emergência, só para o administrador do Windows, que gera código para um gestor existente e fica na trilha.

**Cadastros na A3:** a loja começa vazia e o cadastro feito nela serve para conferência e é **descartável**. A carga de verdade vem da nuvem na A4, que é a dona do cadastro (D-A4); assim não há o que juntar depois.

### 3.3 O que falta no aparelho

- **Cancelamento (110111 e 110112) e ocorrência fiscal:** no Caixa, pela pessoa identificada, com a mesma regra do ERP: `pdv-fiscal` aprovar e a senha de **outra** pessoa. Não passam pela gestão, que exige administrar cadastros e deixaria o supervisor de caixa sem cancelar dentro dos 30 minutos.
- **Rastreabilidade:** a tela da gestão passa a mostrá-la.
- **XML e exportação do mês:** ficam para a A4. Trazem CPF inteiro, o aparelho é compartilhado, e é pela nuvem que o contador vai buscá-los.

### 3.4 Impressão pelo servidor

Pré-conta e DANFE NFC-e (com QR Code e a mensagem de contingência) saem em ESC/POS na térmica do caixa, pedidas de qualquer aparelho. Reaproveita a fila, a trava contra impressão em dobro e o limite de endereços e portas da comanda de produção. A impressão do navegador continua como reserva.

### 3.5 HTTPS e nome na rede

- Um subdomínio nosso (ex.: `loja1.<domínio do PDV>`) com certificado público, emitido por validação de DNS.
- **Correção ao plano de arquitetura:** só apontar o nome público para o IP da loja não basta. **Sem internet o aparelho não resolve o nome, e a loja para.** O roteador precisa de um registro DNS fixo para o nome, além do registro público.
- O registro no roteador também não basta sozinho: aparelho com "DNS privado" ou DNS seguro ignora o roteador, e alguns roteadores bloqueiam nome público que aponta para IP privado. Os aparelhos da loja precisam desse ajuste desligado, o roteador precisa da exceção, e o teste de "internet desligada" é feito em cada tipo de aparelho.
- Renovação automática já na A3 (o certificado vence em 90 dias e derrubaria todos os aparelhos de uma vez), com uma credencial que **só altera o registro de validação daquele nome**. A senha do domínio não fica na loja. A tela avisa se a renovação falhar.
- IP do servidor reservado no roteador. Rede dos clientes separada da rede do PDV.

### 3.6 Proteções

| Risco | Medida |
|---|---|
| Máquina roubada | Disco cifrado obrigatório. Chave mestra e segredo do PIN em arquivo legível só pelo serviço |
| Dump vazado | Segredo da loja misturado ao PIN antes do bcrypt, com marca de versão no hash |
| Disco morre | **Toda** nota autorizada e todo XML de contingência vão, na hora, também para um segundo meio (outro disco ou pendrive). Sem isso, as notas autorizadas depois do último backup se perdem sem como remontar a chave |
| Restauração | Nesta ordem: reimportar o segundo meio; próximo número = maior número real mais 1.000; transmitir as contingências; só então abrir. O salto vira `FiscalLacuna` |
| Relógio errado | Sincronização de horário ligada no instalador; emissão bloqueada se o relógio divergir mais de 5 minutos da última resposta da SEFAZ |
| Perda de dados | `pg_dump` diário e antes de atualizar, copiado para o segundo meio |
| Acesso indevido | PostgreSQL só local; firewall abre só o HTTPS para a rede do PDV; nada publicado para a internet |
| Limite por endereço burlado | Sem proxy, vale o endereço da conexão; `X-Forwarded-For` é ignorado |

### 3.7 Instalar e atualizar

Roteiro automatizado (PostgreSQL, programa como serviço que sobe com a máquina, firewall, tarefa de backup). Atualizar só com o turno fechado: `pg_dump`, troca do programa, migrations, conferência de saúde. Se falhar, volta o programa anterior e o dump.

### 3.8 Um emissor por loja

A loja usa **série própria desde a A3, também em homologação**: o emitente nasce com a série 1, e nuvem e loja emitindo a mesma série com o mesmo CNPJ dão duplicidade. A nuvem recusa a série da loja. No dia em que ela passar a emitir em produção (A5), a emissão na nuvem para aquela loja é desligada. Duas máquinas emitindo para a mesma loja é erro que o roteiro da A5 precisa impedir.

## 4. PRs pequenos e empilhados

| PR | Entrega | Precisa de máquina? |
|---|---|---|
| (a) | Ponte invertida, entrada da loja, endereço sem proxy, certificado só por loopback, teste de fronteira | Não |
| (b) | Build das telas da loja, servidas pelo programa | Não |
| (c) | Primeira instalação e comando de emergência (§3.2) | Não |
| (d) | Cancelamento e ocorrência no Caixa do aparelho; rastreabilidade na gestão | Não |
| (e) | Pré-conta e cupom fiscal pela térmica | Térmica para conferir |
| (f) | Segredo do PIN, segundo meio, relógio, backup e restauração | Não |
| (g) | Instalador, HTTPS, serviço e atualização, com **uma emissão real em homologação na configuração exata da loja** | **Sim** (mini-PC e roteador) |

Cada um: testes primeiro, revisão independente, conferência local, como desfazer na descrição do PR, PR sem deploy.
A conferência de (a) a (c) é um teste de ponta a ponta num banco vazio: migrar, instalar, parear, vender, emitir na SEFAZ simulada e fechar o turno. Ele roda fora do modo de produção, que recusa a simulada; por isso a conferência real é a do (g).

## 5. Riscos

| Risco | O que fazer |
|---|---|
| Roteador não permite DNS fixo | Conferir o modelo antes; alternativa é trocar o roteador ou o servidor responder o DNS |
| Térmica do caixa não imprime o QR em ESC/POS | Testar o modelo real antes do (e); a impressão do navegador continua |
| Atualização do Windows reinicia no serviço | Horário ativo e política de atualização no instalador |
| Banco com as tabelas do ERP, vazias | Aceito no piloto (D-A3-2). Antes de vender a terceiros, separar o schema |
| A linha de PRs continua sem entrar na `main` | Cada fase empilhada aumenta o custo da junção. Vale decidir quando A1 e A2 entram |

## 6. Decisões para o Eli (recomendação em negrito)

| # | Decisão | Opções |
|---|---|---|
| D-A3-1 | Sistema do mini-PC | **(a) Windows 11 Pro** (disco cifrado sem digitar senha ao ligar, acesso por TeamViewer que você já usa); (b) Linux (mais estável como aparelho, sem custo de licença, suporte mais difícil) |
| D-A3-2 | Banco | **(a) as mesmas migrations, com as tabelas do ERP vazias**; (b) schema só do PDV já agora |
| D-A3-3 | Certificado HTTPS | **(a) público, com nome nosso e DNS no roteador**; (b) autoridade própria, instalada em cada celular |
| D-A3-4 | Cancelar sem ERP | **(a) no Caixa do aparelho, com a regra do ERP e PIN de outra pessoa**; (b) só na gestão do aparelho |
| D-A3-5 | Térmica do cupom | **(a) na rede, como as de produção**; (b) USB no servidor |
| D-A3-6 | Instalador | **(a) roteiro automatizado, para o piloto**; (b) pacote `.msi` já (necessário só para vender a terceiros) |
| D-A3-7 | Quando começar | **(a) PRs (a) a (d) agora, que não pedem equipamento**; (b) esperar a compra |

## 7. O que depende de você ou de terceiros

- **Orçamento e suporte (D-A9, ainda em aberto):** mini-PC, nobreak, segundo disco, térmica de rede, internet reserva e a **máquina reserva** aprovada na D-A8. Bloqueia o (g) e o piloto.
- Modelo do roteador e da térmica que a loja tem hoje.
- Domínio a usar no nome da loja.
- **Contador:** série própria para a loja e as perguntas que seguem abertas (contingência na queda de internet; P-CP).
- Certificado A1 e CSC de homologação, para a conferência real.

## 8. Autorizações pedidas agora

Começar. O PR (f) deve precisar de uma migration pequena (motivo de lacuna "restauração"), com autorização pedida na hora; os demais não preveem nenhuma. Nada de deploy.
