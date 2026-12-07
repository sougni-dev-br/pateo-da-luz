// Visitas e consumo: calculados das reservas, e por isso dependem da permissão de Reservas.
import { useCallback, type ReactNode } from "react";
import { Link } from "react-router-dom";

import { getAtividadeDoCliente, type AtividadeDoCliente as Atividade, type ReservaNoHistorico } from "../../../api/customers";
import { Money, StatusBadge } from "../../../design-system";
import { FalhaDeCarga } from "../FalhaDeCarga";
import { ROTULO_DO_TURNO, SITUACAO, diaBr, textoDePessoas } from "../formato";
import { useCarga } from "../useCarga";

/** O servidor devolve só as mais recentes. */
const NO_HISTORICO = 50;

const Secao = ({ children }: { children: ReactNode }) => (
  <section className="rs-secao" aria-labelledby="cl-atividade-titulo">
    <h3 id="cl-atividade-titulo">Visitas e consumo</h3>
    {children}
  </section>
);

export function AtividadeDoCliente({ id, podeVerReservas }: { id: string; podeVerReservas: boolean }) {
  if (!podeVerReservas) return <Secao><p className="rs-sub">Para ver visitas e consumo é preciso ter acesso a Reservas.</p></Secao>;
  return <Carregada id={id} />;
}

function Carregada({ id }: { id: string }) {
  const carregar = useCallback((sinal: AbortSignal) => getAtividadeDoCliente(id, sinal), [id]);
  const { dados, erro, recarregar } = useCarga(carregar);
  return (
    <Secao>
      {erro && <FalhaDeCarga mensagem={erro} onTentar={recarregar} />}
      {!dados && !erro && <p className="rs-sub">Carregando…</p>}
      {dados && <Numeros resumo={dados.summary} />}
      {dados && <Historico reservas={dados.history} total={dados.summary.reservations} />}
    </Secao>
  );
}

function Numeros({ resumo }: { resumo: Atividade["summary"] }) {
  const numeros: Array<[string, ReactNode]> = [
    ["Reservas", resumo.reservations], ["Visitas", resumo.visits], ["Não compareceu", resumo.noShows],
    ["Primeira visita", resumo.firstVisit ? diaBr(resumo.firstVisit) : "—"],
    ["Última visita", resumo.lastVisit ? diaBr(resumo.lastVisit) : "—"],
    ["Total consumido", <Money key="total" value={resumo.totalConsumed} />],
    ["Por pessoa", resumo.ticketPerPerson === null ? "—" : <Money key="ticket" value={resumo.ticketPerPerson} />],
  ];
  return (
    <dl className="cl-numeros">
      {numeros.map(([rotulo, valor]) => <div key={rotulo}><dt>{rotulo}</dt><dd>{valor}</dd></div>)}
    </dl>
  );
}

function Historico({ reservas, total }: { reservas: ReservaNoHistorico[]; total: number }) {
  if (reservas.length === 0) return <p className="rs-vazio">Nenhuma reserva deste cliente ainda.</p>;
  return (
    <>
      <ul className="cl-reservas" aria-label="Reservas do cliente">
        {reservas.map((r) => (
          <li key={r.id}>
            <div className="rs-cartao-topo">
              <Link className="rs-abrir" to={`/reservas/${encodeURIComponent(r.id)}`}>{r.code}</Link>
              <StatusBadge tone={SITUACAO[r.status].tom}>{SITUACAO[r.status].rotulo}</StatusBadge>
            </div>
            <div className="rs-cartao-dados">
              <span>{diaBr(r.date)} · {ROTULO_DO_TURNO[r.shift]}</span>
              <span>{r.typeName}</span>
              <span>{textoDePessoas(r.people)}</span>
              {r.total !== null && <span><Money value={r.total} /></span>}
            </div>
          </li>
        ))}
      </ul>
      {total > NO_HISTORICO && <p className="rs-sub">Mostrando as {NO_HISTORICO} reservas mais recentes de {total}.</p>}
    </>
  );
}
