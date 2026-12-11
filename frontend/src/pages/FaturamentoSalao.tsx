import { useEffect, useMemo, useState } from "react";
import { getAgileSyncStatus, getConciliacaoSalao, getRevenue, type AgileSyncStatus, type AppUser, type ConciliacaoSalao, type RevenueSummary } from "../api/client";
import { MonthHeader } from "../components/MonthHeader";
import { Alert, Button, Tabs } from "../design-system";
import { ConciliacaoDoSalao } from "./faturamento-salao/ConciliacaoDoSalao";
import { DiasSalao } from "./faturamento-salao/DiasSalao";
import { FiltrosSalao } from "./faturamento-salao/FiltrosSalao";
import { PreviaDoPdv } from "./faturamento-salao/PreviaDoPdv";
import {
  calcularTotais,
  diasDaOpcao,
  diasDoAgile,
  diasSemDado,
  filtrarPorDias,
  andarCompetencia,
  competenciaDe,
  intervaloDaCompetencia,
  intervaloDoMesAnterior,
  rotuloDoIntervalo,
  type Filtro
} from "./faturamento-salao/logica";
import { StatusDoAgente } from "./faturamento-salao/StatusDoAgente";
import { VisaoGeralSalao } from "./faturamento-salao/VisaoGeralSalao";
import "./FaturamentoSalao.css";

type Props = {
  user: AppUser;
};

type Aba = "visao" | "dias";

const CANAL = "Salão";
const ERRO_AO_CARREGAR = "Não foi possível carregar o faturamento do salão.";

type Dados = { atual: RevenueSummary; anterior: RevenueSummary | null };

function buscarFaturamento(dateStart: string, dateEnd: string, signal: AbortSignal) {
  return getRevenue({ year: "", month: "", startDate: dateStart, endDate: dateEnd, channel: CANAL }, signal);
}

