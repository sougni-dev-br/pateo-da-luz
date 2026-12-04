import type { DivisaoCmv, LinhaPainelMetaCmv, PainelMetasCmv } from "../../api/client";
import { Alert, Money } from "../../design-system";
import { Barra, desvioEmReais, pct, rotuloDoDesvio, Selo } from "./compartilhado";

type Props = {
  painel: PainelMetasCmv;
  /** Abre o formulário de meta já com a divisão escolhida. */
  onDefinirMeta: (divisao: DivisaoCmv) => void;
  /** Leva até o bloco das regras de rateio. */
  onVerRegras: () => void;
};

const participacao = (parte: number, total: number) => (total > 0 ? Math.round((parte / total) * 1000) / 10 : null);

function CartaoDivisao({ linha, faturamentoLoja, onDefinirMeta }: { linha: LinhaPainelMetaCmv; faturamentoLoja: number; onDefinirMeta: () => void }) {
  const fatia = participacao(linha.faturamento, faturamentoLoja);
  const margem = linha.projecao?.margemParaComprar ?? null;
  const desvio = desvioEmReais(linha.realizadoPercentual, linha.meta?.alvoPercentual, linha.faturamento);
  return (
    <li className={`mt-div mt-div--${(linha.divisao ?? "").toLowerCase()}`}>
      <div className="mt-div-cabeca">
        <h4 className="mt-div-nome">{linha.nome}</h4>
        {linha.meta && <Selo status={linha.status} temMeta />}
      </div>
      <strong className="mt-div-valor">{pct(linha.realizadoPercentual)}</strong>
      {linha.meta ? (
        <>
          <Barra linha={linha} legenda={false} />
          <span className="mt-sub">
            Meta {pct(linha.meta.alvoPercentual)}
            {margem != null && <> · {margem < 0 ? "passou em " : "ainda dá "}<Money value={Math.abs(margem)} decimals={0} /></>}
          </span>
        </>
      ) : (
        <button type="button" className="mt-link" onClick={onDefinirMeta} aria-label={`Definir meta para ${linha.nome}`}>Definir meta</button>
      )}
      <dl className="mt-div-numeros">
        <div><dt>Faturamento</dt><dd><Money value={linha.faturamento} decimals={0} /></dd></div>
        {fatia != null && <div><dt>Peso na loja</dt><dd>{pct(fatia)}</dd></div>}
        <div><dt>Custo</dt><dd><Money value={linha.compras} decimals={0} /></dd></div>
        {desvio != null && <div className={desvio > 0 ? "mt-desvio is-acima" : "mt-desvio"}><dt>{rotuloDoDesvio(desvio)}</dt><dd><Money value={Math.abs(desvio)} decimals={0} /></dd></div>}
      </dl>
    </li>
  );
}

/**
 * As cinco divisões da loja lado a lado: o CMV de cada uma (custo ÷ faturamento dela), quanto ela pesa no
 * faturamento e, com meta, a situação e a margem. O que ficou sem divisão aparece logo embaixo.
 */
export function DivisoesDoMes({ painel, onDefinirMeta, onVerRegras }: Props) {
  const linhas = painel.linhas.filter((l) => l.escopo === "DIVISAO");
  if (linhas.length === 0) return null;
  const fora = painel.divisoes;
  const temFora = Boolean(fora && (fora.comprasSemDivisao > 0 || fora.pedidosSemDivisao > 0 || fora.faturamentoNaoDividido > 0));
  return (
    <section className="mt-bloco" aria-labelledby="mt-divisoes-titulo">
      <div className="mt-bloco-cabeca">
        <h3 id="mt-divisoes-titulo">Divisões da loja</h3>
        <span className="mt-sub">CMV de cada uma: custo dela ÷ faturamento dela</span>
      </div>
      <ul className="mt-divs">
        {linhas.map((l) => (
          <CartaoDivisao key={l.divisao} linha={l} faturamentoLoja={painel.faturamento} onDefinirMeta={() => l.divisao && onDefinirMeta(l.divisao)} />
        ))}
      </ul>
      <div className="mt-divs-rodape">
        <details className="mt-como">
          <summary>Como o CMV é calculado e dividido</summary>
          <ul>
            <li>
              <strong>A base.</strong> Com o ciclo do mês já contado, o CMV geral é o CMV real do ciclo. Antes disso, e sempre nas
              divisões, é compras ÷ faturamento, para acompanhar o caminho.
            </li>
            <li>
              <strong>O faturamento de cada divisão.</strong> Bebida vai toda para o Bar e eventos para o Buffet; o salão se divide
              pelos itens vendidos no PDV.
            </li>
            <li>
              <strong>O custo de cada divisão.</strong> Cada produto segue a regra de rateio mais específica que tiver: a dele, a da
              subcategoria, a da categoria ou a da categoria do DRE.
            </li>
            <li>
              <strong>O Delivery.</strong> Leva a parte do custo da cozinha e da pizzaria proporcional ao que vendeu de
              comida{fora?.fatiaDelivery != null && ` (${pct(Math.round(fora.fatiaDelivery * 1000) / 10)} neste mês)`}.
            </li>
          </ul>
        </details>
        <button type="button" className="mt-link" aria-controls="mt-regras" onClick={onVerRegras}>Ver as regras de rateio</button>
      </div>
      {temFora && fora && (
        <Alert tone="warning">
          {(fora.comprasSemDivisao > 0 || fora.pedidosSemDivisao > 0) && <>
            <Money value={fora.comprasSemDivisao} /> de compras
            {fora.pedidosSemDivisao > 0 && <> e <Money value={fora.pedidosSemDivisao} /> em pedidos</>}
            {" "}({fora.produtosSemDivisao} {fora.produtosSemDivisao === 1 ? "produto" : "produtos"}) ainda sem regra de rateio: entram no Geral, mas em nenhuma divisão.{" "}
          </>}
          {fora.faturamentoNaoDividido > 0 && <><Money value={fora.faturamentoNaoDividido} /> de faturamento sem divisão (canal desconhecido ou salão sem itens do PDV). </>}
        </Alert>
      )}
    </section>
  );
}
