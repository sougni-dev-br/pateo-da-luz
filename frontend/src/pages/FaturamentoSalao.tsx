import { useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { getAgileSyncStatus, getRevenue, type AgileSyncStatus, type AppUser, type RevenueSummary } from "../api/client";
import { Alert, Button, PageHeader, Tabs } from "../design-system";
import { DiasSalao } from "./faturamento-salao/DiasSalao";
import { FiltrosSalao } from "./faturamento-salao/FiltrosSalao";
import {
  calcularTotais,
  diasDaOpcao,
  diasDoAgile,
  diasSemDado,
  filtrarPorDias,
  intervaloDoMesAnterior,
  intervaloDoPreset,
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
    preset: "monthCurrent",
    ...intervaloDoPreset("monthCurrent", now),
    dias: "todos",
    turno: "all",
    comparar: false
  }));
  const [aba, setAba] = useState<Aba>("visao");
  const [status, setStatus] = useState<AgileSyncStatus | null>(null);
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [tentativa, setTentativa] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setCarregando(true);
    setErro(null);
    const anterior = intervaloDoMesAnterior({ dateStart: filtro.dateStart, dateEnd: filtro.dateEnd });
    Promise.all([
      // Sem o status a tela segue: o aviso explica que ele está indisponível.
      getAgileSyncStatus(signal).catch(() => null),
      buscarFaturamento(filtro.dateStart, filtro.dateEnd, signal),
      filtro.comparar ? buscarFaturamento(anterior.dateStart, anterior.dateEnd, signal) : Promise.resolve(null)
    ])
      .then(([statusAtual, atual, doMesAnterior]) => {
        if (signal.aborted) return;
        setStatus(statusAtual);
        setDados({ atual, anterior: doMesAnterior });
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
      <PageHeader
        eyebrow="Financeiro · Faturamento"
        title="Salão (Agile PDV)"
        description="Faturamento do salão que o agente do PDV sincroniza toda noite: bruto, serviço, turnos e formas de pagamento."
        actions={
          <Button variant="secondary" leadingIcon={<RefreshCw size={16} className={carregando ? "spin" : undefined} />} onClick={() => setTentativa((n) => n + 1)} disabled={carregando}>
            {carregando ? "Carregando…" : "Atualizar"}
          </Button>
        }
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
        <StatusDoAgente status={status} temDados={doPeriodo.length > 0} diasSemDado={faltando} now={now} />
      )}

      <div className="fatsalao-abas">
        <Tabs tabs={abas} value={aba} onChange={(v) => setAba(v as Aba)} aria-label="Seções do faturamento do salão" />
        <p className="fatsalao-nota">Período: <strong>{rotulo}</strong></p>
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
