export function ListaDeTotais({ titulo, linhas }: { titulo: string; linhas: Array<{ nome: string; total: number }> }) {
  return (
    <section className="in-bloco" aria-label={titulo}>
      <h2 className="in-titulo">{titulo}</h2>
      <dl className="in-totais">{linhas.map((l) => <div key={l.nome}><dt>{l.nome}</dt><dd>{l.total}</dd></div>)}</dl>
    </section>
  );
}
