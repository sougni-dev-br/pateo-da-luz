// Vilões: cruza o preço de compra (radar) com as fichas técnicas e as vendas do salão.
//
// Duas leituras do mesmo cruzamento:
//  - insumos: quanto cada insumo consome por mês nos pratos vendidos e quanto a alta de preço custou;
//  - pratos: CMV, margem e quanto cada prato custa acima da média do próprio salão.
//
// Nada aqui usa limite inventado: as faixas saem da posição relativa (mediana) e da média ponderada do salão.
// Sem histórico de preço ou sem venda o número fica null, nunca zero.
import type { LinhaDoRadar, SituacaoDoPreco } from "./insumos-radar.js";

export type ItemDaFichaDoSalao = {
  /** null quando o ingrediente é outra ficha (de produção): conta no custo do prato, mas não entra no ranking de insumos. */
  productId: string | null;
  name: string;
  /** Custo deste ingrediente em UMA porção do prato. */
  custoPorPorcao: number;
};

export type FichaDoSalao = {
  dishId: string;
  name: string;
  precoVenda: number | null;
  /** false = há ingrediente sem custo ou sem conversão de unidade: o custo está subestimado. */
  custoCompleto: boolean;
  /** Porções vendidas nos últimos 30 dias fechados; null sem venda ligada ao prato. */
  porcoesNoMes: number | null;
  itens: ItemDaFichaDoSalao[];
};

export type ClasseDoInsumo = "VILAO" | "HEROI" | "CARO_ESTAVEL" | "NEUTRO";

export type InsumoVilao = {
  productId: string;
  name: string;
  /** Custo mensal do insumo nos pratos vendidos: custo por porção × porções, somado. */
  gastoNoMes: number;
  fichas: number;
  /** Onde o insumo pesa mais no custo do prato. */
  maiorPeso: { dishId: string; name: string; pct: number };
  situacao: SituacaoDoPreco | null;
  variacao: number | null;
  /** O que a variação de preço já custou (+) ou poupou (−) nos pratos no mês; null sem histórico de preço. */
  efeitoNoMes: number | null;
  classe: ClasseDoInsumo;
};

export type CausaDaAlta = { productId: string; name: string; porPorcao: number };

export type PratoVilao = {
  dishId: string;
  name: string;
  precoVenda: number;
  custoPorPorcao: number;
  cmvPct: number;
  porcoesNoMes: number;
  receitaNoMes: number;
  custoNoMes: number;
  margemNoMes: number;
  /** Custo do mês acima (+) ou abaixo (−) do que o prato custaria com o CMV médio do salão. */
  acimaDaMediaNoMes: number;
  /** CMV a preço de antes da alta (preços da base do radar); null quando nenhum insumo do prato tem histórico. */
  cmvAntesPct: number | null;
  deltaCmvPontos: number | null;
  efeitoDaAltaNoMes: number | null;
  principalCausa: CausaDaAlta | null;
};

export type CoberturaDosViloes = {
  fichasDoSalao: number;
  analisadas: number;
  semVenda: number;
  semPreco: number;
  custoIncompleto: number;
  insumosSemHistorico: number;
  gastoTotalNoMes: number;
};

export type Viloes = {
  insumos: InsumoVilao[];
  pratos: PratoVilao[];
  cmvMedioPct: number | null;
  cobertura: CoberturaDosViloes;
};

const somar = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
const temVenda = (f: FichaDoSalao): f is FichaDoSalao & { porcoesNoMes: number } => f.porcoesNoMes != null && f.porcoesNoMes > 0;
const custoDaFicha = (f: FichaDoSalao) => somar(f.itens.map((i) => i.custoPorPorcao));

/** base/recente: quanto do custo de hoje já era pago antes da alta. 1 quando o insumo não tem histórico. */
const razaoDePreco = (linha: LinhaDoRadar | undefined) => (linha && linha.precoRecente > 0 ? linha.precoBase / linha.precoRecente : 1);

