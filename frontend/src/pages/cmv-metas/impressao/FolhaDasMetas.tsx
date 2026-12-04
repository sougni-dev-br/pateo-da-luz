import type { AltaMetaCmv, AnalisePeriodoMetasCmv, ItemComparadoMetaCmv, PrecoOuQuantidadeMetaCmv, HistoricoMetaCmv, PainelMetasCmv, PeriodoMetasCmv, RankingMetaCmv, ResumoComparadoMetaCmv, StatusMetaCmv, VisoesMetaCmv } from "../../../api/client";
import { motivoIncompleto } from "../compartilhado";
import { dataCurta, desvioEmReais, pct, rotuloDoDesvio, textoDaSituacao } from "../compartilhado";
import { HistoricoGrafico } from "../HistoricoGrafico";
import { avisosDoPeriodo, mesCurto, textoDoPlacar } from "../VisaoDoPeriodo";
import { nomeDoMes } from "../TabelaDoHistorico";
import { nomeDoPeriodo } from "../periodo";
import { fraseDoPreco, passosDaPonte } from "../PrecoOuQuantidade";
import "./folhaDasMetas.css";

// Folha das Metas de CMV para papel ou PDF (A4): o mês (resumo, divisões, histórico e onde foram as compras)
// ou o período (resumo somado, avisos, mês a mês e, para decisão, divisões, comparativos, maiores altas e
// preço ou quantidade).
// Cores só de apoio: toda situação vai escrita.

export type ConteudoDaFolha =
  | { tipo: "mes"; painel: PainelMetasCmv; visoes: VisoesMetaCmv | null }
  | { tipo: "periodo"; periodo: PeriodoMetasCmv; analise: AnalisePeriodoMetasCmv | null };

