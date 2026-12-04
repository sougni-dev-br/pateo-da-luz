// Radar de insumos: o que está mais caro ou mais barato do que o normal nas compras. Parte só das compras
// (sem ficha nem pesagem), para a cozinha decidir o cardápio da semana olhando o preço de agora.
import { calculateDishCost, type CostItemInput } from "./dish-cost.js";

export const JANELA_RECENTE_DIAS = 30;
export const JANELA_BASE_DIAS = 120;
/** Variação a partir da qual o preço deixa de ser "estável". */
export const LIMIAR_VARIACAO = 0.08;
export const MIN_COMPRAS_BASE = 2;

/** Só comida entra no radar: aluguel, condomínio e embalagem não decidem o cardápio. */
export const CATEGORIAS_DE_COMIDA = new Set([
  "CARNES E AVES", "FLV", "PEIXES", "LATICINIOS E FRIOS", "SECOS E GRAOS", "MOLHOS, TEMPEROS E CONSERVAS",
  "DOCES E CONFEITARIA", "CONGELADOS", "PAES E MASSAS", "LIQUIDOS DE COZINHA",
]);

export type CompraDeInsumo = {
  productId: string;
  name: string;
  category: string | null;
  /** AAAA-MM-DD. */
  date: string;
  /** Unidade em que quantity e unitPrice estão expressos. */
  unit: string | null;
  quantity: number;
  unitPrice: number;
};

export type SituacaoDoPreco = "SUBIU" | "CAIU" | "ESTAVEL";

export type LinhaDoRadar = {
  productId: string;
  name: string;
  category: string | null;
  unit: string | null;
  /** Preço médio ponderado pela quantidade, nos últimos 30 dias. */
  precoRecente: number;
  /** Preço médio ponderado pela quantidade, nos 90 dias anteriores a isso. */
  precoBase: number;
  /** (recente ÷ base) − 1. */
  variacao: number;
  situacao: SituacaoDoPreco;
  /** Gasto dos últimos 30 dias, em R$. */
  gastoRecente: number;
  /** Quanto a variação custou (ou poupou) nos últimos 30 dias: (recente − base) × quantidade recente. */
  impacto: number;
  comprasBase: number;
  comprasRecentes: number;
  ultimaCompra: string;
};

const DIA_MS = 86_400_000;
const tempo = (dia: string) => Date.parse(`${dia}T00:00:00Z`);
export const somaDias = (dia: string, n: number) => new Date(tempo(dia) + n * DIA_MS).toISOString().slice(0, 10);
const media = (compras: CompraDeInsumo[]) => {
  const quantidade = compras.reduce((s, c) => s + c.quantity, 0);
  const valor = compras.reduce((s, c) => s + c.quantity * c.unitPrice, 0);
  return { quantidade, valor, preco: quantidade > 0 ? valor / quantidade : 0 };
};

/**
 * Compras de um produto numa unidade só: misturar caixa com kg daria preço sem sentido. Vale a unidade em que mais se
 * gastou no último mês (o preço de agora); se o fornecedor mudou de CX para KG, o produto segue no radar pela unidade nova.
 */
function unidadeDominante(compras: CompraDeInsumo[], inicioRecente: string): CompraDeInsumo[] {
  const recentes = compras.filter((c) => c.date > inicioRecente);
  return unidadeDeMaiorGasto(recentes.length > 0 ? recentes : compras, compras);
}

function unidadeDeMaiorGasto(referencia: CompraDeInsumo[], todas: CompraDeInsumo[]): CompraDeInsumo[] {
  const chaveDe = (c: CompraDeInsumo) => (c.unit ?? "").trim().toUpperCase();
  const gasto = new Map<string, number>();
  for (const c of referencia) gasto.set(chaveDe(c), (gasto.get(chaveDe(c)) ?? 0) + c.quantity * c.unitPrice);
  let escolhida: string | null = null;
  for (const [chave, valor] of gasto) if (escolhida == null || valor > (gasto.get(escolhida) ?? 0)) escolhida = chave;
  return todas.filter((c) => chaveDe(c) === escolhida);
}

/** O dia de hoje em São Paulo: depois das 21h o UTC já virou o dia seguinte e as janelas andariam um dia. */
export function hojeEmSaoPaulo(agora: Date = new Date()): string {
  return agora.toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
}

