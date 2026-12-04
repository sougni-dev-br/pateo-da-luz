// Textos das categorias e das regras de data — sem React.
import type { CalendarDateInput, CalendarDateRule, CalendarDateRuleKind, CalendarDateScope, CalendarEffect } from "../../../api/client";

export const EFEITOS: Array<{ value: CalendarEffect; label: string }> = [
  { value: "NENHUM", label: "Nenhum" }, { value: "DIA_FECHADO", label: "Casa fechada" }, { value: "BLOQUEIO_AMBIENTE", label: "Bloqueia um ambiente" },
];
export const descricaoDoEfeito = (efeito: CalendarEffect) =>
  efeito === "NENHUM" ? "Sem efeito no dia" : `Efeito no dia: ${EFEITOS.find((e) => e.value === efeito)?.label}`;
export const ESCOPOS: Array<{ value: CalendarDateScope; label: string }> = [
  { value: "COMEMORATIVA", label: "Comemorativa" }, { value: "INTERNA", label: "Da casa" }, { value: "MUNICIPAL", label: "Municipal" },
  { value: "ESTADUAL", label: "Estadual" }, { value: "NACIONAL", label: "Nacional" },
];
export const REGRAS: Array<{ value: CalendarDateRuleKind; label: string }> = [
  { value: "FIXA", label: "Mesmo dia todo ano" }, { value: "DIA_DA_SEMANA_NO_MES", label: "Dia da semana no mês" },
  { value: "PASCOA", label: "Contada a partir da Páscoa" }, { value: "UNICA", label: "Uma data só" },
];
export const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
export const SEMANA = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];

const emDias = (n: number) => `${Math.abs(n)} ${Math.abs(n) === 1 ? "dia" : "dias"} ${n < 0 ? "antes" : "depois"}`;

export function descricaoDaRegra(r: CalendarDateRule): string {
  if (r.rule === "FIXA") return `${r.day} de ${MESES[(r.month ?? 1) - 1]}`;
  if (r.rule === "UNICA") return (r.date ?? "").split("-").reverse().join("/");
  if (r.rule === "PASCOA") return r.offsetDays ? `${emDias(r.offsetDays)} da Páscoa` : "Domingo de Páscoa";
  const dia = r.weekday ?? 0;
  const base = `${r.nth}${dia === 0 || dia === 6 ? "º" : "ª"} ${SEMANA[dia]} de ${MESES[(r.month ?? 1) - 1]}`;
  return r.offsetDays ? `${emDias(r.offsetDays)}: ${base}` : base;
}

export const regraNova: CalendarDateInput = {
  name: "", scope: "INTERNA", rule: "FIXA", month: null, day: null, weekday: null, nth: null, offsetDays: 0, date: null,
  isHoliday: false, highDemand: false, isActive: true,
};