type Props = { conteudo: ConteudoDaFolha; geradoPor: string; geradoEm: Date };

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const pontos = (v: number) => `${Math.abs(v).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} ${Math.abs(v) === 1 ? "ponto" : "pontos"}`;
const maiuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** Desvio com sinal, em texto: "+ R$ 3.000,00" acima da meta, "− R$ 2.000,00" abaixo. */
const desvioEmTexto = (v: number | null) => (v == null ? "sem meta" : `${v > 0 ? "+" : "−"} ${brl(Math.abs(v))}`);
const intervalo = (de: string, ate: string) => (de === ate ? mesCurto(de) : `${mesCurto(de)} a ${mesCurto(ate)}`);
const quando = (d: Date) => `${d.toLocaleDateString("pt-BR")} às ${d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;

/** Uma frase que diz como foi: CMV, meta e quanto acima ou abaixo dela. */
export function fraseDoResultado(realizado: number | null, meta: { alvoPercentual: number; alertaPercentual: number } | null, status: StatusMetaCmv, sujeito: string): string {
  if (realizado == null) return `${sujeito}: sem faturamento para medir o CMV.`;
  if (!meta) return `${sujeito}: CMV de ${pct(realizado)}, sem meta geral para comparar.`;
  const diferenca = realizado - meta.alvoPercentual;
  const comoFicou = diferenca > 0 ? `Acima da meta por ${pontos(diferenca)}`
    : diferenca < 0 ? `${textoDaSituacao(status, true)}, ${pontos(diferenca)} abaixo da meta`
    : "Exatamente na meta";
  return `${sujeito}: CMV de ${pct(realizado)} contra a meta de ${pct(meta.alvoPercentual)} (alerta em ${pct(meta.alertaPercentual)}). ${comoFicou}.`;
}

function Topo({ titulo, apoio, geradoPor, geradoEm }: { titulo: string; apoio: string; geradoPor: string; geradoEm: Date }) {
  return (
    <header className="fmt-topo">
      <p className="fmt-casa">Pateo da Luz · Metas de CMV</p>
      <h1>{titulo}</h1>
      <p className="fmt-apoio">{apoio}</p>
      <p className="fmt-gerado">Gerado em {quando(geradoEm)}{geradoPor ? ` por ${geradoPor}` : ""}</p>
    </header>
  );
}

/** Rótulo e valor; o terceiro item marca valor em texto (mais longo), que sai em letra menor. */
function Numeros({ itens }: { itens: Array<[string, string, "texto"?]> }) {
  return (
    <dl className="fmt-numeros">
      {itens.map(([rotulo, valor, tipo]) => <div key={rotulo}><dt>{rotulo}</dt><dd className={tipo === "texto" ? "fmt-texto" : undefined}>{valor}</dd></div>)}
    </dl>
  );
}

function TabelaMensal({ historico }: { historico: HistoricoMetaCmv[] }) {
  return (
    <table className="fmt-tabela fmt-mensal">
      <thead><tr><th scope="col">Mês</th><th scope="col">Faturamento</th><th scope="col">Compras</th><th scope="col">Realizado</th><th scope="col">Base</th><th scope="col">Meta</th><th scope="col">Situação</th></tr></thead>
      <tbody>
        {historico.map((h) => (
          <tr key={h.mes}>
            <th scope="row">{maiuscula(nomeDoMes(h.mes))}</th>
            <td>{brl(h.faturamento)}</td>
            <td>{brl(h.compras)}</td>
            <td>{pct(h.realizadoPercentual)}</td>
            <td>{h.base === "CMV_REAL" ? "CMV real" : "compras"}</td>
            <td>{pct(h.alvoPercentual)}</td>
            <td>{textoDaSituacao(h.status, h.alvoPercentual != null)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const variacao = (atual: number, anterior: number) =>
  anterior > 0 ? `${atual >= anterior ? "+" : "−"}${Math.abs(((atual - anterior) / anterior) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%` : atual > 0 ? "novo" : "—";

function Ranking({ titulo, ranking, limite = 8 }: { titulo: string; ranking: RankingMetaCmv; limite?: number }) {
  const linhas = ranking.linhas.slice(0, limite);
  if (linhas.length === 0) return null;
  return (
    <table className="fmt-tabela fmt-ranking">
      <thead><tr><th scope="col">{titulo}</th><th scope="col">Compras</th><th scope="col">Mês anterior</th><th scope="col">Variação</th><th scope="col">Peso</th></tr></thead>
      <tbody>
        {linhas.map((l) => (
          <tr key={l.id ?? l.nome}>
            <th scope="row">{l.nome}</th>
            <td>{brl(l.compras)}</td>
            <td>{brl(l.comprasAnterior)}</td>
            <td>{variacao(l.compras, l.comprasAnterior)}</td>
            <td>{ranking.total > 0 ? pct((l.compras / ranking.total) * 100) : "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function FolhaDoMes({ painel, visoes, geradoPor, geradoEm }: { painel: PainelMetasCmv; visoes: VisoesMetaCmv | null; geradoPor: string; geradoEm: Date }) {
  const geral = painel.linhas.find((l) => l.escopo === "GERAL");
  if (!geral) return null;
  const divisoes = painel.linhas.filter((l) => l.escopo === "DIVISAO");
  const base = geral.base === "CMV_REAL" ? `CMV real do ciclo ${painel.cmvRealCiclo?.status === "CLOSED" ? "fechado" : "em aberto"}` : "compras ÷ faturamento (sem ciclo contado)";
  const p = geral.projecao;
  const desvio = desvioEmReais(geral.realizadoPercentual, geral.meta?.alvoPercentual, painel.faturamento);
  return (
    <>
      <Topo
        titulo={maiuscula(nomeDoMes(painel.mes))}
        apoio={`${painel.mesCorrente ? `Mês em andamento, números até ${dataCurta(painel.ateODia)}` : "Mês inteiro"} · medido por ${base}`}
        geradoPor={geradoPor}
        geradoEm={geradoEm}
      />
      <p className="fmt-veredito">{fraseDoResultado(geral.realizadoPercentual, geral.meta, geral.status, "No mês")}</p>
      <Numeros itens={[
        ["Faturamento líquido", brl(painel.faturamento)],
        ["Compras de CMV", brl(geral.compras)],
        ["Compras ÷ faturamento", pct(geral.comprasSobreFaturamento)],
        ["Pedidos em andamento", brl(geral.pedidosAbertos)],
        ...(desvio != null ? [[`${rotuloDoDesvio(desvio)}${painel.mesCorrente ? " até agora" : ""}`, brl(Math.abs(desvio))] as [string, string]] : []),
      ]} />
      {p && p.faturamentoProjetado != null && (
        <section>
          <h2>Projeção do fim do mês</h2>
          <Numeros itens={[
            ["Faturamento projetado", brl(p.faturamentoProjetado)],
            ["Compras + pedidos", brl(p.comprasComprometidas)],
            ["CMV projetado", pct(p.percentualProjetado)],
            [p.margemParaComprar != null && p.margemParaComprar < 0 ? "Passou do teto em" : "Ainda dá para comprar", p.margemParaComprar == null ? "—" : brl(Math.abs(p.margemParaComprar))],
          ]} />
        </section>
      )}
      <section>
        <h2>Divisões da loja</h2>
        <table className="fmt-tabela">
          <thead><tr><th scope="col">Divisão</th><th scope="col">Faturamento</th><th scope="col">Compras</th><th scope="col">Realizado</th><th scope="col">Meta</th><th scope="col">Além da meta</th><th scope="col">Situação</th></tr></thead>
          <tbody>
            {divisoes.map((d) => (
              <tr key={d.divisao ?? d.nome}>
                <th scope="row">{d.nome}</th>
                <td>{brl(d.faturamento)}</td>
                <td>{brl(d.compras)}</td>
                <td>{pct(d.realizadoPercentual)}</td>
                <td>{pct(d.meta?.alvoPercentual)}</td>
                <td>{desvioEmTexto(desvioEmReais(d.realizadoPercentual, d.meta?.alvoPercentual, d.faturamento))}</td>
                <td>{textoDaSituacao(d.status, Boolean(d.meta))}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {painel.divisoes && painel.divisoes.comprasSemDivisao > 0 && (
          <p className="fmt-nota">{brl(painel.divisoes.comprasSemDivisao)} em compras de {painel.divisoes.produtosSemDivisao} produto(s) sem regra de rateio ficaram fora das divisões.</p>
        )}
      </section>
      <section className="fmt-quebra-evitar">
        <h2>Últimos 6 meses (geral)</h2>
        <div className="fmt-grafico"><HistoricoGrafico historico={painel.historico} /></div>
        <TabelaMensal historico={painel.historico} />
      </section>
      {visoes && (
        <section>
          <h2>Onde foram as compras de CMV {visoes.mesCorrente ? `(até o dia ${visoes.comparacaoAteODia}, contra o mesmo trecho do mês anterior)` : "(contra o mês anterior)"}</h2>
          <Ranking titulo="Categoria" ranking={visoes.distribuicao.categoria} />
          <Ranking titulo="Fornecedor" ranking={visoes.distribuicao.fornecedor} />
        </section>
      )}
    </>
  );
}

function DivisoesDoPeriodo({ analise }: { analise: AnalisePeriodoMetasCmv }) {
  return (
    <section>
      <h2>Divisões no período</h2>
      <table className="fmt-tabela">
        <thead><tr><th scope="col">Divisão</th><th scope="col">Faturamento</th><th scope="col">Custo</th><th scope="col">Realizado</th><th scope="col">Meta</th><th scope="col">Além da meta</th><th scope="col">Situação</th></tr></thead>
        <tbody>
          {analise.divisoes.map((d) => (
            <tr key={d.divisao}>
              <th scope="row">{d.nome}</th>
              <td>{brl(d.faturamento)}</td>
              <td>{brl(d.compras)}</td>
              <td>{pct(d.realizadoPercentual)}{(d.comprasSemFaturamento ?? 0) > 0 ? ` (sem ${brl(d.comprasSemFaturamento!)} de meses sem faturamento)` : ""}</td>
              <td>{d.meta ? pct(d.meta.alvoPercentual) : d.mesesSemMeta > 0 ? `falta em ${d.mesesSemMeta} ${d.mesesSemMeta === 1 ? "mês" : "meses"}` : "—"}</td>
              <td>{desvioEmTexto(d.desvioEmReais)}</td>
              <td>{textoDaSituacao(d.status, d.mesesSemMeta === 0 && d.meta != null)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {analise.comprasSemDivisao > 0 && <p className="fmt-nota">{brl(analise.comprasSemDivisao)} em compras de produtos sem regra de rateio ficaram fora das divisões.</p>}
    </section>
  );
}

function Comparacao({ periodo, analise }: { periodo: PeriodoMetasCmv; analise: AnalisePeriodoMetasCmv }) {
  const este = periodo.consolidado;
  const esteIncompleto = motivoIncompleto({ poucasNotas: este.poucasNotas });
  const linha = (rotulo: string, r: ResumoComparadoMetaCmv) => {
    const incompleto = motivoIncompleto(r);
    const dif = !incompleto && !esteIncompleto && este.realizadoPercentual != null && r.realizadoPercentual != null ? este.realizadoPercentual - r.realizadoPercentual : null;
    return { rotulo, r, incompleto, dif };
  };
  const { anterior, anoAnterior } = analise.comparativos;
  const linhas = [linha(`Período anterior (${intervalo(anterior.de, anterior.ate)})`, anterior), linha(`Ano anterior (${intervalo(anoAnterior.de, anoAnterior.ate)})`, anoAnterior)];
  return (
    <section className="fmt-quebra-evitar">
      <h2>Comparado com</h2>
      <table className="fmt-tabela fmt-comparacao">
        <thead><tr><th scope="col">Período</th><th scope="col">Faturamento</th><th scope="col">Compras</th><th scope="col">CMV</th><th scope="col">Este período</th></tr></thead>
        <tbody>
          <tr><th scope="row">Este período ({intervalo(periodo.de, periodo.ate)}){esteIncompleto ? ` · ${esteIncompleto}` : ""}</th><td>{brl(este.faturamento)}</td><td>{brl(este.compras)}</td><td>{pct(este.realizadoPercentual)}</td><td>—</td></tr>
          {linhas.map((l) => (
            <tr key={l.rotulo}>
              <th scope="row">{l.rotulo}{l.incompleto ? ` · ${l.incompleto}` : ""}</th>
              <td>{brl(l.r.faturamento)}</td>
              <td>{brl(l.r.compras)}</td>
              <td>{pct(l.r.realizadoPercentual)}</td>
              <td>{l.dif == null ? "não comparável" : `${l.dif > 0 ? "+" : l.dif < 0 ? "−" : ""}${Math.abs(l.dif).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} pts`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function TabelaDeAltas({ titulo, altas }: { titulo: string; altas: AltaMetaCmv[] }) {
  if (altas.length === 0) return null;
  return (
    <table className="fmt-tabela fmt-ranking">
      <thead><tr><th scope="col">{titulo}</th><th scope="col">Antes</th><th scope="col">Agora</th><th scope="col">Aumento</th></tr></thead>
      <tbody>
        {altas.slice(0, 6).map((a) => (
          <tr key={a.id ?? a.nome}><th scope="row">{a.nome}</th><td>{brl(a.comprasAnterior)}</td><td>{brl(a.compras)}</td><td>+ {brl(a.aumento)}</td></tr>
        ))}
      </tbody>
    </table>
  );
}

const comSinal = (v: number) => (Math.abs(v) < 0.5 ? brl(0) : `${v > 0 ? "+" : "−"} ${brl(Math.abs(v))}`);

function TabelaDePrecos({ titulo, itens, pelaQuantidade = false }: { titulo: string; itens: ItemComparadoMetaCmv[]; pelaQuantidade?: boolean }) {
  if (itens.length === 0) return null;
  const n = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
  return (
    <table className="fmt-tabela fmt-ranking">
      <thead><tr><th scope="col">{titulo}</th><th scope="col">Preço médio</th><th scope="col">Quantidade</th><th scope="col">{pelaQuantidade ? "Pela quantidade" : "Pelo preço"}</th></tr></thead>
      <tbody>
        {itens.slice(0, 6).map((i) => (
          <tr key={i.produtoId}>
            <th scope="row">{i.nome}</th>
            <td>{brl(i.precoAnterior)} → {brl(i.precoAtual)}/{i.unidade.toLowerCase()}</td>
            <td>{n(i.quantidadeAnterior)} → {n(i.quantidadeAtual)} {i.unidade.toLowerCase()}</td>
            <td>{comSinal(pelaQuantidade ? i.efeitoQuantidade : i.efeitoPreco)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function PrecoOuQuantidadeNaFolha({ p, faturamento, comparacao }: { p: PrecoOuQuantidadeMetaCmv; faturamento: number; comparacao: string }) {
  return (
    <section>
      <h2>Preço ou quantidade? (contra {comparacao})</h2>
      <p className="fmt-nota">{fraseDoPreco(p, faturamento)}</p>
      <table className="fmt-tabela fmt-comparacao">
        <tbody>
          <tr><th scope="row">Compras antes</th><td>{brl(p.comprasAnterior)}</td></tr>
          {passosDaPonte(p).map((x) => <tr key={x.rotulo}><th scope="row">{x.rotulo}{x.detalhe ? ` (${x.detalhe})` : ""}</th><td>{comSinal(x.valor)}</td></tr>)}
          <tr><th scope="row">Compras agora</th><td>{brl(p.comprasAtual)}</td></tr>
        </tbody>
      </table>
      <TabelaDePrecos titulo="Subiram de preço" itens={p.maisSubiram} />
      <TabelaDePrecos titulo="Caíram de preço" itens={p.maisCairam} />
      <TabelaDePrecos titulo="Mais comprados" itens={p.maisCompraram} pelaQuantidade />
      {p.semSeparacao.itens.length > 0 && (
        <p className="fmt-nota">Sem separação, conferir as notas: {p.semSeparacao.itens.slice(0, 8).map((i) => i.nome).join(", ")}{p.semSeparacao.itens.length > 8 ? ` e mais ${p.semSeparacao.itens.length - 8}` : ""}.</p>
      )}
    </section>
  );
}

function FolhaDoPeriodo({ periodo, analise, geradoPor, geradoEm }: { periodo: PeriodoMetasCmv; analise: AnalisePeriodoMetasCmv | null; geradoPor: string; geradoEm: Date }) {
  const c = periodo.consolidado;
  const avisos = avisosDoPeriodo(periodo);
  return (
    <>
      <Topo
        titulo={nomeDoPeriodo(periodo)}
        apoio="CMV do período = custo de cada mês somado ÷ faturamento somado (ponderado pelo faturamento). Meta do período ponderada do mesmo jeito."
        geradoPor={geradoPor}
        geradoEm={geradoEm}
      />
      <p className="fmt-veredito">{fraseDoResultado(c.realizadoPercentual, c.meta, c.status, "No período")}</p>
      <Numeros itens={[
        ["Faturamento líquido", brl(c.faturamento)],
        ["Compras de CMV", brl(c.compras)],
        ["Compras ÷ faturamento", pct(c.comprasSobreFaturamento)],
        ...(c.desvioEmReais != null ? [[`${rotuloDoDesvio(c.desvioEmReais)} no período`, brl(Math.abs(c.desvioEmReais))] as [string, string]] : []),
        ["Meses na meta", textoDoPlacar(periodo).join(" · "), "texto"],
      ]} />
      {avisos.length > 0 && <ul className="fmt-avisos">{avisos.map((a) => <li key={a}>{a}</li>)}</ul>}
      <section className="fmt-quebra-evitar">
        <h2>Mês a mês (geral)</h2>
        <div className="fmt-grafico"><HistoricoGrafico historico={periodo.meses} /></div>
      </section>
      <section>
        <TabelaMensal historico={periodo.meses} />
      </section>
      {analise && (
        <>
          <DivisoesDoPeriodo analise={analise} />
          <Comparacao periodo={periodo} analise={analise} />
          <section>
            <h2>Onde as compras mais cresceram (contra {intervalo(analise.altas.comparacao.de, analise.altas.comparacao.ate)})</h2>
            {motivoIncompleto(analise.comparativos.anterior)
              ? <p className="fmt-nota">Sem comparação confiável: o período de comparação está incompleto no ERP.</p>
              : <>
                  <TabelaDeAltas titulo="Categoria" altas={analise.altas.categoria} />
                  <TabelaDeAltas titulo="Fornecedor" altas={analise.altas.fornecedor} />
                  <TabelaDeAltas titulo="Produto" altas={analise.altas.produto} />
                </>}
          </section>
          {analise.precoOuQuantidade && !motivoIncompleto(analise.comparativos.anterior) && (
            <PrecoOuQuantidadeNaFolha p={analise.precoOuQuantidade} faturamento={c.faturamento} comparacao={intervalo(analise.altas.comparacao.de, analise.altas.comparacao.ate)} />
          )}
        </>
      )}
    </>
  );
}

export function FolhaDasMetas({ conteudo, geradoPor, geradoEm }: Props) {
  return (
    <article className="fmt">
      {conteudo.tipo === "mes"
        ? <FolhaDoMes painel={conteudo.painel} visoes={conteudo.visoes} geradoPor={geradoPor} geradoEm={geradoEm} />
        : <FolhaDoPeriodo periodo={conteudo.periodo} analise={conteudo.analise} geradoPor={geradoPor} geradoEm={geradoEm} />}
    </article>
  );
}