export function montarRadar(compras: CompraDeInsumo[], hoje: string): LinhaDoRadar[] {
  const inicioRecente = somaDias(hoje, -JANELA_RECENTE_DIAS);
  const inicioBase = somaDias(hoje, -JANELA_BASE_DIAS);
  const porProduto = new Map<string, CompraDeInsumo[]>();
  for (const c of compras) {
    if (!c.category || !CATEGORIAS_DE_COMIDA.has(c.category)) continue;
    if (!(c.quantity > 0) || !(c.unitPrice > 0)) continue;
    if (c.date < inicioBase || c.date > hoje) continue;
    const lista = porProduto.get(c.productId) ?? [];
    lista.push(c);
    porProduto.set(c.productId, lista);
  }

  const linhas: LinhaDoRadar[] = [];
  for (const lista of porProduto.values()) {
    const mesmaUnidade = unidadeDominante(lista, inicioRecente);
    const recentes = mesmaUnidade.filter((c) => c.date > inicioRecente);
    const base = mesmaUnidade.filter((c) => c.date <= inicioRecente);
    // Sem compra recente não há preço de agora; com uma só compra antiga a "base" seria o acaso de um dia.
    if (recentes.length === 0 || base.length < MIN_COMPRAS_BASE) continue;
    const r = media(recentes);
    const b = media(base);
    const variacao = r.preco / b.preco - 1;
    // A faixa é decidida pela % que a tela mostra (inteira): 7,9% não pode aparecer como "Estável +8%".
    const pontos = Math.round(variacao * 100);
    const limiar = Math.round(LIMIAR_VARIACAO * 100);
    const situacao: SituacaoDoPreco = pontos >= limiar ? "SUBIU" : pontos <= -limiar ? "CAIU" : "ESTAVEL";
    const primeira = mesmaUnidade[0]!;
    linhas.push({
      productId: primeira.productId,
      name: primeira.name,
      category: primeira.category,
      unit: primeira.unit,
      precoRecente: r.preco,
      precoBase: b.preco,
      variacao,
      situacao,
      gastoRecente: r.valor,
      impacto: (r.preco - b.preco) * r.quantidade,
      comprasBase: base.length,
      comprasRecentes: recentes.length,
      ultimaCompra: recentes.map((c) => c.date).sort().at(-1)!,
    });
  }
  return linhas.sort((a, b) => Math.abs(b.impacto) - Math.abs(a.impacto));
}

// ───────────────────────── Simulador de troca ─────────────────────────

export type ProdutoDaTroca = {
  id: string;
  name: string;
  unit: string | null;
  averageCost: number | null;
  conversions: CostItemInput["product"]["conversions"];
};

export type ItemDaFicha = { productId: string; quantity: number; unit: string; wasteFactor: number };
export type FichaParaTroca = {
  id: string;
  name: string;
  yieldQty: number;
  menu: string;
  items: Array<ItemDaFicha & { product: ProdutoDaTroca }>;
};

export type EfeitoNaFicha = {
  dishId: string;
  name: string;
  menu: string;
  custoAntes: number;
  custoDepois: number;
  /** Custo por porção depois − antes; negativo é economia. */
  diferenca: number;
  /** Porções vendidas no salão nos últimos 30 dias (Agile PDV); null quando não há venda ligada à ficha. */
  porcoesNoMes: number | null;
  /** diferenca × porcoesNoMes: o que a troca muda por mês no custo; negativo é economia. null sem volume. */
  efeitoNoMes: number | null;
};

export type ResultadoDaTroca = {
  fichas: EfeitoNaFicha[];
  /** Fichas que usam o insumo mas não entram na conta (custo ou conversão faltando), com o motivo. */
  ignoradas: Array<{ dishId: string; name: string; motivo: string }>;
};

/**
 * Recalcula cada ficha que usa `de` como se `para` ocupasse o lugar, na mesma quantidade vezes `fator`
 * (1,1 = o substituto rende 10% menos e leva 10% a mais). Usa o mesmo cálculo da ficha; ficha com qualquer item sem
 * custo fica de fora em vez de mostrar uma economia que é só custo faltando.
 */
