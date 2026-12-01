import { prisma } from "../../config/database.js";
import { hojeEmSaoPaulo } from "../payroll/extras-comum.js";
import { DIVISOES, NOME_DIVISAO, type Divisao } from "./cmv-divisoes.logic.js";
import { carregarIndiceDeRegras, comprasCmvPorProduto, faturamentoDasDivisoes, montarNumerosDasDivisoes } from "./cmv-divisoes.service.js";
import { arredondar, consolidarDivisao, consolidarPeriodo, type DivisaoConsolidada, mesesComPoucasNotas, mesesEntre, notasDeUmMesNormal, metaVigente, type MetaVigencia, type PoucasNotas, type StatusMeta } from "./cmv-metas.logic.js";
import { historicoGeral, type Intervalo, intervalosDosMeses, mesesDoPeriodo, numerosDosIntervalos, paraVigencia } from "./cmv-metas.service.js";
import { type Alta, linhasDeCompras, linhasDePrecoEQuantidade, maioresAltas, type Trecho } from "./cmv-metas-visoes.service.js";
import { type PrecoOuQuantidade, separarPrecoEQuantidade } from "./cmv-metas-preco.logic.js";

// Análise do período para decisão (fase 2 da tela de Metas): quanto cada divisão custou além da meta, o que
// mais cresceu nas compras e como o período se compara com o anterior e com o mesmo período do ano passado.
// Só lê; mesmas bases do painel (compras de CMV pela data, faturamento líquido, rateio das divisões).

/** Meses de divisão consultados ao mesmo tempo: cada um são 3 consultas; o banco é pequeno. */
const MESES_POR_LOTE = 3;

export type DivisaoNoPeriodo = DivisaoConsolidada & { divisao: Divisao; nome: string };

export type ResumoComparado = {
  de: string;
  ate: string;
  faturamento: number;
  compras: number;
  realizadoPercentual: number | null;
  comprasSobreFaturamento: number | null;
  meta: { alvoPercentual: number; alertaPercentual: number } | null;
  status: StatusMeta;
  /** Meses com poucas notas, contra o normal do período que está sendo olhado. */
  poucasNotas: PoucasNotas;
  mesesSemFaturamento: number;
};

export type AnaliseDoPeriodo = {
  de: string;
  ate: string;
  incluiMesCorrente: boolean;
  divisoes: DivisaoNoPeriodo[];
  /** Compras de produtos sem regra de rateio: ficaram fora das divisões. */
  comprasSemDivisao: number;
  altas: {
    /** Trecho de comparação: o período de mesmo tamanho logo antes (o último mês cortado no mesmo dia, se o atual está em andamento). */
    comparacao: { de: string; ate: string; ateODia: string };
    categoria: Alta[];
    fornecedor: Alta[];
    produto: Alta[];
  };
  comparativos: { anterior: ResumoComparado; anoAnterior: ResumoComparado };
  /** As compras mudaram pelo preço ou pela quantidade? Contra o mesmo trecho de comparação das altas. */
  precoOuQuantidade: PrecoOuQuantidade;
};

async function emLotes<T, R>(itens: T[], tamanho: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const saida: R[] = [];
  for (let i = 0; i < itens.length; i += tamanho) saida.push(...(await Promise.all(itens.slice(i, i + tamanho).map(fn))));
  return saida;
}

/** Divisões mês a mês (o rateio e a parte do delivery valem mês a mês, como no painel) e depois somadas. */
async function divisoesDoPeriodo(intervalos: Intervalo[], metas: MetaVigencia[]) {
  const indice = await carregarIndiceDeRegras();
  const porMes = await emLotes(intervalos, MESES_POR_LOTE, async (iv) => {
    const [faturamento, compras] = await Promise.all([faturamentoDasDivisoes(iv.inicio, iv.fim), comprasCmvPorProduto(iv.inicio, iv.fim)]);
    return { inicioIso: iv.inicioIso, numeros: montarNumerosDasDivisoes(indice, faturamento, compras, []) };
  });
  const divisoes: DivisaoNoPeriodo[] = DIVISOES.map((d) => ({
    divisao: d,
    nome: NOME_DIVISAO[d],
    ...consolidarDivisao(porMes.map(({ inicioIso, numeros }) => {
      const meta = metaVigente(metas, "DIVISAO", d, inicioIso);
      return {
        faturamento: numeros.faturamento.porDivisao[d],
        compras: numeros.compras[d],
        alvoPercentual: meta?.alvoPercentual ?? null,
        alertaPercentual: meta?.alertaPercentual ?? null,
      };
    })),
  }));
  // A que mais custou além da meta vem primeiro; sem desvio (sem meta), no fim.
  divisoes.sort((a, b) => (b.desvioEmReais ?? -Infinity) - (a.desvioEmReais ?? -Infinity));
  return { divisoes, comprasSemDivisao: arredondar(porMes.reduce((a, m) => a + m.numeros.comprasSemDivisao, 0)) };
}

