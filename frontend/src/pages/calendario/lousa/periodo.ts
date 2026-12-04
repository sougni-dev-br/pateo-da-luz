import type { CalendarBoard } from "../../../api/client";
import { somarDias, tituloDaSemana } from "../visoes";

/** Uma grade de mês tem no máximo 6 semanas. */
const MAX_DIAS = 42;
const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

export function diasEntre(inicio: string, fim: string) {
  const dias = [inicio];
  while (dias[dias.length - 1] < fim && dias.length < MAX_DIAS) dias.push(somarDias(dias[dias.length - 1], 1));
  return dias;
}

export function tituloDe(dados: Pick<CalendarBoard, "visao" | "inicio" | "fim" | "hoje">) {
  if (dados.visao === "mes") return `${MESES[Number(dados.hoje.slice(5, 7)) - 1]} de ${dados.hoje.slice(0, 4)}`;
  return tituloDaSemana(diasEntre(dados.inicio, dados.fim));
}