export function simularTroca(fichas: FichaParaTroca[], deId: string, para: ProdutoDaTroca, fator: number): ResultadoDaTroca {
  const efeitos: EfeitoNaFicha[] = [];
  const ignoradas: ResultadoDaTroca["ignoradas"] = [];
  for (const ficha of fichas) {
    if (!ficha.items.some((i) => i.productId === deId)) continue;
    const toInput = (item: FichaParaTroca["items"][number], troca: boolean): CostItemInput => {
      const produto = troca && item.productId === deId ? para : item.product;
      return {
        quantity: troca && item.productId === deId ? item.quantity * fator : item.quantity,
        unit: item.unit,
        wasteFactor: item.wasteFactor,
        product: { unit: produto.unit, averageCost: produto.averageCost, conversions: produto.conversions },
      };
    };
    const antes = calculateDishCost({ yieldQty: ficha.yieldQty, salePrice: null, items: ficha.items.map((i) => toInput(i, false)) });
    const depois = calculateDishCost({ yieldQty: ficha.yieldQty, salePrice: null, items: ficha.items.map((i) => toInput(i, true)) });
    if (antes.hasMissingCost || antes.hasUnresolvedUnit) {
      ignoradas.push({ dishId: ficha.id, name: ficha.name, motivo: "A ficha já tem ingrediente sem custo ou sem conversão de unidade." });
      continue;
    }
    if (depois.hasMissingCost || depois.hasUnresolvedUnit) {
      ignoradas.push({ dishId: ficha.id, name: ficha.name, motivo: "O substituto não tem custo ou não converte para a unidade usada na ficha." });
      continue;
    }
    efeitos.push({
      dishId: ficha.id,
      name: ficha.name,
      menu: ficha.menu,
      custoAntes: antes.costPerServing,
      custoDepois: depois.costPerServing,
      diferenca: depois.costPerServing - antes.costPerServing,
      porcoesNoMes: null,
      efeitoNoMes: null,
    });
  }
  return { fichas: efeitos.sort((a, b) => a.diferenca - b.diferenca), ignoradas };
}

// ───────────────────────── Volume: quanto a troca vale por mês ─────────────────────────

/** Cardápio das fichas que o Agile PDV vende: só o salão tem venda item a item ligada a prato. */
const MENU_COM_VENDA = "CARDAPIO";

export type VendaDeProduto = { codigo: string; quantidade: number };
export type VinculoDeProduto = { codigo: string; pratoId: string };

/** Porções vendidas por prato: soma as vendas dos produtos do PDV ligados a ele. Prato sem venda não entra. */
export function porcoesPorPrato(vendas: VendaDeProduto[], vinculos: VinculoDeProduto[]): Map<string, number> {
  const pratoDoCodigo = new Map(vinculos.map((v) => [v.codigo, v.pratoId]));
  const porPrato = new Map<string, number>();
  for (const venda of vendas) {
    const pratoId = pratoDoCodigo.get(venda.codigo);
    if (!pratoId || !(venda.quantidade > 0)) continue;
    porPrato.set(pratoId, (porPrato.get(pratoId) ?? 0) + venda.quantidade);
  }
  return porPrato;
}

/**
 * Põe o volume em cada ficha do salão e ordena pelo que mais importa: a maior economia do mês primeiro; as fichas sem
 * volume (delivery, buffet, prato sem venda ligada) vão ao fim, pela diferença por porção. Sem venda o efeito é null,
 * nunca zero: "não sei" não pode parecer "não muda".
 */
export function aplicarVolume(fichas: EfeitoNaFicha[], porcoes: ReadonlyMap<string, number>): EfeitoNaFicha[] {
  const comVolume = fichas.map((f) => {
    const n = f.menu === MENU_COM_VENDA ? porcoes.get(f.dishId) : undefined;
    return n == null ? { ...f, porcoesNoMes: null, efeitoNoMes: null } : { ...f, porcoesNoMes: n, efeitoNoMes: f.diferenca * n };
  });
  return comVolume.sort((a, b) => {
    if (a.efeitoNoMes != null && b.efeitoNoMes != null) return a.efeitoNoMes - b.efeitoNoMes;
    if (a.efeitoNoMes != null) return -1;
    if (b.efeitoNoMes != null) return 1;
    return a.diferenca - b.diferenca;
  });
}

