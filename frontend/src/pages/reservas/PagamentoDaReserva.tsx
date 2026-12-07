// Comanda, sinal e cortesias de uma reserva da agenda. O valor respeita o "ocultar valores".
import type { ReservaDaAgenda } from "../../api/reservations";
import { Money } from "../../design-system";
import { ROTULO_DA_COMANDA, SINAL_OCULTO, textoDeCortesias } from "./cobranca";

export const temPagamento = (r: ReservaDaAgenda) => Boolean(r.deposit || r.depositHidden || r.billingMode || r.courtesyPeople);

export function PagamentoDaReserva({ r }: { r: ReservaDaAgenda }) {
  return (
    <>
      {r.deposit && <span className="rs-sinal-pago">Sinal <Money value={r.deposit.amount} /></span>}
      {r.depositHidden && <span title={SINAL_OCULTO}>Sinal: sem acesso</span>}
      {r.billingMode && <span>{ROTULO_DA_COMANDA[r.billingMode]}</span>}
      {r.courtesyPeople > 0 && <span>{textoDeCortesias(r.courtesyPeople)}</span>}
    </>
  );
}
