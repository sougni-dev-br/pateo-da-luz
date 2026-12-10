// Período da agenda no cabeçalho: setas, escolha da data (ou do mês), voltar para hoje e atualizar.
import { CalendarDays, ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { useId, type ReactNode } from "react";

import { IconButton } from "../../design-system";
import { Cabecalho } from "./Cabecalho";
import { diaValido, moverPeriodo, situacaoDoPeriodo, tituloDoPeriodo, type FiltrosDaTela, type Visao } from "./formato";

const TEXTOS: Record<Visao, { anterior: string; proximo: string; voltar: string; escolher: string }> = {
  dia: { anterior: "Dia anterior", proximo: "Próximo dia", voltar: "Hoje", escolher: "Escolher data" },
  semana: { anterior: "Semana anterior", proximo: "Próxima semana", voltar: "Semana atual", escolher: "Escolher data" },
  mes: { anterior: "Mês anterior", proximo: "Próximo mês", voltar: "Mês atual", escolher: "Escolher mês" },
};

type Props = {
  filtros: FiltrosDaTela;
  hoje: string;
  carregando: boolean;
  lidoEm: Date | null;
  onMudar: (parte: Partial<FiltrosDaTela>) => void;
  onAtualizar: () => void;
  acoes?: ReactNode;
};

const horaDe = (quando: Date) => quando.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

export function CabecalhoDaAgenda({ filtros, hoje, carregando, lidoEm, onMudar, onAtualizar, acoes }: Props) {
  const idDoCampo = useId();
  const { visao, data } = filtros;
  const textos = TEXTOS[visao];
  const situacao = situacaoDoPeriodo(visao, data, hoje);
  const porMes = visao === "mes";
  const escolher = (valor: string) => {
    const dia = porMes ? `${valor}-01` : valor;
    if (diaValido(dia)) onMudar({ data: dia });
  };

  return (
    <Cabecalho
      sobre="Reservas · agenda"
      titulo={tituloDoPeriodo(visao, data)}
      situacao={(
        <>
          {situacao.atual && <span className="dash-live-dot" aria-hidden />}
          {situacao.texto}
          {situacao.andamento !== null && (
            <span className="dash-period-progress" aria-hidden><span style={{ width: `${situacao.andamento}%` }} /></span>
          )}
          {lidoEm && <span className="dash-period-updated">· atualizado às {horaDe(lidoEm)}</span>}
        </>
      )}
    >
      <div className="dash-stepper" role="group" aria-label="Período">
        <button type="button" className="dash-stepper-btn" aria-label={textos.anterior} onClick={() => onMudar({ data: moverPeriodo(visao, data, -1) })}>
          <ChevronLeft size={16} />
        </button>
        <label className="dash-stepper-field" htmlFor={idDoCampo}>
          <CalendarDays size={15} aria-hidden />
          <span className="sr-only">{textos.escolher}</span>
          <input id={idDoCampo} type={porMes ? "month" : "date"} value={porMes ? data.slice(0, 7) : data} onChange={(e) => escolher(e.target.value)} />
        </label>
        <button type="button" className="dash-stepper-btn" aria-label={textos.proximo} onClick={() => onMudar({ data: moverPeriodo(visao, data, 1) })}>
          <ChevronRight size={16} />
        </button>
      </div>
      {!situacao.atual && <button type="button" className="dash-today-btn" onClick={() => onMudar({ data: hoje })}>{textos.voltar}</button>}
      <IconButton icon={<RefreshCw size={16} className={carregando ? "spin" : ""} />} label="Atualizar" onClick={onAtualizar} disabled={carregando} />
      {acoes}
    </Cabecalho>
  );
}