function medianaDe(valores: number[]): number {
  if (valores.length === 0) return 0;
  const ordenados = [...valores].sort((a, b) => a - b);
  const meio = Math.floor(ordenados.length / 2);
  return ordenados.length % 2 ? ordenados[meio]! : (ordenados[meio - 1]! + ordenados[meio]!) / 2;
}

function classificar(situacao: SituacaoDoPreco | null, gasto: number, mediana: number): ClasseDoInsumo {
  // "Relevante" = gasta pelo menos a mediana dos insumos: o resto não move o custo do salão.
  if (situacao == null || gasto < mediana) return "NEUTRO";
  if (situacao === "SUBIU") return "VILAO";
  if (situacao === "CAIU") return "HEROI";
  return "CARO_ESTAVEL";
}

type AcumuladoDoInsumo = { name: string; gasto: number; fichas: number; maiorPeso: InsumoVilao["maiorPeso"] };

function montarInsumos(fichas: FichaDoSalao[], radarPorId: ReadonlyMap<string, LinhaDoRadar>): InsumoVilao[] {
  const porInsumo = new Map<string, AcumuladoDoInsumo>();
  for (const ficha of fichas) {
    if (!ficha.custoCompleto || !temVenda(ficha)) continue;
    const custo = custoDaFicha(ficha);
    // O mesmo insumo em duas linhas da ficha vale uma ficha só, com o custo somado.
    const custoNaFicha = new Map<string, { name: string; custoPorPorcao: number }>();
    for (const item of ficha.itens) {
      if (item.productId == null) continue;
      const jaTem = custoNaFicha.get(item.productId);
      custoNaFicha.set(item.productId, { name: item.name, custoPorPorcao: (jaTem?.custoPorPorcao ?? 0) + item.custoPorPorcao });
    }
    for (const [productId, item] of custoNaFicha) {
      const peso = custo > 0 ? item.custoPorPorcao / custo : 0;
      const atual = porInsumo.get(productId) ?? { name: item.name, gasto: 0, fichas: 0, maiorPeso: { dishId: ficha.dishId, name: ficha.name, pct: peso } };
      atual.gasto += item.custoPorPorcao * ficha.porcoesNoMes;
      atual.fichas += 1;
      if (peso > atual.maiorPeso.pct) atual.maiorPeso = { dishId: ficha.dishId, name: ficha.name, pct: peso };
      porInsumo.set(productId, atual);
    }
  }

  const mediana = medianaDe([...porInsumo.values()].map((a) => a.gasto));
  const insumos = [...porInsumo].map<InsumoVilao>(([productId, a]) => {
    const linha = radarPorId.get(productId);
    return {
      productId,
      name: a.name,
      gastoNoMes: a.gasto,
      fichas: a.fichas,
      maiorPeso: a.maiorPeso,
      situacao: linha?.situacao ?? null,
      variacao: linha?.variacao ?? null,
      efeitoNoMes: linha ? a.gasto * (1 - razaoDePreco(linha)) : null,
      classe: classificar(linha?.situacao ?? null, a.gasto, mediana),
    };
  });
  // Quem mais encareceu os pratos primeiro; quem não tem histórico de preço vai ao fim, pelo gasto.
  return insumos.sort((a, b) => {
    if (a.efeitoNoMes != null && b.efeitoNoMes != null) return b.efeitoNoMes - a.efeitoNoMes;
    if (a.efeitoNoMes != null) return -1;
    if (b.efeitoNoMes != null) return 1;
    return b.gastoNoMes - a.gastoNoMes;
  });
}

