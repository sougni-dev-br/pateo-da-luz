import type { PassagemDeEtapa } from "../../../api/reservationEvents";
import { momentoBr } from "../formato";
import { ETAPA } from "./formato";

export function HistoricoDoEvento({ passagens }: { passagens: PassagemDeEtapa[] }) {
  return (
    <section className="rs-secao" aria-labelledby="ev-historico-titulo">
      <h3 id="ev-historico-titulo">Histórico</h3>
      <ol className="rs-historico">
        {passagens.map((p) => (
          <li key={`${p.createdAt}-${p.toStatus}`}>
            <strong>{p.fromStatus ? `${ETAPA[p.fromStatus].rotulo} → ` : ""}{ETAPA[p.toStatus].rotulo}</strong>
            {p.reason && <span>{p.reason}</span>}
            <span className="rs-sub">{momentoBr(p.createdAt)}{p.userName ? ` · ${p.userName}` : ""}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
