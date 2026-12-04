import { periodForPreset, type PeriodState } from "../../utils/period";
import { competenceOf, shiftCompetence } from "../dashboard/logic";
import { formatarChave } from "./vencimento";

function limitesDoMes(competencia: string): { inicio: string; fim: string } {
  const [ano, mes] = competencia.split("-").map(Number);
  const ultimoDia = new Date(ano, mes, 0).getDate();
  return { inicio: `${competencia}-01`, fim: `${competencia}-${String(ultimoDia).padStart(2, "0")}` };
}

/** "2026-12" quando o período é exatamente um mês inteiro; senão null (ano, últimos 7 dias etc.). */
export function competenciaDoPeriodo(periodo: PeriodState): string | null {
  const competencia = periodo.startDate.slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(competencia)) return null;
  const { inicio, fim } = limitesDoMes(competencia);
  return periodo.startDate === inicio && periodo.endDate === fim ? competencia : null;
}

/** Período do mês escolhido no seletor; usa o preset conhecido para os atalhos continuarem marcados. */
export function periodoDaCompetencia(competencia: string, hoje: Date = new Date()): PeriodState {
  const atual = competenceOf(hoje);
  if (competencia === atual) return periodForPreset("currentMonth", hoje);
  if (competencia === shiftCompetence(atual, -1)) return periodForPreset("previousMonth", hoje);
  const { inicio, fim } = limitesDoMes(competencia);
  return { preset: "custom", startDate: inicio, endDate: fim };
}

const TITULOS: Partial<Record<PeriodState["preset"], string>> = {
  today: "Hoje",
  yesterday: "Ontem",
  last7: "Últimos 7 dias",
  last30: "Últimos 30 dias"
};

/** Título e linha de apoio quando o período não é um mês inteiro. */
export function resumoDoPeriodo(periodo: PeriodState): { titulo: string; apoio: string } {
  const apoio = periodo.startDate && periodo.endDate
    ? `${formatarChave(periodo.startDate)} a ${formatarChave(periodo.endDate)}`
    : "Escolha as duas datas";
  if (periodo.preset === "currentYear") return { titulo: `Ano de ${periodo.startDate.slice(0, 4)}`, apoio };
  return { titulo: TITULOS[periodo.preset] ?? "Período personalizado", apoio };
}
