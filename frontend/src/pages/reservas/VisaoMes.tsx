import type { Agenda } from "../../api/reservations";
import { diaBr, posicaoNaSemana, textoDePessoas } from "./formato";
import { NIVEL, resumoDoDia, textoDeReservas } from "./resumos";

const SEMANA = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
/** Além da cor, uma palavra curta: a lotação não pode depender só de enxergar a cor. */
const AVISO_CURTO = { OK: "", WARNING: "quase", FULL: "lotado" };

type Props = { dias: string[]; hoje: string; agenda: Agenda; filtros: { status: string; turno: string }; onAbrirDia: (dia: string) => void };

export function VisaoMes({ dias, hoje, agenda, filtros, onAbrirDia }: Props) {
  return (
    <div className="rs-mes">
      {SEMANA.map((d) => <span key={d} className="rs-mes-cabecalho" aria-hidden="true">{d}</span>)}
      {Array.from({ length: posicaoNaSemana(dias[0]) }, (_, i) => <span key={`vazio-${i}`} aria-hidden="true" />)}
      {dias.map((dia) => {
        const { reservas, pessoas, nivel } = resumoDoDia(dia, agenda.items, agenda.occupancy, filtros);
        const descricao = [textoDeReservas(reservas), reservas ? textoDePessoas(pessoas) : "", nivel ? NIVEL[nivel].toLowerCase() : ""]
          .filter(Boolean).join(", ");
        return (
          <button key={dia} type="button" onClick={() => onAbrirDia(dia)} aria-label={`${diaBr(dia)}: ${descricao}`}
            className={`rs-mes-dia${dia === hoje ? " rs-mes-dia--hoje" : ""}${nivel ? ` rs-mes-dia--${nivel.toLowerCase()}` : ""}`}>
            <span className="rs-mes-numero">{Number(dia.slice(8))}</span>
            {nivel && AVISO_CURTO[nivel] && <span className="rs-mes-nivel">{AVISO_CURTO[nivel]}</span>}
            {reservas > 0 && (
              <span className="rs-mes-resumo">
                <strong>{reservas}<span className="rs-mes-palavra"> res.</span></strong>
                <small>{pessoas}<span className="rs-mes-palavra"> pessoas</span><span className="rs-mes-letra">p</span></small>
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
