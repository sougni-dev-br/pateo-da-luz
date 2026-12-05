import type { Indicadores, IndicadoresDeEventos } from "../../../api/reservationIndicators";
import { ETAPAS_DO_EVENTO } from "../../../api/reservations";
import { Alert, KpiCard, Money } from "../../../design-system";
import { ETAPA } from "../eventos/formato";
import { ROTULO_DO_MOTIVO_DE_PERDA } from "../formato";
import { ListaDeTotais } from "./ListaDeTotais";
import { nomeDoMes } from "./periodo";
import { emPercentual, quantos } from "./ResumoDoPeriodo";

export function EventosDoPeriodo({ dados }: { dados: Indicadores }) {
  return (
    <section className="in-eventos" aria-label="Eventos do período">
      <h2 className="in-secao">Eventos</h2>
      {dados.events
        ? <Eventos eventos={dados.events} comValores={dados.canSeeValues} />
        : <Alert tone="info">Os indicadores de eventos não aparecem: sem permissão para ver eventos.</Alert>}
    </section>
  );
}

function Eventos({ eventos, comValores }: { eventos: IndicadoresDeEventos; comValores: boolean }) {
  const { conversion, byStatus, lostByReason, contractedByMonth } = eventos;
  if (ETAPAS_DO_EVENTO.every((etapa) => byStatus[etapa] === 0)) return <p className="rs-vazio">Nenhum evento com orçamento no período.</p>;
  return (
    <>
      <div className="in-kpis">
        <KpiCard label="Conversão de orçamentos" value={emPercentual(conversion.rate)}
          sub={`${quantos(conversion.approvedOrBeyond, "aprovado ou além", "aprovados ou além")} · ${quantos(conversion.lost, "perdido", "perdidos")} · ${conversion.open} em aberto`} />
      </div>
      <div className="in-colunas">
        <ListaDeTotais titulo="Eventos por etapa" linhas={ETAPAS_DO_EVENTO.map((etapa) => ({ nome: ETAPA[etapa].rotulo, total: byStatus[etapa] }))} />
        {lostByReason.length > 0 && (
          <ListaDeTotais titulo="Motivos de perda" linhas={lostByReason.map((m) => ({ nome: ROTULO_DO_MOTIVO_DE_PERDA[m.reason], total: m.events }))} />
        )}
      </div>
      <Receita meses={contractedByMonth} comValores={comValores} />
    </>
  );
}

function Receita({ meses, comValores }: { meses: IndicadoresDeEventos["contractedByMonth"]; comValores: boolean }) {
  const titulo = comValores ? "Receita contratada por mês" : "Eventos contratados por mês";
  return (
    <section className="in-bloco" aria-label={titulo}>
      <h2 className="in-titulo">{titulo}</h2>
      <p className="rs-sub">Contrato assinado ou realizado, pela data do evento. Não entra no financeiro.</p>
      {!comValores && <p className="rs-sub">Valores ocultos: sem permissão para ver os valores de eventos.</p>}
      {meses.length === 0 ? <p className="rs-vazio">Nenhum evento contratado no período.</p> : (
        <ul className="in-meses">
          {meses.map((m) => (
            <li key={m.month}>
              <strong>{nomeDoMes(m.month)}</strong>
              <span>{quantos(m.events, "evento", "eventos")}{m.withoutValue ? ` · ${m.withoutValue} sem valor` : ""}</span>
              {comValores && <Money value={m.revenue} />}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
