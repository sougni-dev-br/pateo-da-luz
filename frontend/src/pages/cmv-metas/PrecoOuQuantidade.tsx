import { useState } from "react";
import type { AnalisePeriodoMetasCmv, ItemComparadoMetaCmv, PeriodoMetasCmv, PrecoOuQuantidadeMetaCmv } from "../../api/client";
import { abaDoPainel, idDoPainel, Money, Table, Tabs } from "../../design-system";
import { motivoIncompleto } from "./compartilhado";
import { mesCurto } from "./VisaoDoPeriodo";

// Fase 3: as compras mudaram porque o preço mudou ou porque se comprou mais? Ponte do "antes" ao "agora"
// e os produtos que mais pesaram de cada lado. O cálculo é do backend (separarPrecoEQuantidade).

const intervalo = (de: string, ate: string) => (de === ate ? mesCurto(de) : `${mesCurto(de)} a ${mesCurto(ate)}`);
const numero = (v: number, casas = 1) => v.toLocaleString("pt-BR", { maximumFractionDigits: casas });
const porcento = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${numero(Math.abs(v), 0)}%`;

/** Valor com sinal: "+ R$ 3.000" (gastou mais) ou "− R$ 2.000" (gastou menos). */
function Sinal({ valor }: { valor: number }) {
  if (Math.abs(valor) < 0.5) return <span className="mt-desvio-valor mt-neutro">R$ 0</span>;
  return <span className={valor > 0 ? "mt-desvio-valor is-acima" : "mt-desvio-valor"}>{valor > 0 ? "+ " : "− "}<Money value={Math.abs(valor)} decimals={0} /></span>;
}

type Passo = { rotulo: string; detalhe?: string; valor: number };

/** Os passos da ponte, do "antes" ao "agora". Exportado para o PDF e os testes. */
export function passosDaPonte(p: PrecoOuQuantidadeMetaCmv): Passo[] {
  const itens = (n: number) => `${n} ${n === 1 ? "produto" : "produtos"}`;
  const passos: Passo[] = [
    { rotulo: "Preço", detalhe: "mesmos produtos, preço médio diferente", valor: p.efeitoPreco },
    { rotulo: "Quantidade", detalhe: "mesmos produtos, mais ou menos comprado", valor: p.efeitoQuantidade },
  ];
  if (p.novos.itens > 0) passos.push({ rotulo: "Produtos novos", detalhe: `${itens(p.novos.itens)} sem compra antes`, valor: p.novos.valor });
  if (p.sairam.itens > 0) passos.push({ rotulo: "Produtos que saíram", detalhe: `${itens(p.sairam.itens)} sem compra agora`, valor: -p.sairam.valor });
  if (p.semSeparacao.itens.length > 0) passos.push({ rotulo: "Sem separação", detalhe: `${itens(p.semSeparacao.itens.length)} para conferir`, valor: p.semSeparacao.variacao });
  return passos;
}

/** A frase do resumo: quanto da diferença foi preço e quanto foi quantidade, e o preço em pontos de CMV. */
export function fraseDoPreco(p: PrecoOuQuantidadeMetaCmv, faturamento: number): string {
  const brl = (v: number) => Math.abs(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
  const lado = (v: number, sobe: string, desce: string) => (v >= 0 ? `${sobe} ${brl(v)}` : `${desce} ${brl(v)}`);
  const preco = lado(p.efeitoPreco, "o preço somou", "o preço economizou");
  const qtd = lado(p.efeitoQuantidade, "a quantidade somou", "a quantidade reduziu");
  // Arredondado antes de escolher "ponto" ou "pontos": 1,96 aparece como 2 e precisa do plural.
  const pontos = faturamento > 0 ? Math.round(Math.abs(p.efeitoPreco / faturamento) * 1000) / 10 : null;
  const peso = pontos != null && pontos >= 0.05
    ? ` Só o preço ${p.efeitoPreco >= 0 ? "pesou" : "aliviou"} ${numero(pontos)} ${pontos < 2 ? "ponto" : "pontos"} no CMV do período.`
    : "";
  return `Nos mesmos produtos, ${preco} e ${qtd}.${peso}`;
}

function Ponte({ p }: { p: PrecoOuQuantidadeMetaCmv }) {
  const passos = passosDaPonte(p);
  const maior = Math.max(1, ...passos.map((x) => Math.abs(x.valor)));
  return (
    <ol className="mt-ponte" role="list" aria-label="Do valor de antes ao de agora">
      <li className="mt-ponte-total"><span>Compras antes</span><span /><Money value={p.comprasAnterior} decimals={0} /></li>
      {passos.map((x) => (
        <li key={x.rotulo}>
          <span>{x.rotulo}{x.detalhe && <span className="mt-sub"> · {x.detalhe}</span>}</span>
          <span className="mt-ponte-trilho" aria-hidden>
            <span className={x.valor > 0 ? "mt-ponte-barra is-acima" : "mt-ponte-barra"} style={{ width: `${(Math.abs(x.valor) / maior) * 100}%` }} />
          </span>
          <Sinal valor={x.valor} />
        </li>
      ))}
      <li className="mt-ponte-total"><span>Compras agora</span><span /><Money value={p.comprasAtual} decimals={0} /></li>
    </ol>
  );
}

type Aba = "maisSubiram" | "maisCairam" | "maisCompraram";
const ABAS: Array<{ value: Aba; label: string; vazio: string }> = [
  { value: "maisSubiram", label: "Subiram de preço", vazio: "Nenhum produto ficou mais caro." },
  { value: "maisCairam", label: "Caíram de preço", vazio: "Nenhum produto ficou mais barato." },
  { value: "maisCompraram", label: "Mais comprados", vazio: "Nenhum produto foi comprado em maior quantidade." },
];
const ID_ABAS = "mt-preco";

function Produtos({ itens, aba }: { itens: ItemComparadoMetaCmv[]; aba: Aba }) {
  const pelaQuantidade = aba === "maisCompraram";
  return (
    <Table className="mt-tabela" aria-label={ABAS.find((a) => a.value === aba)!.label}>
      <Table.Head>
        <Table.Row>
          <Table.Th>Produto</Table.Th>
          <Table.Th align="right">Preço médio</Table.Th>
          <Table.Th align="right">Quantidade</Table.Th>
          <Table.Th align="right">{pelaQuantidade ? "Pela quantidade" : "Pelo preço"}</Table.Th>
        </Table.Row>
      </Table.Head>
      <Table.Body>
        {itens.map((i) => (
          <Table.Row key={i.produtoId}>
            <Table.Td className="mt-titulo">{i.nome}</Table.Td>
            <Table.Td align="right" data-label="Preço médio">
              <Money value={i.precoAnterior} /> → <Money value={i.precoAtual} /> <span className="mt-sub">/{i.unidade.toLowerCase()} ({porcento(i.variacaoPreco)})</span>
            </Table.Td>
            <Table.Td align="right" data-label="Quantidade">
              {numero(i.quantidadeAnterior)} → {numero(i.quantidadeAtual)} <span className="mt-sub">{i.unidade.toLowerCase()}</span>
            </Table.Td>
            <Table.Td align="right" data-label={pelaQuantidade ? "Pela quantidade" : "Pelo preço"}>
              <Sinal valor={pelaQuantidade ? i.efeitoQuantidade : i.efeitoPreco} />
            </Table.Td>
          </Table.Row>
        ))}
      </Table.Body>
    </Table>
  );
}

function ParaConferir({ p }: { p: PrecoOuQuantidadeMetaCmv }) {
  const itens = p.semSeparacao.itens;
  if (itens.length === 0) return null;
  return (
    <details className="mt-conferir">
      <summary>{itens.length} {itens.length === 1 ? "produto ficou" : "produtos ficaram"} sem separação: conferir as notas</summary>
      <p className="mt-sub">Quase sempre é a unidade da nota (uma caixa lançada como quilo, por exemplo). Corrigida a nota, o produto entra na conta.</p>
      <ul>
        {itens.slice(0, 12).map((i) => (
          <li key={i.produtoId}>
            <strong>{i.nome}</strong> <span className="mt-sub">{i.motivo}</span>{" "}
            <Money value={i.valorAnterior} decimals={0} /> → <Money value={i.valorAtual} decimals={0} />
          </li>
        ))}
      </ul>
      {itens.length > 12 && <p className="mt-sub">E mais {itens.length - 12}.</p>}
    </details>
  );
}

export function PrecoOuQuantidade({ analise, periodo }: { analise: AnalisePeriodoMetasCmv; periodo: PeriodoMetasCmv }) {
  const [aba, setAba] = useState<Aba>("maisSubiram");
  const p = analise.precoOuQuantidade;
  if (!p) return null; // backend anterior não manda
  const { comparacao } = analise.altas;
  const titulo = <h3 id="mt-an-preco">Preço ou quantidade?</h3>;
  // Mesma regra das altas: com o período de comparação incompleto no ERP, quase tudo pareceria "novo".
  const incompleto = motivoIncompleto(analise.comparativos.anterior);
  if (incompleto) {
    return (
      <section className="mt-bloco" aria-labelledby="mt-an-preco">
        {titulo}
        <p className="mt-sub">
          Sem comparação confiável: o período de comparação ({intervalo(comparacao.de, comparacao.ate)}) está incompleto no ERP
          ({incompleto.replace(/^Incompleto no ERP: /, "")}).
        </p>
      </section>
    );
  }
  const atual = ABAS.find((a) => a.value === aba)!;
  return (
    <section className="mt-bloco" aria-labelledby="mt-an-preco">
      <div className="mt-bloco-cabeca">
        {titulo}
        <span className="mt-sub">Contra {intervalo(comparacao.de, comparacao.ate)}{analise.incluiMesCorrente ? `, até o dia ${Number(comparacao.ateODia.slice(8, 10))}` : ""}</span>
      </div>
      <p className="mt-preco-frase">{fraseDoPreco(p, periodo.consolidado.faturamento)}</p>
      <Ponte p={p} />
      {p.cobertura != null && p.cobertura < 100 && (
        <p className="mt-sub">Preço e quantidade cobrem {numero(p.cobertura, 0)}% das compras deste período; o resto são produtos novos ou sem separação.</p>
      )}
      <Tabs className="mt-alternar" tabs={ABAS} value={aba} onChange={(v) => setAba(v as Aba)} aria-label="Ver os produtos que" idBase={ID_ABAS} />
      <div role="tabpanel" id={idDoPainel(ID_ABAS)} aria-labelledby={abaDoPainel(ID_ABAS, aba)}>
        {p[aba].length === 0 ? <p className="mt-sub">{atual.vazio}</p> : <Produtos itens={p[aba]} aba={aba} />}
      </div>
      <ParaConferir p={p} />
    </section>
  );
}
