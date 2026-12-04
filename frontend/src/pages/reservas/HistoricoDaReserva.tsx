import type { PassagemDeStatus } from "../../api/reservations";
import { SITUACAO, momentoBr } from "./formato";

export function HistoricoDaReserva({ passagens }: { passagens: PassagemDeStatus[] }) {
  return (
    <section className="rs-secao" aria-labelledby="rs-historico-titulo">
      <h3 id="rs-historico-titulo">Histórico</h3>
      <ol className="rs-historico">
        {passagens.map((p) => (
          <li key={`${p.createdAt}-${p.toStatus}`}>
            <strong>{SITUACAO[p.toStatus].rotulo}</strong>
            <span className="rs-sub">{[momentoBr(p.createdAt), p.userName].filter(Boolean).join(" · ")}</span>
            {p.reason && <span>{p.reason}</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}
