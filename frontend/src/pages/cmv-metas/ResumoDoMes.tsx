import type { LinhaPainelMetaCmv, PainelMetasCmv } from "../../api/client";
import { Money } from "../../design-system";
import { Barra, dataCurta, desvioEmReais, pct, rotuloDoDesvio, Selo } from "./compartilhado";

type Props = {
  painel: PainelMetasCmv;
  geral: LinhaPainelMetaCmv;
  verPedidos: boolean;
  onAlternarPedidos: () => void;
};

/**
 * Topo da tela: o CMV do mês em destaque e os números que o explicam. Cada número aparece uma vez só:
 * o "outro" jeito de medir (CMV real ou compras ÷ faturamento) só entra quando existe e não é o destaque.
 */
export function ResumoDoMes({ painel, geral, verPedidos, onAlternarPedidos }: Props) {
  const peloCiclo = geral.base === "CMV_REAL";
  const desvio = desvioEmReais(geral.realizadoPercentual, geral.meta?.alvoPercentual, painel.faturamento);
  const ciclo = painel.cmvRealCiclo;
  // No mês corrente, até onde os números valem; nos outros, o mês inteiro (que pode ainda não estar fechado).
  const periodo = painel.mesCorrente ? `até ${dataCurta(painel.ateODia)}` : "mês inteiro";
  const chip = peloCiclo
    ? `CMV real · ciclo ${ciclo?.status === "CLOSED" ? "fechado" : "em aberto"}`
    : "compras ÷ faturamento";
  return (
    <div className="mt-resumo">
      <div className={`mt-destaque mt-${geral.status.toLowerCase()}`}>
        <div className="mt-destaque-cabeca">
          <span className="mt-destaque-rotulo">CMV do mês</span>
          <span className="mt-chip" title={peloCiclo ? "CMV real do ciclo contado; em aberto, ele ainda pode mudar" : "Compras ÷ faturamento, enquanto o ciclo não tem contagem"}>
            {chip}
          </span>
          <span className="mt-sub">{periodo}</span>
        </div>
        <strong className="mt-destaque-valor">{pct(geral.realizadoPercentual)}</strong>
        <div className="mt-destaque-meta">
          <Selo status={geral.status} temMeta={Boolean(geral.meta)} />
          {!geral.meta && <span className="mt-sub">Cadastre a meta geral para acompanhar o mês.</span>}
          {/* Sem realizado a barra não aparece, mas a meta continua escrita. */}
          {geral.meta && geral.realizadoPercentual == null && (
            <span className="mt-sub">Meta {pct(geral.meta.alvoPercentual)} · alerta {pct(geral.meta.alertaPercentual)}</span>
          )}
        </div>
        <Barra linha={geral} />
      </div>
      <dl className="mt-numeros">
        <div><dt>Faturamento líquido</dt><dd><Money value={painel.faturamento} /></dd></div>
        <div><dt>Compras no mês</dt><dd><Money value={geral.compras} /></dd></div>
        <div>
          <dt>Pedidos em andamento</dt>
          <dd><Money value={geral.pedidosAbertos} /></dd>
          {painel.pedidos && (
            <button type="button" className="mt-link" aria-expanded={verPedidos} aria-controls="mt-detalhe-pedidos" onClick={onAlternarPedidos}>
              {verPedidos ? "Esconder pedidos" : `Ver pedidos (${painel.pedidos.contados.length} na conta)`}
            </button>
          )}
        </div>
        {/* Com o ciclo no destaque, compras ÷ faturamento fica de apoio; sem ciclo, ele já é o destaque. */}
        {peloCiclo && <div><dt>Compras ÷ faturamento</dt><dd>{pct(geral.comprasSobreFaturamento)}</dd></div>}
        {/* Em R$: quanto o CMV acima (ou abaixo) da meta custou no faturamento do mês. */}
        {desvio != null && (
          <div className={desvio > 0 ? "mt-desvio is-acima" : "mt-desvio"}>
            <dt>{rotuloDoDesvio(desvio)}{painel.mesCorrente ? " até agora" : ""}</dt>
            <dd><Money value={Math.abs(desvio)} /></dd>
          </div>
        )}
      </dl>
    </div>
  );
}
