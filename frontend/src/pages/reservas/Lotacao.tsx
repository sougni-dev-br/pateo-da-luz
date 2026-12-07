import type { LotacaoDoTurno, Turno } from "../../api/reservations";
import { ROTULO_DO_TURNO, textoDaLotacao } from "./formato";
import { NIVEL } from "./resumos";

type Props = { turno: Turno; lotacao: LotacaoDoTurno | undefined; capacidade: number | null; compacta?: boolean };

/** Pessoas previstas contra a capacidade do turno; sem capacidade cadastrada, só o total. */
export function Lotacao({ turno, lotacao, capacidade, compacta }: Props) {
  const pessoas = lotacao?.people ?? 0;
  const limite = lotacao ? lotacao.capacity : capacidade;
  const preReserva = lotacao?.preReservationPeople ?? 0;
  const nivel = lotacao ? lotacao.level : limite ? "OK" : null;
  const fracao = (n: number) => (limite ? Math.min(1, n / limite) : 0);

  return (
    <div className={`rs-lotacao${nivel ? ` rs-lotacao--${nivel.toLowerCase()}` : ""}`}>
      <div className="rs-lotacao-texto">
        <strong>{textoDaLotacao(pessoas, limite)}</strong>
        {nivel && <span className="rs-nivel">{NIVEL[nivel]}</span>}
        {preReserva > 0 && <span className="rs-pre">{preReserva} em pré-reserva</span>}
      </div>
      {limite ? (
        <div className="rs-medidor" role={compacta ? undefined : "meter"} aria-label={compacta ? undefined : `Lotação do ${ROTULO_DO_TURNO[turno]}`}
          aria-valuemin={compacta ? undefined : 0} aria-valuemax={compacta ? undefined : limite} aria-valuenow={compacta ? undefined : Math.min(pessoas, limite)}
          aria-valuetext={compacta ? undefined : textoDaLotacao(pessoas, limite)}
          aria-hidden={compacta || undefined}>
          <span className="rs-medidor-total" style={{ transform: `scaleX(${fracao(pessoas)})` }} />
          <span className="rs-medidor-firme" style={{ transform: `scaleX(${fracao(pessoas - preReserva)})` }} />
        </div>
      ) : (
        !compacta && <p className="rs-sub">Capacidade do turno não informada.</p>
      )}
    </div>
  );
}
