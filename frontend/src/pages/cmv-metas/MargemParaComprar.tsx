import type { ProjecaoMetaCmv } from "../../api/client";
import { Money } from "../../design-system";
import { pct } from "./compartilhado";

/**
 * Quanto ainda dá para comprar no mês sem passar da meta — o número que decide a próxima compra.
 * Fica grande e sozinho; a conta que leva até ele abre só para quem quer ver.
 */
export function MargemParaComprar({ projecao, alvoPercentual }: { projecao: ProjecaoMetaCmv; alvoPercentual: number }) {
  if (projecao.margemParaComprar == null) return null;
  const estourou = projecao.margemParaComprar < 0;
  return (
    <section className={`mt-margem${estourou ? " is-estouro" : ""}`} aria-label="Margem para comprar">
      <div className="mt-margem-numero">
        <span className="mt-margem-rotulo">{estourou ? "Passou do teto em" : "Ainda dá para comprar"}</span>
        <strong><Money value={Math.abs(projecao.margemParaComprar)} /></strong>
      </div>
      <p className="mt-margem-frase">
        {estourou
          ? "No ritmo atual, as compras do mês já passam da meta, contando os pedidos em andamento."
          : "até o fim do mês sem passar da meta, contando os pedidos em andamento."}
      </p>
      <details className="mt-margem-conta">
        <summary>Como é calculado</summary>
        <dl>
          <div><dt>Faturamento previsto no mês</dt><dd><Money value={projecao.faturamentoProjetado} /></dd></div>
          <div><dt>Teto de compras na meta ({pct(alvoPercentual)})</dt><dd><Money value={projecao.tetoDeCompras} /></dd></div>
          <div><dt>Compras + pedidos em andamento</dt><dd><Money value={projecao.comprasComprometidas} /></dd></div>
        </dl>
        <p className="mt-sub">
          O faturamento previsto segue o ritmo até ontem, porque o do dia só entra à noite. O delivery costuma chegar
          com alguns dias de atraso, então a previsão tende a sair um pouco abaixo e a margem, um pouco menor.
        </p>
      </details>
    </section>
  );
}
