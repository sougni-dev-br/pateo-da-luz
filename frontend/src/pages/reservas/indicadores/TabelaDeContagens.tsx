import type { Contagem } from "../../../api/reservationIndicators";

export type Linha = Contagem & { chave: string; nome: string };

const COLUNAS: Array<{ campo: keyof Contagem; rotulo: string }> = [
  { campo: "reservations", rotulo: "Reservas" },
  { campo: "visits", rotulo: "Visitas" },
  { campo: "noShows", rotulo: "Não compareceram" },
  { campo: "cancelled", rotulo: "Canceladas" },
];

/** Tabela no computador, cartões no celular: o CSS mostra um dos dois. */
export function TabelaDeContagens({ titulo, coluna, linhas }: { titulo: string; coluna: string; linhas: Linha[] }) {
  return (
    <section className="in-bloco" aria-label={titulo}>
      <h2 className="in-titulo">{titulo}</h2>
      <div className="table-wrap rs-tabela">
        <table aria-label={titulo}>
          <thead><tr><th>{coluna}</th>{COLUNAS.map((c) => <th key={c.campo} className="in-numero">{c.rotulo}</th>)}</tr></thead>
          <tbody>
            {linhas.map((l) => (
              <tr key={l.chave}><td>{l.nome}</td>{COLUNAS.map((c) => <td key={c.campo} className="in-numero">{l[c.campo]}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="rs-cartoes" aria-label={`${titulo} em cartões`}>
        {linhas.map((l) => (
          <li key={l.chave} className="rs-cartao">
            <strong className="rs-cartao-nome">{l.nome}</strong>
            <dl className="in-pares">{COLUNAS.map((c) => <div key={c.campo}><dt>{c.rotulo}</dt><dd>{l[c.campo]}</dd></div>)}</dl>
          </li>
        ))}
      </ul>
    </section>
  );
}
