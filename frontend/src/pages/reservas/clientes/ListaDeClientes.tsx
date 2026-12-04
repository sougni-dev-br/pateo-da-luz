import { Link } from "react-router-dom";

import type { ClienteDaLista } from "../../../api/customers";
import { StatusBadge } from "../../../design-system";
import { telefoneLegivel } from "../formato";
import { aniversario } from "./filtros";

/** Busca em uso, para o "Voltar à lista" da ficha devolver a mesma tela. */
export type Voltar = { search: string; q: string; tag: string };

const Nome = ({ c, voltar }: { c: ClienteDaLista; voltar: Voltar }) => (
  <Link className="rs-abrir" to={`/reservas/clientes/${encodeURIComponent(c.id)}`} state={{ voltar }}>{c.name}</Link>
);
const Aceite = ({ c }: { c: ClienteDaLista }) => (
  <StatusBadge tone={c.marketingConsent ? "success" : "neutral"}>{c.marketingConsent ? "Aceita" : "Não aceita"}</StatusBadge>
);
export const Tags = ({ tags }: { tags: string[] }) => <span className="cl-tags">{tags.map((t) => <span key={t} className="cl-tag">{t}</span>)}</span>;
const lugar = (c: ClienteDaLista) => [c.neighborhood, c.city].filter(Boolean).join(", ");

/** Tabela no computador, cartões no celular: o CSS mostra um dos dois. */
export function ListaDeClientes({ clientes, voltar }: { clientes: ClienteDaLista[]; voltar: Voltar }) {
  return (
    <>
      <div className="table-wrap rs-tabela">
        <table aria-label="Clientes">
          <thead><tr><th>Cliente</th><th>Telefone</th><th>Aniversário</th><th>Origem</th><th>Cidade</th><th>Divulgação</th></tr></thead>
          <tbody>
            {clientes.map((c) => (
              <tr key={c.id}>
                <td><span className="rs-celula"><strong><Nome c={c} voltar={voltar} /></strong>{c.companyName && <small>{c.companyName}</small>}<Tags tags={c.tags} /></span></td>
                <td className="cl-numero">{telefoneLegivel(c.phone) || "—"}</td>
                <td className="cl-numero">{aniversario(c.birthDay, c.birthMonth) || "—"}</td>
                <td>{c.source?.name ?? "—"}</td>
                <td>{lugar(c) || "—"}</td>
                <td><Aceite c={c} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="rs-cartoes" aria-label="Clientes em cartões">
        {clientes.map((c) => (
          <li key={c.id} className="rs-cartao">
            <div className="rs-cartao-topo"><strong className="rs-cartao-nome"><Nome c={c} voltar={voltar} /></strong><Aceite c={c} /></div>
            <div className="rs-cartao-dados">
              <span className="cl-numero">{telefoneLegivel(c.phone) || "sem telefone"}</span>
              {c.companyName && <span>{c.companyName}</span>}
              {c.birthDay !== null && <span>Aniversário {aniversario(c.birthDay, c.birthMonth)}</span>}
              {c.source && <span>{c.source.name}</span>}
              {lugar(c) && <span>{lugar(c)}</span>}
            </div>
            <Tags tags={c.tags} />
          </li>
        ))}
      </ul>
    </>
  );
}
