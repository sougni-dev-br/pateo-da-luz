// A Escala pinta as férias da programação e as do título da Folha. Ao mudar as datas aqui, o
// título em aberto precisa ir junto, senão a escala continua mostrando as antigas.
import type { PedidoFerias, ProgramacaoFerias } from "../../../api/client";
import { somaDias } from "./feriasFormato";

export type MudancaNaEscala = {
  tituloId: string;
  /** O título foi reconhecido pela proximidade, e não pelo mesmo início: a pessoa confere antes. */
  solto: boolean;
  de: { inicio: string; fim: string; vencimento: string };
  para: { inicio: string; fim: string; vencimento: string };
};

/** O que muda na escala ao gravar estas datas; null quando não há título em aberto com datas diferentes. */
export function mudancaNaEscala(g: ProgramacaoFerias, pedido: Pick<PedidoFerias, "gozoInicio" | "dias">): MudancaNaEscala | null {
  // Título com o mesmo início: só interessa se a pessoa mexeu nas datas. Título que ficou para trás: sempre.
  const mexeu = pedido.gozoInicio !== g.gozoInicio || pedido.dias !== g.dias;
  const titulo = g.pagamento ? (g.pagamento.pago || !mexeu ? null : g.pagamento) : g.tituloEmOutraData;
  if (!titulo?.inicio || !titulo.fim) return null;
  const fim = somaDias(pedido.gozoInicio, pedido.dias - 1);
  if (titulo.inicio === pedido.gozoInicio && titulo.fim === fim) return null;
  // O vencimento anda o mesmo número de dias que o início (a mesma conta do servidor).
  const andou = Math.round((Date.parse(pedido.gozoInicio) - Date.parse(titulo.inicio)) / 86_400_000);
  return {
    tituloId: titulo.id,
    solto: !g.pagamento,
    de: { inicio: titulo.inicio, fim: titulo.fim, vencimento: titulo.vencimento },
    para: { inicio: pedido.gozoInicio, fim, vencimento: somaDias(titulo.vencimento, andou) },
  };
}
