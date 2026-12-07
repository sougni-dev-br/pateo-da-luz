import { TURNOS, type Agenda, type Turno, type TurnoConfigurado } from "../../api/reservations";
import { ROTULO_DO_TURNO, SITUACAO, diaCurto, diaDaSemana, diaPorExtenso, textoDePessoas } from "./formato";
import { LinkDaReserva } from "./LinkDaReserva";
import { Lotacao } from "./Lotacao";
import { pessoasDa } from "./resumos";

type Props = { dias: string[]; hoje: string; agenda: Agenda; turnos: TurnoConfigurado[]; turnoFiltrado: Turno | ""; onAbrirDia: (dia: string) => void };

/** Sete colunas em tela larga; em tela estreita vira uma lista por dia. */
export function VisaoSemana({ dias, hoje, agenda, turnos, turnoFiltrado, onAbrirDia }: Props) {
  return (
    <div className="rs-semana">
      {dias.map((dia) => {
        const reservas = agenda.items.filter((r) => r.date === dia);
        const turnosDoDia = TURNOS.filter((t) => (!turnoFiltrado || t === turnoFiltrado)
          && (reservas.some((r) => r.shift === t) || agenda.occupancy.some((l) => l.date === dia && l.shift === t)));
        return (
          <section key={dia} className={`rs-dia${dia === hoje ? " rs-dia--hoje" : ""}`} aria-label={diaPorExtenso(dia)}>
            <button type="button" className="rs-dia-topo" aria-label={`Abrir o dia ${diaCurto(dia)}`} onClick={() => onAbrirDia(dia)}>
              <span>{diaDaSemana(dia).replace("-feira", "")}</span>
              <strong>{diaCurto(dia)}</strong>
            </button>
            {turnosDoDia.length === 0 && <p className="rs-sub rs-dia-vazio">Sem reservas.</p>}
            {turnosDoDia.map((turno) => (
              <div key={turno} className="rs-dia-turno">
                <h4>{ROTULO_DO_TURNO[turno]}</h4>
                <Lotacao compacta turno={turno} lotacao={agenda.occupancy.find((l) => l.date === dia && l.shift === turno)}
                  capacidade={turnos.find((t) => t.shift === turno)?.capacity ?? null} />
                <ul>
                  {reservas.filter((r) => r.shift === turno).map((r) => (
                    <li key={r.id} className={`rs-mini rs-mini--${r.status.toLowerCase()}`} style={{ borderLeftColor: r.type.color }}>
                      <span className="rs-mini-nome"><LinkDaReserva r={r} /></span>
                      <span className="rs-mini-dados">{r.arrivalTime ?? "sem hora"} · {textoDePessoas(pessoasDa(r))}</span>
                      <span className="rs-mini-dados">{r.type.name} · {SITUACAO[r.status].rotulo}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}
