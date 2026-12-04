import { Money } from "../../design-system";
import type { Totais } from "./consumo";

export function TotaisDaMesa({ totais }: { totais: Totais }) {
  const sobrou = totais.difference < 0;
  return (
    <div className="rs-totais" role="group" aria-label="Totais da mesa">
      <p><span>Total consumido</span> <Money value={totais.total} /></p>
      {totais.perPerson !== null && <p><span>Por pessoa</span> <Money value={totais.perPerson} /></p>}
      {totais.deposit > 0 && <p><span>Sinal pago</span> <Money value={-totais.deposit} /></p>}
      <p><span>Recebido no fechamento</span> <Money value={totais.paidTotal} /></p>
      <p className="rs-total-final"><span>{sobrou ? "Recebido a mais" : "Falta receber"}</span> <Money value={Math.abs(totais.difference)} /></p>
    </div>
  );
}