function principalCausaDaAlta(ficha: FichaDoSalao, radarPorId: ReadonlyMap<string, LinhaDoRadar>): CausaDaAlta | null {
  let melhor: CausaDaAlta | null = null;
  for (const item of ficha.itens) {
    if (item.productId == null) continue;
    const linha = radarPorId.get(item.productId);
    if (!linha) continue;
    const porPorcao = item.custoPorPorcao * (1 - razaoDePreco(linha));
    if (porPorcao > 0 && (melhor == null || porPorcao > melhor.porPorcao)) melhor = { productId: item.productId, name: item.name, porPorcao };
  }
  return melhor;
}

type PratoBase = Omit<PratoVilao, "acimaDaMediaNoMes">;

function montarPratoBase(ficha: FichaDoSalao & { porcoesNoMes: number; precoVenda: number }, radarPorId: ReadonlyMap<string, LinhaDoRadar>): PratoBase {
  const custo = custoDaFicha(ficha);
  const temHistorico = ficha.itens.some((i) => i.productId != null && radarPorId.has(i.productId));
  const custoAntes = somar(ficha.itens.map((i) => i.custoPorPorcao * (i.productId == null ? 1 : razaoDePreco(radarPorId.get(i.productId)))));
  const cmvPct = (custo / ficha.precoVenda) * 100;
  const cmvAntesPct = temHistorico ? (custoAntes / ficha.precoVenda) * 100 : null;
  return {
    dishId: ficha.dishId,
    name: ficha.name,
    precoVenda: ficha.precoVenda,
    custoPorPorcao: custo,
    cmvPct,
    porcoesNoMes: ficha.porcoesNoMes,
    receitaNoMes: ficha.precoVenda * ficha.porcoesNoMes,
    custoNoMes: custo * ficha.porcoesNoMes,
    margemNoMes: (ficha.precoVenda - custo) * ficha.porcoesNoMes,
    cmvAntesPct,
    deltaCmvPontos: cmvAntesPct == null ? null : cmvPct - cmvAntesPct,
    efeitoDaAltaNoMes: temHistorico ? (custo - custoAntes) * ficha.porcoesNoMes : null,
    principalCausa: principalCausaDaAlta(ficha, radarPorId),
  };
}

export function montarViloes(fichas: FichaDoSalao[], radar: LinhaDoRadar[]): Viloes {
  const radarPorId = new Map(radar.map((l) => [l.productId, l]));

  const analisaveis: Array<FichaDoSalao & { porcoesNoMes: number; precoVenda: number }> = [];
  let semVenda = 0;
  let semPreco = 0;
  let custoIncompleto = 0;
  for (const f of fichas) {
    if (!f.custoCompleto) custoIncompleto += 1;
    else if (!temVenda(f)) semVenda += 1;
    else if (f.precoVenda == null || !(f.precoVenda > 0)) semPreco += 1;
    else analisaveis.push({ ...f, porcoesNoMes: f.porcoesNoMes!, precoVenda: f.precoVenda });
  }

  const bases = analisaveis.map((f) => montarPratoBase(f, radarPorId));
  const receita = somar(bases.map((p) => p.receitaNoMes));
  const cmvMedioPct = receita > 0 ? (somar(bases.map((p) => p.custoNoMes)) / receita) * 100 : null;
  const pratos = bases
    .map<PratoVilao>((p) => ({
      ...p,
      acimaDaMediaNoMes: cmvMedioPct == null ? 0 : (p.custoPorPorcao - (cmvMedioPct / 100) * p.precoVenda) * p.porcoesNoMes,
    }))
    .sort((a, b) => b.acimaDaMediaNoMes - a.acimaDaMediaNoMes);

  const insumos = montarInsumos(fichas, radarPorId);
  return {
    insumos,
    pratos,
    cmvMedioPct,
    cobertura: {
      fichasDoSalao: fichas.length,
      analisadas: pratos.length,
      semVenda,
      semPreco,
      custoIncompleto,
      insumosSemHistorico: insumos.filter((i) => i.efeitoNoMes == null).length,
      gastoTotalNoMes: somar(insumos.map((i) => i.gastoNoMes)),
    },
  };
}
