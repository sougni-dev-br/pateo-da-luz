import { TURNOS, type Agenda, type ReservaDaAgenda, type Turno, type TurnoConfigurado } from "../../api/reservations";
import { ObservacaoExpansivel } from "../../components/ObservacaoExpansivel";
import { StatusBadge } from "../../design-system";
import { ROTULO_DO_TURNO, SITUACAO, telefoneLegivel, textoDePessoas } from "./formato";
import { Lotacao } from "./Lotacao";
import { PagamentoDaReserva, temPagamento } from "./PagamentoDaReserva";
import { observacoesDa } from "./resumos";

type Props = { agenda: Agenda; turnos: TurnoConfigurado[]; turnoFiltrado: Turno | ""; filtrada: boolean };

export function VisaoDia({ agenda, turnos, turnoFiltrado, filtrada }: Props) {
  return (
    <div className="rs-turnos">
      {TURNOS.filter((t) => !turnoFiltrado || t === turnoFiltrado).map((turno) => {
        const lotacao = agenda.occupancy.find((l) => l.shift === turno);
        const configurado = turnos.find((t) => t.shift === turno);
        const reservas = agenda.items.filter((r) => r.shift === turno);
        const total = lotacao?.reservations ?? 0;
        return (
          <section key={turno} className="rs-turno" aria-labelledby={`rs-turno-${turno}`}>
            <header className="rs-turno-topo">
              <h3 id={`rs-turno-${turno}`}>{ROTULO_DO_TURNO[turno]}</h3>
              {configurado?.startTime && configurado.endTime && <span className="rs-sub">{configurado.startTime}–{configurado.endTime}</span>}
              <span className="rs-sub">{total} {total === 1 ? "reserva" : "reservas"}{filtrada ? " no turno" : ""}</span>
            </header>
            <Lotacao turno={turno} lotacao={lotacao} capacidade={configurado?.capacity ?? null} />
            {reservas.length === 0
              ? <p className="rs-vazio">{filtrada ? "Nenhuma reserva com estes filtros." : "Nenhuma reserva neste turno."}</p>
              : <Reservas turno={turno} reservas={reservas} />}
          </section>
        );
      })}
    </div>
  );
}

const Situacao = ({ r }: { r: ReservaDaAgenda }) => <StatusBadge tone={SITUACAO[r.status].tom}>{SITUACAO[r.status].rotulo}</StatusBadge>;

const Tipo = ({ r }: { r: ReservaDaAgenda }) => (
  <span className="rs-tipo"><span className="rs-cor" style={{ background: r.type.color }} aria-hidden="true" />{r.type.name}</span>
);

const composicao = (r: ReservaDaAgenda) => [
  `${r.adults} ad.`, r.childrenPaid ? `${r.childrenPaid} cri. pag.` : "", r.childrenFree ? `${r.childrenFree} cri. isen.` : "",
].filter(Boolean).join(" · ");

const Pessoas = ({ r }: { r: ReservaDaAgenda }) => (
  <>
    <strong>{r.actualPeople ?? r.expectedPeople}</strong>
    <small>{r.actualPeople === null ? composicao(r) : `previstas ${r.expectedPeople}`}</small>
  </>
);

/** Tabela no computador, cartões no celular: o CSS mostra um dos dois. */
function Reservas({ turno, reservas }: { turno: Turno; reservas: ReservaDaAgenda[] }) {
  return (
    <>
      <div className="table-wrap rs-tabela">
        <table aria-label={`Reservas do ${ROTULO_DO_TURNO[turno]}`}>
          <thead>
            <tr><th>Horário</th><th>Cliente</th><th>Pessoas</th><th>Tipo</th><th>Ambiente</th><th>Pagamento</th><th>Situação</th><th>Obs.</th></tr>
          </thead>
          <tbody>
            {reservas.map((r) => (
              <tr key={r.id}>
                <td className="rs-hora" style={{ boxShadow: `inset 3px 0 0 ${r.type.color}` }}>{r.arrivalTime ?? "—"}</td>
                <td><span className="rs-celula"><strong>{r.customer.name}</strong><small>{telefoneLegivel(r.customer.phone)}</small></span></td>
                <td><span className="rs-celula"><Pessoas r={r} /></span></td>
                <td><Tipo r={r} /></td>
                <td>{r.area?.name ?? "—"}</td>
                <td><span className="rs-celula rs-pagamento">{temPagamento(r) ? <PagamentoDaReserva r={r} /> : "—"}</span></td>
                <td><Situacao r={r} /></td>
                <td><ObservacaoExpansivel sobre={r.customer.name} linhas={observacoesDa(r)} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="rs-cartoes" aria-label={`Reservas do ${ROTULO_DO_TURNO[turno]} em cartões`}>
        {reservas.map((r) => (
          <li key={r.id} className="rs-cartao" style={{ borderLeftColor: r.type.color }}>
            <div className="rs-cartao-topo">
              <span className="rs-hora">{r.arrivalTime ?? "sem hora"}</span>
              <Situacao r={r} />
            </div>
            <strong className="rs-cartao-nome">{r.customer.name}</strong>
            <div className="rs-cartao-dados">
              <span>{textoDePessoas(r.actualPeople ?? r.expectedPeople)}</span>
              <Tipo r={r} />
              {r.area && <span>{r.area.name}</span>}
              {r.customer.phone && <span>{telefoneLegivel(r.customer.phone)}</span>}
            </div>
            {temPagamento(r) && <div className="rs-cartao-dados rs-pagamento"><PagamentoDaReserva r={r} /></div>}
            <ObservacaoExpansivel sobre={r.customer.name} linhas={observacoesDa(r)} />
          </li>
        ))}
      </ul>
    </>
  );
}
