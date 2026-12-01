import type { AgileSyncStatus } from "../../api/client";
import { Alert } from "../../design-system";
import { formatDate } from "../../utils/format";

const AGENT_ALERT_TONE = { info: "info", alerta: "warning", critico: "error" } as const;
const MS_POR_DIA = 1000 * 60 * 60 * 24;
const DIAS_LISTADOS = 8;

type Props = {
  status: AgileSyncStatus | null;
  temDados: boolean;
  diasSemDado: string[];
  now: Date;
};

/**
 * Saúde da integração com o PDV. Tudo em ordem vira uma linha discreta; atraso, erro
 * e dias faltando viram Alert. Os alertas do agente (limites de 26 h / 48 h) vêm prontos
 * do servidor, calculados com a hora dele (o relógio da PDV pode estar errado).
 */
export function StatusDoAgente({ status, temDados, diasSemDado, now }: Props) {
  const agente = status?.agente;
  return (
    <div className="fatsalao-status" aria-live="polite">
      <AvisoDaSincronizacao status={status} temDados={temDados} now={now} />
      {agente?.alertas.map((alerta) => (
        <Alert key={alerta.mensagem} tone={AGENT_ALERT_TONE[alerta.nivel]}>
          {alerta.mensagem}
        </Alert>
      ))}
      {diasSemDado.length > 0 && <AvisoDiasSemDado dias={diasSemDado} />}
      <LinhaDeEstado status={status} />
    </div>
  );
}

function AvisoDaSincronizacao({ status, temDados, now }: { status: AgileSyncStatus | null; temDados: boolean; now: Date }) {
  if (!status?.ultimaSyncEm) {
    return temDados ? (
      <Alert tone="info">Status da sincronização indisponível agora. Os números abaixo vêm direto do faturamento.</Alert>
    ) : (
      <Alert tone="error">Nenhuma sincronização registrada ainda. O agente precisa rodar ao menos uma vez na PDVTOUCH.</Alert>
    );
  }
  const ultima = new Date(status.ultimaSyncEm);
  const dias = Math.floor((now.getTime() - ultima.getTime()) / MS_POR_DIA);
  if (dias <= 1) return null;
  const quando = ultima.toLocaleString("pt-BR");
  if (dias === 2) {
    return <Alert tone="warning">Última sincronização há {dias} dias ({quando}). Confira se a PDVTOUCH está ligando normalmente.</Alert>;
  }
  return <Alert tone="error">Última sincronização há {dias} dias ({quando}). O agente pode estar com problema: verificar a PDVTOUCH.</Alert>;
}

function AvisoDiasSemDado({ dias }: { dias: string[] }) {
  const listados = dias.slice(0, DIAS_LISTADOS).map(formatDate).join(", ");
  const resto = dias.length > DIAS_LISTADOS ? ` e mais ${dias.length - DIAS_LISTADOS}` : "";
  return (
    <Alert tone="warning">
      <strong>{dias.length === 1 ? "1 dia sem dado" : `${dias.length} dias sem dado`}</strong> no período: {listados}
      {resto}. Provavelmente o agente não sincronizou esses dias. Para rodar à mão na PDVTOUCH:{" "}
      <code>node C:\PateoAgent\src\sync.js --data={dias[0]}</code>
    </Alert>
  );
}

function LinhaDeEstado({ status }: { status: AgileSyncStatus | null }) {
  if (!status?.ultimaSyncEm) return null;
  const agente = status.agente;
  const partes = [
    `Última sincronização ${new Date(status.ultimaSyncEm).toLocaleString("pt-BR")}`,
    `${status.diasImportadosUltimoBatch} dia(s) no último lote`,
    `${status.totalRegistrosSalaoAgile} dias no total`
  ];
  if (agente?.ultimoOkPeriodoFim) partes.push(`dados até ${formatDate(agente.ultimoOkPeriodoFim)}`);
  return <p className="fatsalao-nota">{partes.join(" · ")}</p>;
}
