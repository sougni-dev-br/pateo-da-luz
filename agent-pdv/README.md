# Pateo Agent PDV

Agente local que roda na máquina **PDVTOUCH** (onde está instalado o Agile PDV) e sincroniza o faturamento do salão com o ERP Pateo da Luz.

## Versão versionada = versão da máquina (0.3.0)

Até 07/12/2026 este diretório estava mais antigo que o agente instalado (0.1.0 × 0.3.0): não mandava `modo_venda`, `hora`, `func_*`, `desconto` nem heartbeat. **Reinstalar aquela versão faria vendas de viagem/balcão/delivery entrarem no Salão** (o backend trata `modo_venda` ausente como mesa), repetindo a dupla contagem de abril/maio de 2026.

Em 07/12/2026 o código foi copiado da PDVTOUCH (só leitura, SHA-256 conferido arquivo a arquivo). Conteúdo idêntico ao da máquina, com quebra de linha LF:

| Arquivo | SHA-256 (8 primeiros) |
|---|---|
| `package.json` | `FD1B76DC` |
| `HEARTBEAT-SPEC.md` | `5EB6E3A5` |
| `src/agile-client.js` | `3D0249CD` |
| `src/backend-client.js` | `04325075` |
| `src/backfill.js` | `528502FD` |
| `src/config.js` | `73430C47` |
| `src/csv-parser.js` | `AAE4DF43` |
| `src/logger.js` | `6AF000ED` |
| `src/sync-core.js` | `4563D04F` |
| `src/sync.js` | `3B8A2097` |

**Única diferença proposital:** `src/sonda-historico.js`. Na máquina ele traz números reais de faturamento no código; aqui eles saem do código e são lidos de `C:\PateoAgent\referencia-sonda.json` (fora do git). Sem esse arquivo a sonda roda igual, só não compara.

Ficam **fora** do repositório: `config.json` (senha do AgileReport e token), cópias `config.json.bak*`, `status.json` (estado da última execução), `referencia-sonda.json` e `logs/`. Também não foi versionado o `habilitar-autologon.ps1` que existe na máquina.

**Garantia:** `backend/src/modules/integrations/agile/__tests__/agent-pdv-contrato.test.ts` roda o `csv-parser.js` daqui contra o schema do backend e quebra se o agente deixar de mandar `modo_venda`.

**Regra:** toda mudança no agente nasce aqui, com teste, e só é instalada na PDVTOUCH com autorização. Antes de instalar, conferir os SHA-256 do que está na máquina contra a tabela acima.

## Como funciona

A Tarefa Agendada `PateoAgentSync` dispara em **três momentos**:

1. **Ao fazer logon** — recupera dias que ficaram para trás quando a máquina esteve desligada.
2. **Diariamente às 16:00** — meio da tarde, garante que o dia do almoço já esteja no ERP.
3. **Diariamente às 22:00** — fim do jantar, garante o dia corrente completo.

Cada execução sincroniza os **últimos 5 dias** (não só D-1). O backend é idempotente (deduplica automaticamente), então rodar múltiplas vezes é seguro e faz o sistema convergir mesmo com falhas intermitentes.

Em ambos os casos o agente:

- Loga no **AgileReport** local (`http://localhost:8091`), baixa os 3 CSVs (Faturamento, Meios de pagamento, Venda de produtos).
- Parseia (UTF-16 LE → JSON), envia para o backend em `POST /integrations/agile/sync` autenticado por `X-Agile-Token`.
- Backend agrega por dia + turno e faz upsert em `RevenueEntry` (`channel="Salão"`, `sourcePlatform="AGILE_PDV"`).
- Log local em `C:\PateoAgent\logs\sync-YYYY-MM-DD.log`.

Se houver falha (rede, backend offline), o agente tenta novamente até 4x com 15 min de intervalo. Se a máquina estiver desligada às 22:00 e no dia seguinte, o próximo logon pega os dias faltantes.

## Requisitos na PDVTOUCH

- Windows 10/11
- Node.js 20+ ([nodejs.org](https://nodejs.org))
- AgileReport rodando em `http://localhost:8091` (padrão do Agile PDV Touch)
- Conexão de internet estável

## Instalação (via TeamViewer no PDV)

1. **Copiar a pasta `agent-pdv/`** para o PDV (ex.: via TeamViewer file transfer para `C:\Users\...\Downloads\agent-pdv\`).
2. Abrir **PowerShell como Administrador** e rodar:
   ```powershell
   cd C:\Users\...\Downloads\agent-pdv
   .\install.ps1
   ```
   O script:
   - Cria `C:\PateoAgent\` com `src/`, `config.json` (template), `logs/`
   - Registra a Tarefa Agendada `PateoAgentSync`
3. **Editar `C:\PateoAgent\config.json`** com os valores reais:
   ```json
   {
     "agileReport": {
       "baseUrl": "http://localhost:8091",
       "usuario": "SISTEMA",
       "senha": "<senha do AgileReport aqui>"
     },
     "backend": {
       "baseUrl": "https://pateo-backend-timb.onrender.com",
       "ingestToken": "<token vindo do painel Render aqui>"
     },
     "sync": {
       "retryMaxAttempts": 4,
       "retryDelayMs": 900000
     }
   }
   ```
4. **Rodar backfill** (uma vez, para trazer 6 meses de histórico):
   ```powershell
   node C:\PateoAgent\src\backfill.js --meses=6
   ```
5. **Testar sync manual** (opcional):
   ```powershell
   node C:\PateoAgent\src\sync.js
   ```
6. **Reiniciar / fazer logout+login** — o Agendador vai disparar automaticamente.

## Debug

- **Logs por dia:** `C:\PateoAgent\logs\sync-YYYY-MM-DD.log`
- **Forçar um dia específico:** `node C:\PateoAgent\src\sync.js --data=2026-07-05`
- **Backfill de intervalo custom:** `node C:\PateoAgent\src\backfill.js --inicio=2026-01-01 --fim=2026-01-31`
- **Ver status da tarefa:** `Get-ScheduledTask -TaskName PateoAgentSync | Get-ScheduledTaskInfo`
- **Rodar tarefa manualmente:** `Start-ScheduledTask -TaskName PateoAgentSync`

## Segurança

- `config.json` contém segredos (senha AgileReport + token backend). Não é commitado no git.
- Token gerado uma vez no painel do Render (variável `AGILE_INGEST_TOKEN`) e replicado aqui.
- A tarefa roda com privilégios de admin apenas pra ler o AgileReport local; não abre porta nenhuma.

## Estrutura

```
agent-pdv/
├── README.md           # este arquivo
├── install.ps1         # instalador Windows
├── package.json        # metadata (zero deps runtime)
├── config.example.json # template de config
└── src/
    ├── config.js       # loader de config com validação
    ├── logger.js       # log rotativo por dia
    ├── agile-client.js # login + download CSVs do AgileReport
    ├── csv-parser.js   # UTF-16 → objetos JSON
    ├── backend-client.js # POST /integrations/agile/sync com retry
    ├── sync-core.js    # orquestrador reutilizado por sync/backfill
    ├── sync.js         # entry: D-1 (ao logon) ou D corrente (22:00)
    ├── backfill.js     # entry: N meses (one-off)
    └── sonda-historico.js # leitura do histórico do AgileReport, sem gravar nada
```

Heartbeat: ver `HEARTBEAT-SPEC.md`. Cada execução grava `status.json` local e avisa o backend em `POST /integrations/agile/heartbeat`, com `agenteVersion` (o `version` do `package.json`) e `agenteHost`.
