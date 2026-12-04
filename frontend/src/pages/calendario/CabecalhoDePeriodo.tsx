import { CalendarDays, ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";

import "../../components/MonthHeader.css";
import { IconButton } from "../../design-system";
import { isValidCompetence, MAX_YEAR, MIN_YEAR } from "../dashboard/logic";
import { porExtenso } from "./logica";
import { somarDias, tituloDaSemana, type Periodo } from "./visoes";

type Props = {
  vista: "semana" | "dia"; periodo: Periodo; referencia: string; carregando: boolean; atualizado: Date | null;
  aoIr: (data: string) => void; aoRecarregar: () => void; hoje: string;
};

/** O mesmo desenho do cabeçalho de mês, para a Semana e o Dia. */
export function CabecalhoDePeriodo({ vista, periodo, referencia, carregando, atualizado, aoIr, aoRecarregar, hoje }: Props) {
  const passo = vista === "semana" ? 7 : 1;
  const [anterior, proximo] = vista === "semana" ? ["Semana anterior", "Próxima semana"] : ["Dia anterior", "Próximo dia"];
  const ir = (data: string) => { if (data && isValidCompetence(data.slice(0, 7))) aoIr(data); };
  const situacao = vista === "semana" ? "Domingo a sábado" : referencia === hoje ? "Hoje" : referencia < hoje ? "Dia que já passou" : "Dia que ainda vem";
  return (
    <header className="mh cal-mh-periodo">
      <div className="mh-titles">
        <p className="mh-eyebrow">Visão geral · Calendário</p>
        <h1 className="mh-title cal-titulo-periodo">{vista === "semana" ? tituloDaSemana(periodo.dias) : porExtenso(referencia)}</h1>
        <p className="mh-status">
          {situacao}
          {atualizado && <span className="mh-updated">· atualizado às {atualizado.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</span>}
        </p>
      </div>
      <div className="mh-controls">
        <div className="mh-stepper" role="group" aria-label="Período">
          <button type="button" className="mh-stepper-btn" onClick={() => ir(somarDias(referencia, -passo))} aria-label={anterior}><ChevronLeft size={16} /></button>
          <label className="mh-stepper-field">
            <CalendarDays size={15} aria-hidden />
            <span className="mh-sr-only">Escolher data</span>
            <input type="date" value={referencia} min={`${MIN_YEAR}-01-01`} max={`${MAX_YEAR}-12-31`} onChange={(e) => ir(e.target.value)} />
          </label>
          <button type="button" className="mh-stepper-btn" onClick={() => ir(somarDias(referencia, passo))} aria-label={proximo}><ChevronRight size={16} /></button>
        </div>
        <button type="button" className="mh-today-btn" onClick={() => ir(hoje)}>Hoje</button>
        <IconButton icon={<RefreshCw size={16} className={carregando ? "spin" : ""} />} label="Atualizar" onClick={aoRecarregar} disabled={carregando} />
      </div>
    </header>
  );
}
