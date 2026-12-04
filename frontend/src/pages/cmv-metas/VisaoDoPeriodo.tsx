import type { PeriodoMetasCmv } from "../../api/client";
import { Money } from "../../design-system";
import { Barra, pct, rotuloDoDesvio, Selo } from "./compartilhado";

/** "jan/26": nome curto do mês para os avisos. */
export const mesCurto = (mes: string) => {
  const [a, m] = mes.split("-").map(Number);
  return `${new Date(Date.UTC(a, m - 1, 1)).toLocaleDateString("pt-BR", { month: "short", timeZone: "UTC" }).replace(".", "")}/${String(a).slice(2)}`;
};

/** O que pode tornar o número do período menos firme, em palavras. Vazio quando não há nada a avisar. */
export function avisosDoPeriodo(p: PeriodoMetasCmv): string[] {
  const c = p.consolidado;
  const avisos: string[] = [];
  // Mês sem meta só tira a meta do período se teve faturamento; sem faturamento ele não pesa em nada.
  if (c.placar.semMeta > 0) {
    const quantos = c.placar.semMeta === 1 ? "1 mês do período não tem" : `${c.placar.semMeta} meses do período não têm`;
    avisos.push(c.meta
      ? `${quantos} meta geral, mas também não ${c.placar.semMeta === 1 ? "teve" : "tiveram"} faturamento: não pesa${c.placar.semMeta === 1 ? "" : "m"} na meta do período.`
      : `${quantos} meta geral: o período fica sem meta para comparar.`);
  }
  if (c.meses.compras > 0 && c.meses.cmvReal > 0) {
    avisos.push(`${c.meses.cmvReal} ${c.meses.cmvReal === 1 ? "mês entra" : "meses entram"} pelo CMV real do ciclo e ${c.meses.compras} por compras ÷ faturamento (sem ciclo contado).`);
  } else if (c.meses.compras > 0) {
    avisos.push("Nenhum mês do período tem ciclo de CMV real: o número é compras ÷ faturamento.");
  }
  const poucas = c.poucasNotas?.meses ?? [];
  if (poucas.length > 0) {
    const lista = poucas.map((m) => `${mesCurto(m.mes)} (${m.notas} ${m.notas === 1 ? "nota" : "notas"})`).join(", ");
    avisos.push(`Poucas notas de compra lançadas em ${lista}, contra ${Math.round(c.poucasNotas!.mediana)} num mês normal do período: as compras desses meses não estão todas no ERP e o CMV deles sai baixo.`);
  }
  if (p.incluiMesCorrente) avisos.push("O mês atual entra só até hoje e ainda vai mudar.");
  return avisos;
}

/**
 * Meses em cada situação. Mês com meta e sem faturamento não cai em nenhuma das três: aparece à parte,
 * para as contas fecharem com o total de meses.
 */
export function textoDoPlacar(p: PeriodoMetasCmv): string[] {
  const { verde, amarelo, vermelho, semMeta } = p.consolidado.placar;
  const semFaturamento = p.consolidado.meses.total - verde - amarelo - vermelho - semMeta;
  return [
    `${verde} dentro`, `${amarelo} em alerta`, `${vermelho} acima`,
    ...(semMeta > 0 ? [`${semMeta} sem meta`] : []),
    ...(semFaturamento > 0 ? [`${semFaturamento} sem faturamento`] : []),
  ];
}

const TOM_DO_PLACAR = ["mt-verde", "mt-amarelo", "mt-vermelho"];

/** Barra usa só meta, realizado e situação: o período vira uma "linha" com esses três. */
const linhaDoPeriodo = (p: PeriodoMetasCmv) => ({ meta: p.consolidado.meta, realizadoPercentual: p.consolidado.realizadoPercentual, status: p.consolidado.status });

/**
 * Vários meses juntos: o CMV do período (ponderado pelo faturamento, não a média dos percentuais), a meta do
 * período, quantos meses ficaram em cada situação (o mês a mês fica no bloco do histórico).
 */
export function VisaoDoPeriodo({ periodo }: { periodo: PeriodoMetasCmv }) {
  const c = periodo.consolidado;
  const avisos = avisosDoPeriodo(periodo);
  return (
    <>
      <div className="mt-resumo">
        <div className={`mt-destaque mt-${c.status.toLowerCase()}`}>
          <div className="mt-destaque-cabeca">
            <span className="mt-destaque-rotulo">CMV do período</span>
            <span className="mt-chip" title="Custo de cada mês somado e dividido pelo faturamento somado: mês fraco não pesa igual a mês forte">ponderado pelo faturamento</span>
          </div>
          <strong className="mt-destaque-valor">{pct(c.realizadoPercentual)}</strong>
          <div className="mt-destaque-meta">
            {/* Sem meta só quando falta meta em algum mês; com meta e sem faturamento, o selo diz isso. */}
            <Selo status={c.status} temMeta={c.placar.semMeta === 0} />
            {c.meta && c.realizadoPercentual == null && <span className="mt-sub">Meta {pct(c.meta.alvoPercentual)} · alerta {pct(c.meta.alertaPercentual)}</span>}
          </div>
          <Barra linha={linhaDoPeriodo(periodo)} />
        </div>
        <dl className="mt-numeros">
          <div><dt>Faturamento líquido</dt><dd><Money value={c.faturamento} /></dd></div>
          <div><dt>Compras no período</dt><dd><Money value={c.compras} /></dd></div>
          <div><dt>Compras ÷ faturamento</dt><dd>{pct(c.comprasSobreFaturamento)}</dd></div>
          {c.desvioEmReais != null && (
            <div className={c.desvioEmReais > 0 ? "mt-desvio is-acima" : "mt-desvio"} title="Soma, mês a mês, de (realizado − meta) × faturamento">
              <dt>{rotuloDoDesvio(c.desvioEmReais)} no período</dt>
              <dd><Money value={Math.abs(c.desvioEmReais)} /></dd>
              {(c.poucasNotas?.meses.length ?? 0) > 0 && <span className="mt-incompleto">inclui meses com poucas notas lançadas</span>}
            </div>
          )}
          <div>
            <dt>Meses na meta</dt>
            <dd className="mt-placar">
              {textoDoPlacar(periodo).map((texto, i) => <span key={texto} className={`mt-placar-item ${TOM_DO_PLACAR[i] ?? ""}`}>{texto}</span>)}
            </dd>
          </div>
        </dl>
      </div>

      {avisos.length > 0 && (
        <ul className="mt-avisos" aria-label="Sobre os números do período">
          {avisos.map((a) => <li key={a}>{a}</li>)}
        </ul>
      )}
    </>
  );
}
