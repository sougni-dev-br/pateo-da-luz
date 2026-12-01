import { useState } from "react";
import type { AltaMetaCmv, AnalisePeriodoMetasCmv, PeriodoMetasCmv, ResumoComparadoMetaCmv } from "../../api/client";
import { abaDoPainel, Alert, idDoPainel, Money, Table, Tabs } from "../../design-system";
import { Esqueleto, pct, Selo } from "./compartilhado";
import { mesCurto } from "./VisaoDoPeriodo";

// Análise do período para decisão: onde o CMV passou da meta (divisões, em R$), como o período se compara
// com o anterior e com o mesmo período do ano passado, e o que mais cresceu nas compras.

type Props = { analise: AnalisePeriodoMetasCmv | null; periodo: PeriodoMetasCmv; erro: string | null };

const intervalo = (de: string, ate: string) => (de === ate ? mesCurto(de) : `${mesCurto(de)} a ${mesCurto(ate)}`);
const pontos = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} pts`;

/** Desvio com sinal: "+ R$ 3.000" (acima da meta) ou "− R$ 2.000" (abaixo). */
export function ValorDoDesvio({ valor }: { valor: number | null }) {
  if (valor == null) return <span className="mt-sub">sem meta</span>;
  return <span className={valor > 0 ? "mt-desvio-valor is-acima" : "mt-desvio-valor"}>{valor > 0 ? "+ " : "− "}<Money value={Math.abs(valor)} decimals={0} /></span>;
}

/** Por que um comparativo não serve para comparar (dados faltando no ERP); null se serve. */
export function motivoIncompleto(r: { poucasNotas?: { meses: Array<{ mes: string; notas: number }>; semBase?: boolean }; mesesSemFaturamento?: number }): string | null {
  // Sem um mês normal para comparar, não dá para saber se as notas estão lançadas: não é tratado como completo.
  if (r.poucasNotas?.semBase) return "Não dá para conferir se as compras estão lançadas (sem um mês normal de referência)";
  const partes: string[] = [];
  const poucas = r.poucasNotas?.meses.length ?? 0;
  if (poucas > 0) partes.push(`${poucas} ${poucas === 1 ? "mês" : "meses"} com poucas notas lançadas`);
  if (r.mesesSemFaturamento) partes.push(`${r.mesesSemFaturamento} sem faturamento`);
  return partes.length > 0 ? `Incompleto no ERP: ${partes.join(" e ")}` : null;
}

function Divisoes({ analise, periodo }: { analise: AnalisePeriodoMetasCmv; periodo: PeriodoMetasCmv }) {
  const incompleto = motivoIncompleto({ poucasNotas: periodo.consolidado.poucasNotas });
  return (
    <section className="mt-bloco" aria-labelledby="mt-an-div">
      <div className="mt-bloco-cabeca">
        <h3 id="mt-an-div">Divisões no período</h3>
        <span className="mt-sub">A que mais custou além da meta vem primeiro</span>
      </div>
      {incompleto && <p className="mt-incompleto">{incompleto}: o custo desses meses sai baixo e puxa os valores abaixo da meta.</p>}
      <Table className="mt-tabela" aria-label="Divisões no período, com o custo além da meta">
        <Table.Head>
          <Table.Row>
            <Table.Th>Divisão</Table.Th>
            <Table.Th align="right">Faturamento</Table.Th>
            <Table.Th align="right">Custo</Table.Th>
            <Table.Th align="right">Realizado</Table.Th>
            <Table.Th align="right">Meta</Table.Th>
            <Table.Th align="right">Além da meta</Table.Th>
            <Table.Th>Situação</Table.Th>
          </Table.Row>
        </Table.Head>
        <Table.Body>
          {analise.divisoes.map((d) => (
            <Table.Row key={d.divisao}>
              <Table.Td className="mt-titulo"><span className={`mt-div-rotulo mt-div--${d.divisao.toLowerCase()}`}>{d.nome}</span></Table.Td>
              <Table.Td align="right" data-label="Faturamento"><Money value={d.faturamento} decimals={0} /></Table.Td>
              <Table.Td align="right" data-label="Custo"><Money value={d.compras} decimals={0} /></Table.Td>
              <Table.Td align="right" data-label="Realizado"><span>{pct(d.realizadoPercentual)}{(d.comprasSemFaturamento ?? 0) > 0 && <sup className="mt-nota-ref">*</sup>}</span></Table.Td>
              <Table.Td align="right" data-label="Meta">{d.meta ? pct(d.meta.alvoPercentual) : d.mesesSemMeta > 0 ? <span className="mt-sub">falta em {d.mesesSemMeta} {d.mesesSemMeta === 1 ? "mês" : "meses"}</span> : "—"}</Table.Td>
              <Table.Td align="right" data-label="Além da meta"><ValorDoDesvio valor={d.desvioEmReais} /></Table.Td>
              <Table.Td data-label="Situação"><Selo status={d.status} temMeta={d.mesesSemMeta === 0 && d.meta != null} /></Table.Td>
            </Table.Row>
          ))}
        </Table.Body>
      </Table>
      {analise.divisoes.some((d) => (d.comprasSemFaturamento ?? 0) > 0) && (
        <p className="mt-sub">
          * Custo de meses em que a divisão não faturou fica fora do percentual (não há base para comparar):{" "}
          {analise.divisoes.filter((d) => (d.comprasSemFaturamento ?? 0) > 0).map((d, i) => (
            <span key={d.divisao}>{i > 0 && ", "}{d.nome} <Money value={d.comprasSemFaturamento!} decimals={0} /></span>
          ))}.
        </p>
      )}
      {analise.comprasSemDivisao > 0 && (
        <p className="mt-sub"><Money value={analise.comprasSemDivisao} /> de compras de produtos sem regra de rateio ficaram fora das divisões (entram no Geral).</p>
      )}
    </section>
  );
}

type LinhaComparada = { rotulo: string; resumo: Pick<ResumoComparadoMetaCmv, "faturamento" | "compras" | "realizadoPercentual">; incompleto: string | null; diferenca: number | null };

function Comparativos({ analise, periodo }: { analise: AnalisePeriodoMetasCmv; periodo: PeriodoMetasCmv }) {
  const este = periodo.consolidado;
  const esteIncompleto = motivoIncompleto({ poucasNotas: este.poucasNotas });
  const linha = (rotulo: string, r: ResumoComparadoMetaCmv): LinhaComparada => {
    const incompleto = motivoIncompleto(r);
    // Só compara quando os dois lados estão completos: senão a diferença diz mais sobre o ERP que sobre a loja.
    const diferenca = !incompleto && !esteIncompleto && este.realizadoPercentual != null && r.realizadoPercentual != null
      ? Math.round((este.realizadoPercentual - r.realizadoPercentual) * 10) / 10 : null;
    return { rotulo, resumo: r, incompleto, diferenca };
  };
  const { anterior, anoAnterior } = analise.comparativos;
  const linhas: LinhaComparada[] = [
    { rotulo: `Este período (${intervalo(periodo.de, periodo.ate)})`, resumo: este, incompleto: esteIncompleto, diferenca: null },
    linha(`Período anterior (${intervalo(anterior.de, anterior.ate)})`, anterior),
    linha(`Mesmo período de ${anoAnterior.de.slice(0, 4)}${anoAnterior.ate.slice(0, 4) !== anoAnterior.de.slice(0, 4) ? `–${anoAnterior.ate.slice(2, 4)}` : ""} (${intervalo(anoAnterior.de, anoAnterior.ate)})`, anoAnterior),
  ];
  return (
    <section className="mt-bloco" aria-labelledby="mt-an-comp">
      <div className="mt-bloco-cabeca">
        <h3 id="mt-an-comp">Comparado com</h3>
        <span className="mt-sub">Diferença em pontos de CMV: positiva é pior</span>
      </div>
      <Table className="mt-tabela" aria-label="Este período comparado com o anterior e com o do ano passado">
        <Table.Head>
          <Table.Row>
            <Table.Th>Período</Table.Th>
            <Table.Th align="right">Faturamento</Table.Th>
            <Table.Th align="right">Compras</Table.Th>
            <Table.Th align="right">CMV</Table.Th>
            <Table.Th align="right">Diferença</Table.Th>
          </Table.Row>
        </Table.Head>
        <Table.Body>
          {linhas.map((l) => (
            <Table.Row key={l.rotulo}>
              <Table.Td className="mt-titulo">
                {l.rotulo}
                {l.incompleto && <span className="mt-incompleto">{l.incompleto}</span>}
              </Table.Td>
              <Table.Td align="right" data-label="Faturamento"><Money value={l.resumo.faturamento} decimals={0} /></Table.Td>
              <Table.Td align="right" data-label="Compras"><Money value={l.resumo.compras} decimals={0} /></Table.Td>
              <Table.Td align="right" data-label="CMV">{pct(l.resumo.realizadoPercentual)}</Table.Td>
              <Table.Td align="right" data-label="Diferença">
                {l.diferenca == null ? "—" : <span className={l.diferenca > 0 ? "mt-desvio-valor is-acima" : "mt-desvio-valor"}>{pontos(l.diferenca)}</span>}
              </Table.Td>
            </Table.Row>
          ))}
        </Table.Body>
      </Table>
      {analise.incluiMesCorrente && <p className="mt-sub">Este período tem o mês atual só até hoje: compare os percentuais; os valores em R$ ainda vão crescer.</p>}
    </section>
  );
}

type AbaAlta = "categoria" | "fornecedor" | "produto";
const ABAS_ALTA: Array<{ value: AbaAlta; label: string }> = [
  { value: "categoria", label: "Categoria" },
  { value: "fornecedor", label: "Fornecedor" },
  { value: "produto", label: "Produto" },
];
const ID_ALTAS = "mt-altas";

const variacao = (a: AltaMetaCmv) => (a.comprasAnterior > 0 ? `+${((a.aumento / a.comprasAnterior) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 0 })}%` : "novo");

function MaioresAltas({ analise }: { analise: AnalisePeriodoMetasCmv }) {
  const [aba, setAba] = useState<AbaAlta>("categoria");
  const { comparacao } = analise.altas;
  // As altas comparam com os mesmos meses do "período anterior": se ele está incompleto no ERP, tudo pareceria
  // ter crescido (antes não havia nota lançada). Nesse caso a tela diz isso em vez de listar.
  const incompleto = motivoIncompleto(analise.comparativos.anterior);
  if (incompleto) {
    return (
      <section className="mt-bloco" aria-labelledby="mt-an-altas">
        <h3 id="mt-an-altas">Onde as compras mais cresceram</h3>
        <p className="mt-sub">
          Sem comparação confiável: o período de comparação ({intervalo(comparacao.de, comparacao.ate)}) está incompleto no ERP
          ({incompleto.replace(/^Incompleto no ERP: /, "")}). Escolha um período cujos meses anteriores já tenham as compras lançadas.
        </p>
      </section>
    );
  }
  const linhas = analise.altas[aba];
  const ultimoDia = Number(comparacao.ateODia.slice(8, 10));
  return (
    <section className="mt-bloco" aria-labelledby="mt-an-altas">
      <div className="mt-bloco-cabeca">
        <h3 id="mt-an-altas">Onde as compras mais cresceram</h3>
        <Tabs className="mt-alternar" tabs={ABAS_ALTA} value={aba} onChange={(v) => setAba(v as AbaAlta)} aria-label="Ver as altas por" idBase={ID_ALTAS} />
      </div>
      <p className="mt-sub">
        Contra {intervalo(comparacao.de, comparacao.ate)}
        {analise.incluiMesCorrente ? `, com o último mês até o dia ${ultimoDia} (o mesmo trecho do mês atual)` : ""}.
      </p>
      <div role="tabpanel" id={idDoPainel(ID_ALTAS)} aria-labelledby={abaDoPainel(ID_ALTAS, aba)}>
        {linhas.length === 0 ? <p className="mt-sub">Nada cresceu contra o período de comparação.</p> : (
          <Table className="mt-tabela" aria-label={`Maiores altas por ${aba}`}>
            <Table.Head>
              <Table.Row>
                <Table.Th>{ABAS_ALTA.find((a) => a.value === aba)!.label}</Table.Th>
                <Table.Th align="right">Antes</Table.Th>
                <Table.Th align="right">Agora</Table.Th>
                <Table.Th align="right">Aumento</Table.Th>
              </Table.Row>
            </Table.Head>
            <Table.Body>
              {linhas.map((l) => (
                <Table.Row key={l.id ?? l.nome}>
                  <Table.Td className="mt-titulo">{l.nome}</Table.Td>
                  <Table.Td align="right" data-label="Antes"><Money value={l.comprasAnterior} decimals={0} /></Table.Td>
                  <Table.Td align="right" data-label="Agora"><Money value={l.compras} decimals={0} /></Table.Td>
                  <Table.Td align="right" data-label="Aumento"><span className="mt-desvio-valor is-acima">+ <Money value={l.aumento} decimals={0} /></span> <span className="mt-sub">{variacao(l)}</span></Table.Td>
                </Table.Row>
              ))}
            </Table.Body>
          </Table>
        )}
      </div>
    </section>
  );
}

/** Os três blocos de decisão do período. Carregam à parte (são mais pesados); se falharem, o erro fica no lugar deles. */
export function AnaliseDoPeriodo({ analise, periodo, erro }: Props) {
  if (erro) return <Alert tone="error">{erro}</Alert>;
  if (!analise) return <div className="mt-esqueleto-lista" aria-hidden><Esqueleto altura={220} /><Esqueleto altura={160} /><Esqueleto altura={220} /></div>;
  return (
    <>
      <Divisoes analise={analise} periodo={periodo} />
      <Comparativos analise={analise} periodo={periodo} />
      <MaioresAltas analise={analise} />
    </>
  );
}