// Faturamento do salão que o agente local do Agile PDV sincroniza toda noite.
export function FaturamentoSalao(_props: Props) {
  const now = useMemo(() => new Date(), []);
  const [filtro, setFiltro] = useState<Filtro>(() => ({
    competencia: competenciaDe(now),
    preset: "month",
    ...intervaloDaCompetencia(competenciaDe(now), now),
    dias: "todos",
    turno: "all",
    comparar: false
  }));
  const [aba, setAba] = useState<Aba>("visao");
  const [status, setStatus] = useState<AgileSyncStatus | null>(null);
  const [conciliacao, setConciliacao] = useState<ConciliacaoSalao | null>(null);
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [tentativa, setTentativa] = useState(0);
  const [atualizadoEm, setAtualizadoEm] = useState<Date | null>(null);

  /** Escolher um mês no cabeçalho volta ao modo "mês do cabeçalho", como no Dashboard e no Faturamento. */
  function irParaMes(competencia: string) {
    setFiltro((f) => ({ ...f, competencia, preset: "month", ...intervaloDaCompetencia(competencia, now) }));
  }

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setCarregando(true);
    setErro(null);
    const anterior = intervaloDoMesAnterior({ dateStart: filtro.dateStart, dateEnd: filtro.dateEnd });
    Promise.all([
      // Sem o status a tela segue: o aviso explica que ele está indisponível.
      getAgileSyncStatus(signal).catch(() => null),
      // A conferência é um extra: se falhar, a tela segue sem ela.
      getConciliacaoSalao(filtro.dateStart, filtro.dateEnd, signal).catch(() => null),
      buscarFaturamento(filtro.dateStart, filtro.dateEnd, signal),
      filtro.comparar ? buscarFaturamento(anterior.dateStart, anterior.dateEnd, signal) : Promise.resolve(null)
    ])
      .then(([statusAtual, conciliacaoAtual, atual, doMesAnterior]) => {
        if (signal.aborted) return;
        setStatus(statusAtual);
        setConciliacao(conciliacaoAtual);
        setDados({ atual, anterior: doMesAnterior });
        setAtualizadoEm(new Date());
      })
      .catch((e: unknown) => {
        if (signal.aborted) return;
        setErro(e instanceof Error ? e.message : ERRO_AO_CARREGAR);
      })
      .finally(() => {
        if (!signal.aborted) setCarregando(false);
      });
    return () => controller.abort();
  }, [filtro.dateStart, filtro.dateEnd, filtro.comparar, tentativa]);

  const doPeriodo = useMemo(() => filtrarPorDias(diasDoAgile(dados?.atual.entries), diasDaOpcao(filtro.dias)), [dados, filtro.dias]);
  const doMesAnterior = useMemo(() => filtrarPorDias(diasDoAgile(dados?.anterior?.entries), diasDaOpcao(filtro.dias)), [dados, filtro.dias]);
  const totais = useMemo(() => calcularTotais(doPeriodo), [doPeriodo]);
  const totaisAnteriores = useMemo(() => calcularTotais(doMesAnterior), [doMesAnterior]);
  const maisRecentesPrimeiro = useMemo(() => [...doPeriodo].reverse(), [doPeriodo]);
  const faltando = useMemo(() => diasSemDado(doPeriodo, filtro, now), [doPeriodo, filtro, now]);
  const rotulo = rotuloDoIntervalo(filtro.dateStart, filtro.dateEnd);
  const abas = [
    { value: "visao", label: "Visão geral" },
    { value: "dias", label: `Por dia (${doPeriodo.length})` }
  ];

  return (
    <div className="fatsalao-page">
      <MonthHeader
        eyebrow="Financeiro · Salão (Agile PDV)"
        competence={filtro.competencia}
        loading={carregando}
        updatedAt={atualizadoEm}
        onChange={irParaMes}
        onStep={(delta) => irParaMes(andarCompetencia(filtro.competencia, delta))}
        onToday={() => irParaMes(competenciaDe(new Date()))}
        onRefresh={() => setTentativa((n) => n + 1)}
        rangeTitle={filtro.preset === "month" ? undefined : rotulo}
        rangeStatus="Período livre"
      />

      <FiltrosSalao filtro={filtro} now={now} onChange={setFiltro} />

      {erro ? (
        <Alert tone="error">
          {erro}{" "}
          <Button variant="secondary" size="sm" onClick={() => setTentativa((n) => n + 1)}>
            Tentar de novo
          </Button>
        </Alert>
      ) : (
        <>
          <StatusDoAgente status={status} temDados={doPeriodo.length > 0} diasSemDado={faltando} now={now} />
          <ConciliacaoDoSalao conciliacao={conciliacao} />
          <PreviaDoPdv inicio={filtro.dateStart} fim={filtro.dateEnd} tentativa={tentativa} />
        </>
      )}

      <div className="fatsalao-abas">
        <Tabs tabs={abas} value={aba} onChange={(v) => setAba(v as Aba)} aria-label="Seções do faturamento do salão" />
        {/* No intervalo livre o próprio cabeçalho já mostra as datas. */}
        {filtro.preset === "month" && <p className="fatsalao-nota">Dias: <strong>{rotulo}</strong></p>}
      </div>

      <div role="tabpanel" aria-busy={carregando}>
        {carregando && !dados ? (
          <p className="fatsalao-nota">Carregando…</p>
        ) : aba === "visao" ? (
          <VisaoGeralSalao totais={totais} anteriores={totaisAnteriores} turno={filtro.turno} comparar={filtro.comparar} ultimoDia={doPeriodo[doPeriodo.length - 1] ?? null} />
        ) : (
          <DiasSalao key={`${filtro.dateStart}|${filtro.dateEnd}|${filtro.dias}`} dias={maisRecentesPrimeiro} rotuloDoPeriodo={rotulo} />
        )}
      </div>
    </div>
  );
}
