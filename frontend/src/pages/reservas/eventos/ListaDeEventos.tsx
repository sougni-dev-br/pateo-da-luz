// Lista dos eventos: tabela no computador, cartões no celular (o CSS mostra um dos dois).
import { Link } from "react-router-dom";

import type { EventoDaLista, ResumoDeEvento } from "../../../api/reservationEvents";
import { Money, StatusBadge } from "../../../design-system";
import { ROTULO_DO_TURNO, diaBr, textoDePessoas } from "../formato";
import { ETAPA, enderecoDoEvento } from "./formato";

const Nome = ({ e }: { e: ResumoDeEvento }) => <Link className="rs-abrir" to={enderecoDoEvento(e.reservationId)}>{e.customerName}</Link>;
const Etapa = ({ e }: { e: EventoDaLista }) => <StatusBadge tone={ETAPA[e.commercialStatus].tom}>{ETAPA[e.commercialStatus].rotulo}</StatusBadge>;
const confirmacao = (e: EventoDaLista) => {
  if (e.finalGuests !== null) return `${e.finalGuests} confirmados`;
  return e.guestConfirmDeadline ? `até ${diaBr(e.guestConfirmDeadline)}` : "—";
};
const Valor = ({ e }: { e: EventoDaLista }) => (
  <span className="rs-celula">
    <strong>{e.total == null ? "a definir" : <Money value={e.total} />}</strong>
    {Boolean(e.paid) && <small>pago <Money value={e.paid} /></small>}
  </span>
);

export function ListaDeEventosDaTela({ eventos, comValores }: { eventos: EventoDaLista[]; comValores: boolean }) {
  return (
    <>
      <div className="table-wrap rs-tabela">
        <table aria-label="Eventos">
          <thead>
            <tr><th>Data</th><th>Cliente</th><th>Pessoas</th><th>Etapa</th><th>Responsável</th><th>Confirmação</th>{comValores && <th>Total</th>}</tr>
          </thead>
          <tbody>
            {eventos.map((e) => (
              <tr key={e.reservationId}>
                <td><span className="rs-celula"><strong>{diaBr(e.date)}</strong><small>{ROTULO_DO_TURNO[e.shift]}</small></span></td>
                <td><span className="rs-celula"><strong><Nome e={e} /></strong><small>{[e.typeName, e.packageName].filter(Boolean).join(" · ")}</small></span></td>
                <td>{e.people}</td>
                <td><Etapa e={e} /></td>
                <td>{e.responsibleName ?? "—"}</td>
                <td>{confirmacao(e)}</td>
                {comValores && <td><Valor e={e} /></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="rs-cartoes" aria-label="Eventos em cartões">
        {eventos.map((e) => (
          <li key={e.reservationId} className="rs-cartao">
            <div className="rs-cartao-topo"><span className="rs-hora">{diaBr(e.date)} · {ROTULO_DO_TURNO[e.shift]}</span><Etapa e={e} /></div>
            <strong className="rs-cartao-nome"><Nome e={e} /></strong>
            <div className="rs-cartao-dados">
              <span>{textoDePessoas(e.people)}</span>
              <span>{e.typeName}</span>
              {e.packageName && <span>{e.packageName}</span>}
              {e.responsibleName && <span>{e.responsibleName}</span>}
              <span>Confirmação: {confirmacao(e)}</span>
            </div>
            {comValores && <Valor e={e} />}
          </li>
        ))}
      </ul>
    </>
  );
}

/** Reservas de tipo evento que ainda não ganharam orçamento: sem este bloco elas sumiriam do funil. */
export function SemOrcamento({ reservas }: { reservas: ResumoDeEvento[] }) {
  return (
    <section className="rs-secao" aria-labelledby="ev-sem-titulo">
      <h3 id="ev-sem-titulo">Sem orçamento</h3>
      <ul className="ev-linhas">
        {reservas.map((r) => (
          <li key={r.reservationId} className="ev-linha">
            <span className="ev-linha-texto"><strong><Nome e={r} /></strong><small>{diaBr(r.date)} · {ROTULO_DO_TURNO[r.shift]} · {r.typeName} · {textoDePessoas(r.people)}</small></span>
          </li>
        ))}
      </ul>
    </section>
  );
}
