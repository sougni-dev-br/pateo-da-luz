// Reservas → Agenda → Indicadores: comparecimento, consumo, quebras e eventos de um período.
import { useCallback } from "react";
import { useSearchParams } from "react-router-dom";

import { getIndicadores, type Indicadores as Dados } from "../../../api/reservationIndicators";
import { STATUS_DA_RESERVA } from "../../../api/reservations";
import { Alert, Button } from "../../../design-system";
import { hojeLocalIso } from "../../../lib/datas";
import { CampoDeDia } from "../CampoDeDia";
import { FalhaDeCarga } from "../FalhaDeCarga";
import { ROTULO_DO_CANAL, SITUACAO } from "../formato";
import { useCarga } from "../useCarga";
import { EventosDoPeriodo } from "./EventosDoPeriodo";
import { ListaDeTotais } from "./ListaDeTotais";
import { atalhosDePeriodo, lerPeriodo, nomeDoMes, problemaDoPeriodo, type Periodo } from "./periodo";
import { ResumoDoPeriodo } from "./ResumoDoPeriodo";
import { TabelaDeContagens } from "./TabelaDeContagens";
import "./indicadores.css";

export function Indicadores() {
  const [params, setParams] = useSearchParams();
  const hoje = hojeLocalIso();
  const periodo = lerPeriodo(params, hoje);
  const mudar = (parte: Partial<Periodo>) => {
    const novos = new URLSearchParams(params);
    for (const [chave, valor] of Object.entries({ ...periodo, ...parte })) novos.set(chave, valor);
    setParams(novos, { replace: true });
  };
  const problema = problemaDoPeriodo(periodo);
  const atalhos = atalhosDePeriodo(hoje);
  // Em dezembro "Este ano" e "Últimos 12 meses" são o mesmo período: marca só o primeiro.
  const marcado = atalhos.find((a) => a.de === periodo.de && a.ate === periodo.ate)?.rotulo;
  return (
    <>
      <div className="in-periodo">
        <div className="in-atalhos" role="group" aria-label="Atalhos de período">
          {atalhos.map(({ rotulo, de, ate }) => (
            <Button key={rotulo} size="sm" variant="secondary" aria-pressed={marcado === rotulo} onClick={() => mudar({ de, ate })}>{rotulo}</Button>
          ))}
        </div>
        <div className="in-datas">
          <CampoDeDia rotulo="De" valor={periodo.de} onMudar={(de) => de && mudar({ de })} />
          <CampoDeDia rotulo="Até" valor={periodo.ate} onMudar={(ate) => ate && mudar({ ate })} />
        </div>
      </div>
      {problema ? <Alert tone="warning" role="alert">{problema}</Alert> : <DoPeriodo de={periodo.de} ate={periodo.ate} />}
    </>
  );
}

function DoPeriodo({ de, ate }: Periodo) {
  const ler = useCallback((sinal: AbortSignal) => getIndicadores({ from: de, to: ate }, sinal), [de, ate]);
  const carga = useCarga(ler);
  return (
    <>
      {carga.erro && <FalhaDeCarga mensagem={carga.erro} onTentar={carga.recarregar} />}
      {!carga.dados && !carga.erro && <p className="rs-sub" role="status">Carregando…</p>}
      {carga.dados && <Conteudo dados={carga.dados} />}
    </>
  );
}

function Conteudo({ dados }: { dados: Dados }) {
  const { total, byStatus, byMonth, byType, byChannel, bySource } = dados.reservations;
  if (total === 0) return <p className="rs-vazio">Nenhuma reserva no período.</p>;
  return (
    <>
      <ResumoDoPeriodo dados={dados} />
      <ListaDeTotais titulo="Reservas por situação" linhas={STATUS_DA_RESERVA.map((s) => ({ nome: SITUACAO[s].rotulo, total: byStatus[s] }))} />
      <TabelaDeContagens titulo="Por mês" coluna="Mês" linhas={byMonth.map((m) => ({ ...m, chave: m.month, nome: nomeDoMes(m.month) }))} />
      <TabelaDeContagens titulo="Por tipo" coluna="Tipo" linhas={byType.map((t) => ({ ...t, chave: t.id ?? "", nome: t.name ?? "Sem tipo" }))} />
      <TabelaDeContagens titulo="Por canal" coluna="Canal"
        linhas={byChannel.map((c) => ({ ...c, chave: c.channel ?? "", nome: c.channel ? ROTULO_DO_CANAL[c.channel] : "Sem canal" }))} />
      <TabelaDeContagens titulo="Por origem do cliente" coluna="Origem"
        linhas={bySource.map((o) => ({ ...o, chave: o.id ?? "", nome: o.name ?? "Sem origem" }))} />
      <EventosDoPeriodo dados={dados} />
    </>
  );
}