const fimDoDia = (iso: string) => new Date(`${iso}T23:59:59.999Z`);
const ultimoDia = (mes: string) => { const [a, m] = mes.split("-").map(Number); return new Date(Date.UTC(a, m, 0)).getUTCDate(); };
function deslocar(mes: string, delta: number) {
  const [a, m] = mes.split("-").map(Number);
  const d = new Date(Date.UTC(a, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * Período de mesmo tamanho logo antes. Se o atual inclui o mês em andamento, o último mês do anterior para
 * no mesmo dia (dia 10 contra dia 10): senão o crescimento sairia menor do que é.
 */
export function trechoDeComparacao(de: string, ate: string, hoje: string): { de: string; ate: string; ateODia: string; trecho: Trecho } {
  const n = mesesEntre(de, ate).length;
  const deAnt = deslocar(de, -n);
  const ateAnt = deslocar(ate, -n);
  const dia = ate === hoje.slice(0, 7) ? Math.min(Number(hoje.slice(8, 10)), ultimoDia(ateAnt)) : ultimoDia(ateAnt);
  const ateODia = `${ateAnt}-${String(dia).padStart(2, "0")}`;
  return { de: deAnt, ate: ateAnt, ateODia, trecho: { inicio: new Date(`${deAnt}-01T00:00:00.000Z`), fim: fimDoDia(ateODia) } };
}

async function resumoDe(de: string, ate: string, hoje: string, metas: MetaVigencia[], medianaDeReferencia: number): Promise<ResumoComparado> {
  const meses = historicoGeral(await numerosDosIntervalos(intervalosDosMeses(mesesEntre(de, ate), hoje)), metas);
  const c = consolidarPeriodo(meses);
  return {
    de, ate,
    faturamento: c.faturamento,
    compras: c.compras,
    realizadoPercentual: c.realizadoPercentual,
    comprasSobreFaturamento: c.comprasSobreFaturamento,
    meta: c.meta,
    status: c.status,
    poucasNotas: mesesComPoucasNotas(meses, medianaDeReferencia),
    mesesSemFaturamento: meses.filter((m) => !(m.faturamento > 0)).length,
  };
}

export async function montarAnaliseDoPeriodo(de: string, ate: string): Promise<AnaliseDoPeriodo> {
  const hoje = hojeEmSaoPaulo();
  const lista = mesesDoPeriodo(de, ate, hoje);
  const intervalos = intervalosDosMeses(lista, hoje);
  const comparacao = trechoDeComparacao(de, ate, hoje);
  const atual: Trecho = { inicio: intervalos[0].inicio, fim: intervalos[intervalos.length - 1].fim };
  const n = lista.length;

  const metas = (await prisma.cmvMeta.findMany({ orderBy: [{ vigenciaInicio: "asc" }, { createdAt: "asc" }] })).map(paraVigencia);
  // O normal de notas vem dos 12 meses fechados antes de hoje (não do período olhado, que pode estar ele mesmo
  // incompleto ou ser só o mês em andamento): é contra ele que os comparativos são julgados.
  const mesAtual = hoje.slice(0, 7);
  const [numerosDeReferencia, divisoes, categoria, fornecedor, produto, linhasDePreco] = await Promise.all([
    numerosDosIntervalos(intervalosDosMeses(mesesEntre(deslocar(mesAtual, -12), deslocar(mesAtual, -1)), hoje)),
    divisoesDoPeriodo(intervalos, metas),
    linhasDeCompras("categoria", atual, comparacao.trecho),
    linhasDeCompras("fornecedor", atual, comparacao.trecho),
    linhasDeCompras("produto", atual, comparacao.trecho),
    linhasDePrecoEQuantidade(atual, comparacao.trecho),
  ]);
  const referencia = notasDeUmMesNormal(numerosDeReferencia.map((m) => m.notas));
  const [anterior, anoAnterior] = await Promise.all([
    resumoDe(deslocar(de, -n), deslocar(ate, -n), hoje, metas, referencia),
    resumoDe(deslocar(de, -12), deslocar(ate, -12), hoje, metas, referencia),
  ]);

  return {
    de, ate,
    incluiMesCorrente: ate === hoje.slice(0, 7),
    divisoes: divisoes.divisoes,
    comprasSemDivisao: divisoes.comprasSemDivisao,
    altas: {
      comparacao: { de: comparacao.de, ate: comparacao.ate, ateODia: comparacao.ateODia },
      categoria: maioresAltas(categoria),
      fornecedor: maioresAltas(fornecedor),
      produto: maioresAltas(produto),
    },
    comparativos: { anterior, anoAnterior },
    precoOuQuantidade: separarPrecoEQuantidade(linhasDePreco),
  };
}
