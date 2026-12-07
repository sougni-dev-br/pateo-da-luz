import { Money } from "../../design-system";
import type { Totais } from "./consumo";

export function TotaisDaMesa({ totais }: { totais: Totais }) {
  const { deposit, difference } = totais;
  return (
    <div className="rs-totais" role="group" aria-label="Totais da mesa">
      <p><span>Total consumido</span> <Money value={totais.total} /></p>
      {totais.perPerson !== null && <p><span>Por pessoa</span> <Money value={totais.perPerson} /></p>}
      {deposit !== null && deposit > 0 && <p><span>Sinal pago</span> <Money value={-deposit} /></p>}
      <p><span>Recebido no fechamento</span> <Money value={totais.paidTotal} /></p>
      {difference === null
        ? <p className="rs-sub">Falta receber: depende do sinal do evento, que só aparece com a permissão de valores de eventos.</p>
        : <p className="rs-total-final"><span>{difference < 0 ? "Recebido a mais" : "Falta receber"}</span> <Money value={Math.abs(difference)} /></p>}
    </div>
  );
}
