import type { PreviaDoPdv, StatusDaPrevia } from "../../api/client";
import { formatDate } from "../../utils/format";

export const ROTULO_DA_SITUACAO: Record<StatusDaPrevia, string> = { PRONTO: "Pronto", ATENCAO: "Conferir", IMPEDIDO: "Impedido" };

const PARTES: Array<[StatusDaPrevia, string, string]> = [
  ["PRONTO", "pronto", "prontos"],
  ["ATENCAO", "para conferir", "para conferir"],
  ["IMPEDIDO", "impedido", "impedidos"]
];

/** Cabeçalho da prévia do PDV; null quando não há turno do PDV no período (o painel nem aparece). */
export function resumoDaPrevia(previa: PreviaDoPdv | null): { titulo: string; inicio: string } | null {
  if (!previa || previa.dias.length === 0) return null;
  const titulo = PARTES.flatMap(([status, um, varios]) => {
    const n = previa.dias.filter((d) => d.status === status).length;
    return n === 0 ? [] : [n === 1 ? `1 dia ${um}` : `${n} dias ${varios}`];
  }).join(" · ");
  const inicio = previa.contaDesde
    ? `O PDV conta como faturamento a partir de ${formatDate(previa.contaDesde)}.`
    : "O primeiro dia em que o PDV conta como faturamento ainda não foi definido.";
  return { titulo, inicio };
}
