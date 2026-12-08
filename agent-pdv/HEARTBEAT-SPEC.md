# Especificação: endpoint de heartbeat do Agente PDV

Backend: `pateo-backend` (Render). Consumidor: agente `PateoAgentSync` na PDVTOUCH.
Objetivo: o ERP saber se o sync com o Agile PDV está rodando e avisar quando parar.

## Endpoint

`POST /integrations/agile/heartbeat`

**Autenticação:** header `X-Agile-Token` com o mesmo valor de `AGILE_INGEST_TOKEN` já usado em `/integrations/agile/sync`. Token ausente/inválido → `401`.

**Content-Type:** `application/json`

### Corpo

| Campo | Tipo | Obrigatório | Descrição |
|---|---|---|---|
| `status` | `"ok"` \| `"erro"` | sim | Resultado da execução do agente |
| `mensagem` | string \| null | não | Mensagem de erro (até 500 caracteres) quando `status = "erro"` |
| `periodoInicio` | string `YYYY-MM-DD` | sim | Início do período sincronizado |
| `periodoFim` | string `YYYY-MM-DD` | sim | Fim do período sincronizado |
| `batchId` | string \| null | não | `batchId` devolvido por `/integrations/agile/sync` (só em `ok`) |
| `diasImportados` | number \| null | não | Idem |
| `totalBruto` | number \| null | não | Idem |
| `duracaoMs` | number | sim | Duração da execução |
| `agenteVersion` | string \| null | não | Versão do agente (`package.json`) |
| `agenteHost` | string | sim | Nome da máquina (`PDVTOUCH`); chave do registro |
| `ocorridoEm` | string ISO 8601 UTC | sim | Momento em que a execução terminou, segundo o relógio do agente |

Exemplo:

```json
{
  "status": "ok",
  "mensagem": null,
  "periodoInicio": "2026-10-09",
  "periodoFim": "2026-10-13",
  "batchId": "27496fcb-0366-4eea-b564-3ad5ac5fe883",
  "diasImportados": 5,
  "totalBruto": 41230.5,
  "duracaoMs": 5800,
  "agenteVersion": "1.0.0",
  "agenteHost": "PDVTOUCH",
  "ocorridoEm": "2026-10-13T22:00:08.000Z"
}
```

### Respostas

| Status | Quando | Corpo |
|---|---|---|
| `200` | Registrado | `{ "recebidoEm": "<ISO>" }` |
| `400`/`422` | Corpo inválido (campo obrigatório ausente, `status` fora do enum) | `{ "erro": "..." }` |
| `401` | Token inválido | — |

O agente faz **uma tentativa**, timeout de 15 s, e ignora qualquer falha. Por isso o endpoint deve ser rápido e não depender de processamento pesado.

## Armazenamento

Tabela (ou documento) `AgentHeartbeat`, **uma linha por `agenteHost`**, atualizada por upsert:

- `agenteHost` (chave), `sourcePlatform = "AGILE_PDV"`
- `ultimoStatus`, `ultimaMensagem`, `ultimoHeartbeatEm` (= hora de recebimento no servidor, não `ocorridoEm`)
- `ultimoOkEm` (atualizado só quando `status = "ok"`), `ultimoOkBatchId`, `ultimoOkPeriodoFim`
- `agenteVersion`
- Opcional: histórico dos últimos ~30 dias para diagnóstico.

Use a hora do servidor para as regras de atraso; o relógio da PDV pode estar errado.

## Regras de aviso no ERP

O agente roda no logon, às 16:00 e às 22:00, então o intervalo normal entre execuções é de até ~18 h (22:00 → 16:00 do dia seguinte, se a máquina estiver ligada).

| Condição | Severidade | Mensagem sugerida |
|---|---|---|
| `ultimoStatus = "erro"` | Alerta | "Último sync do PDV falhou: {ultimaMensagem}" |
| `agora − ultimoOkEm > 26 h` | Alerta | "PDV sem sincronizar há {n} h (último OK em {data})" |
| `agora − ultimoOkEm > 48 h` | Crítico | Mesma mensagem, destaque máximo |
| Nenhum heartbeat registrado ainda | Informativo | "Aguardando primeiro heartbeat do PDV" |

Exibir no ERP (por exemplo, no topo do painel de faturamento ou em Integrações): estado, horário do último OK e período coberto. Se houver canal de notificação no backend, disparar uma vez ao entrar em alerta, sem repetir a cada consulta.

## Observações

- Enquanto o endpoint não existir, o agente recebe `404` e registra `Heartbeat: backend não aceitou` no log. O sync não é afetado.
- O agente também grava o mesmo conteúdo em `C:\PateoAgent\status.json` a cada execução.
- Se o PC ficar desligado, não haverá heartbeat nenhum: por isso a regra se baseia em `ultimoOkEm` antigo, e não só em `ultimoStatus = "erro"`.
- Dado que o sync é idempotente e repete 5 dias, heartbeat duplicado ou fora de ordem é inofensivo; ignore registros com `ocorridoEm` anterior ao já guardado ao atualizar `ultimoOkEm`.