export function resumoDoVolume(fichas: EfeitoNaFicha[]) {
  const comVolume = fichas.filter((f) => f.efeitoNoMes != null);
  return {
    efeitoNoMes: comVolume.reduce((s, f) => s + (f.efeitoNoMes ?? 0), 0),
    fichasComVolume: comVolume.length,
    fichasSemVolume: fichas.length - comVolume.length,
  };
}

// ───────────────────────── Sugestões de troca ─────────────────────────

export type SugestaoDeTroca = { termo: string; nota: string };
type Regra = { quando: RegExp; trocas: SugestaoDeTroca[] };

/**
 * Pontos de partida para a cozinha TESTAR, não receitas garantidas: cada troca muda textura, tempo de preparo ou sabor.
 * O termo é procurado pelo nome dos produtos cadastrados (sem acento, minúsculo); só aparece o que existe e tem custo.
 */
export const REGRAS_DE_TROCA: Regra[] = [
  { quando: /\bsalmao\b/, trocas: [
    { termo: "tilapia", nota: "Peixe branco e mais firme; funciona com molhos fortes (alcaparras, maracujá)." },
    { termo: "merluza", nota: "Mais delicada; boa assada ou ao molho." },
    { termo: "pescada", nota: "Mais magra; cuidado para não secar." },
  ] },
  { quando: /file mignon/, trocas: [
    { termo: "contra file", nota: "Medalhão e tiras: mesma maciez para grelhar, mais gordura e sabor." },
    { termo: "alcatra", nota: "Ótima para strogonoff, tiras e grelhados fatiados." },
    { termo: "coxao mole", nota: "Para molhos e empanados (milanesa)." },
  ] },
  { quando: /\balcatra\b/, trocas: [
    { termo: "coxao mole", nota: "Cortar em bifes finos; bom para assados e molhos." },
    { termo: "coxao duro", nota: "Precisa de cozimento longo ou corte fino e contra a fibra." },
    { termo: "acem", nota: "Cozido ou desfiado; rende muito sabor." },
  ] },
  { quando: /contra file/, trocas: [
    { termo: "alcatra", nota: "Menos gordura; fatiar contra a fibra." },
    { termo: "fraldinha", nota: "Mais saborosa; boa grelhada e fatiada." },
  ] },
  { quando: /\bmaminha\b/, trocas: [
    { termo: "fraldinha", nota: "Mesmo uso: grelhada, fatiada com vinagrete." },
    { termo: "coxao mole", nota: "Para molhos (madeira, vinho)." },
  ] },
  { quando: /bife ancho/, trocas: [
    { termo: "contra file", nota: "Corte parecido, mais barato." },
    { termo: "alcatra", nota: "Grelhado e acebolado." },
  ] },
  { quando: /peito de frango|file de frango/, trocas: [
    { termo: "sobrecoxa", nota: "Mais suculenta, não resseca; desossada rende bem no buffet." },
  ] },
  { quando: /parmesao/, trocas: [
    { termo: "grana", nota: "Sabor parecido; ver o preço do quilo." },
    { termo: "provolone", nota: "Para gratinar; sabor mais marcante." },
    { termo: "queijo ralado", nota: "Para misturar: parte parmesão, parte ralado." },
  ] },
  { quando: /mussarela/, trocas: [
    { termo: "queijo prato", nota: "Derrete bem em gratinados e recheios." },
  ] },
  { quando: /pistache/, trocas: [
    { termo: "castanha", nota: "Para crocância em sobremesas e farofas." },
    { termo: "amendoim", nota: "Mais barato; sabor diferente." },
  ] },
  { quando: /palmito/, trocas: [
    { termo: "pupunha", nota: "Para quiches, tortas e recheios." },
  ] },
];

export function termosDeTroca(nomeNormalizado: string): SugestaoDeTroca[] {
  const vistos = new Set<string>();
  const resultado: SugestaoDeTroca[] = [];
  for (const regra of REGRAS_DE_TROCA) {
    if (!regra.quando.test(nomeNormalizado)) continue;
    for (const troca of regra.trocas) {
      if (vistos.has(troca.termo)) continue;
      vistos.add(troca.termo);
      resultado.push(troca);
    }
  }
  return resultado;
}
