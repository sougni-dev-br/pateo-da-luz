import { useEffect, useState } from "react";
import { getDREEvolution, type DREEvolutionMonth } from "../../api/client";
import { Money } from "../../design-system";
import { MESES, type ConsultaDre } from "./periodo";

const pct = (v: number | null) => (v == null ? "—" : `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1, minimumFractionDigits: 1 })}%`);

/** Mês a mês de um trimestre, semestre ou ano: carrega à parte para não atrasar a tela principal. */
export function DREEvolucao({ consulta }: { consulta: Extract<ConsultaDre, { period: string }> }) {
  const [meses, setMeses] = useState<DREEvolutionMonth[] | null>(null);
  const [erro, setErro] = useState(false);
  const { year, period } = consulta;

  useEffect(() => {
    let vivo = true;
    setMeses(null);
    setErro(false);
    getDREEvolution({ year, period })
      .then((r) => { if (vivo) setMeses(r); })
      .catch(() => { if (vivo) setErro(true); });
    return () => { vivo = false; };
  }, [year, period]);

  const maior = Math.max(1, ...(meses ?? []).map((m) => Math.abs(m.lucroOperacional)));

  return (
    <section className="dre-evolution" aria-labelledby="dre-evolution-title">
      <h2 id="dre-evolution-title" className="dre-evolution__title">Mês a mês</h2>
      {erro ? (
        <p className="text-muted">Não foi possível carregar a evolução mensal.</p>
      ) : !meses ? (
        <p className="text-muted dre-drill-state">Calculando cada mês...</p>
      ) : (
        <div className="dre-evolution__scroll">
          <table className="dre-evolution__table">
            <thead>
              <tr>
                <th>Mês</th>
                <th className="text-right">Lucro operacional</th>
                <th className="text-right">Margem</th>
                <th className="text-right">Receita bruta</th>
                <th className="text-right">CMV</th>
                <th className="text-right">Despesas</th>
              </tr>
            </thead>
            <tbody>
              {meses.map((m) => (
                <tr key={`${m.year}-${m.month}`}>
                  <th scope="row">{MESES[m.month - 1].slice(0, 3)}/{String(m.year).slice(2)}</th>
                  <td className={`text-right ${m.lucroOperacional < 0 ? "text-danger" : "text-success"}`}>
                    <Money value={m.lucroOperacional} />
                    <span
                      aria-hidden="true"
                      className={`dre-evolution__bar${m.lucroOperacional < 0 ? " is-negative" : ""}`}
                      style={{ width: `${(Math.abs(m.lucroOperacional) / maior) * 100}%` }}
                    />
                  </td>
                  <td className="text-right text-muted">{pct(m.margem)}</td>
                  <td className="text-right"><Money value={m.receitaBruta} /></td>
                  <td className="text-right">
                    <Money value={m.cmv} />
                    <span className="dre-evolution__sub">{pct(m.cmvPercent)}</span>
                  </td>
                  <td className="text-right"><Money value={m.despesas} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
