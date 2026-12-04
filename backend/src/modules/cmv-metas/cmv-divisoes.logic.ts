// Divisão do CMV da loja em operações (decisões do dono, 27/11/2026):
// - custo: cada produto cai numa divisão por regra de rateio (produto > subcategoria > categoria > categoria do DRE);
// - faturamento: delivery pelo canal; salão dividido na proporção dos itens vendidos no PDV; eventos no Buffet;
// - bebidas (todas) no Bar;
// - Delivery usa a mesma cozinha e pizzaria: recebe a parte do custo delas na proporção do faturamento de comida.
// Regras puras, sem banco.

export const DIVISOES = ["COZINHA", "BUFFET", "PIZZARIA", "BAR", "DELIVERY"] as const;
export type Divisao = (typeof DIVISOES)[number];

export const NOME_DIVISAO: Record<Divisao, string> = {
  COZINHA: "Cozinha à la carte",
  BUFFET: "Buffet",
  PIZZARIA: "Pizzaria/Forneria",
  BAR: "Bar",
  DELIVERY: "Delivery",
};

export const ehDivisao = (v: unknown): v is Divisao => typeof v === "string" && (DIVISOES as readonly string[]).includes(v);

/** Quanto (%) de um produto vai para cada divisão. Soma 100. */
export type Cotas = Record<Divisao, number>;

export const NIVEIS_REGRA = ["PRODUTO", "SUBCATEGORIA", "CATEGORIA", "CATEGORIA_DRE"] as const;
export type NivelRegra = (typeof NIVEIS_REGRA)[number];

export type RegraDivisao = { nivel: NivelRegra; referenciaId: string; cotas: Cotas };
export type ProdutoParaRateio = { productId: string; subcategoryId: string | null; categoryId: string | null; dreCategoryId: string | null };

export const cotasVazias = (): Cotas => ({ COZINHA: 0, BUFFET: 0, PIZZARIA: 0, BAR: 0, DELIVERY: 0 });

const arred2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

/** Recusa cotas negativas, acima de 100 ou que não somam 100 (com tolerância de arredondamento). */
export function validarCotas(cotas: Partial<Record<string, unknown>>): string | null {
  let soma = 0;
  for (const d of DIVISOES) {
    const v = cotas[d] ?? 0;
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 100) return `O percentual de ${NOME_DIVISAO[d]} deve ficar entre 0 e 100.`;
    soma += arred2(v);
  }
  if (Math.abs(soma - 100) > 0.001) return `Os percentuais somam ${arred2(soma).toLocaleString("pt-BR")}%; precisam somar 100%.`;
  return null;
}

export type IndiceDeRegras = Map<string, Cotas>;
const chave = (nivel: NivelRegra, id: string) => `${nivel}:${id}`;

export function indexarRegras(regras: RegraDivisao[]): IndiceDeRegras {
  return new Map(regras.map((r) => [chave(r.nivel, r.referenciaId), r.cotas]));
}

/** A regra mais específica que vale para o produto, com o nível de onde veio; null = produto sem divisão. */
export function regraDoProduto(p: ProdutoParaRateio, indice: IndiceDeRegras): { nivel: NivelRegra; cotas: Cotas } | null {
  const tentativas: Array<[NivelRegra, string | null]> = [
    ["PRODUTO", p.productId],
    ["SUBCATEGORIA", p.subcategoryId],
    ["CATEGORIA", p.categoryId],
    ["CATEGORIA_DRE", p.dreCategoryId],
  ];
  for (const [nivel, id] of tentativas) {
    if (!id) continue;
    const cotas = indice.get(chave(nivel, id));
    if (cotas) return { nivel, cotas };
  }
  return null;
}

export type ValorPorProduto = ProdutoParaRateio & { valor: number };
export type RateioDeCusto = { porDivisao: Record<Divisao, number>; semDivisao: number; produtosSemDivisao: string[] };

/** Reparte o valor de cada produto pelas cotas da regra dele; o que não tem regra fica em "sem divisão". */
export function ratearCusto(itens: ValorPorProduto[], indice: IndiceDeRegras): RateioDeCusto {
  const porDivisao = cotasVazias();
  let semDivisao = 0;
  const sem = new Set<string>();
  for (const item of itens) {
    const regra = regraDoProduto(item, indice);
    if (!regra) {
      semDivisao += item.valor;
      if (item.valor !== 0) sem.add(item.productId);
      continue;
    }
    for (const d of DIVISOES) porDivisao[d] += (item.valor * regra.cotas[d]) / 100;
  }
  for (const d of DIVISOES) porDivisao[d] = arred2(porDivisao[d]);
  return { porDivisao, semDivisao: arred2(semDivisao), produtosSemDivisao: [...sem] };
}

// ─── Faturamento ──────────────────────────────────────────────────────────────

const normalizar = (s: string | null | undefined) => (s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().trim();

/**
 * Divisão de um item vendido no salão (PDV), pela categoria e pelo grupo do produto no Agile.
 * Ordem: bebida (qualquer) → Bar; buffet e evento → Buffet; pizza e calzone → Pizzaria; o resto é à la carte.
 */
export function divisaoDoItemDoSalao(grupo: string | null, categoria: string | null): Divisao {
  const g = normalizar(grupo);
  const c = normalizar(categoria);
  if (c.startsWith("BEBIDA") || c === "VINHOS" || c.includes("VINHO")) return "BAR";
  if (c === "BUFFET" || c.includes("EVENTO") || c.includes("PACOTE") || g.includes("BUFFET")) return "BUFFET";
  if (c === "PIZZAS" || c.includes("PIZZA") || g.includes("PIZZA") || g.includes("CALZONE")) return "PIZZARIA";
  return "COZINHA";
}

/** Canal do lançamento de faturamento → divisão. Salão é dividido pelos itens; canal desconhecido fica sem divisão. */
export function divisaoDoCanal(canal: string): Divisao | "SALAO" | null {
  const c = normalizar(canal);
  if (c === "DELIVERY") return "DELIVERY";
  if (c.startsWith("EVENTO")) return "BUFFET";
  if (c === "SALAO") return "SALAO";
  return null;
}

export type FaturamentoPorDivisao = { porDivisao: Record<Divisao, number>; naoDividido: number };

/**
 * Faturamento por divisão. O líquido do salão é repartido na proporção dos itens vendidos no PDV no mesmo
 * período (a soma dos itens bate com o líquido sem o serviço); sem itens no período, o salão fica sem divisão.
 */
export function dividirFaturamento(porCanal: Array<{ canal: string; total: number }>, itensDoSalao: Array<{ divisao: Divisao; total: number }>): FaturamentoPorDivisao {
  const porDivisao = cotasVazias();
  let naoDividido = 0;
  let salao = 0;
  for (const { canal, total } of porCanal) {
    const destino = divisaoDoCanal(canal);
    if (destino === "SALAO") salao += total;
    else if (destino) porDivisao[destino] += total;
    else naoDividido += total;
  }
  const somaItens = itensDoSalao.reduce((a, i) => a + Math.max(i.total, 0), 0);
  if (salao !== 0 && somaItens > 0) {
    for (const item of itensDoSalao) porDivisao[item.divisao] += (salao * Math.max(item.total, 0)) / somaItens;
  } else {
    naoDividido += salao;
  }
  for (const d of DIVISOES) porDivisao[d] = arred2(porDivisao[d]);
  return { porDivisao, naoDividido: arred2(naoDividido) };
}

/**
 * O delivery sai da mesma cozinha e da mesma pizzaria: a parte do custo delas que cabe ao delivery é a fatia
 * do delivery no faturamento de comida (Cozinha + Pizzaria + Delivery). O custo próprio do delivery (embalagens)
 * continua com ele. Devolve o custo já transferido.
 */
export function transferirParaDelivery(custo: Record<Divisao, number>, faturamento: Record<Divisao, number>): { custo: Record<Divisao, number>; fatiaDelivery: number | null } {
  const comida = faturamento.COZINHA + faturamento.PIZZARIA + faturamento.DELIVERY;
  if (!(comida > 0) || !(faturamento.DELIVERY > 0)) return { custo: { ...custo }, fatiaDelivery: comida > 0 ? 0 : null };
  const fatia = faturamento.DELIVERY / comida;
  const daCozinha = arred2(custo.COZINHA * fatia);
  const daPizzaria = arred2(custo.PIZZARIA * fatia);
  return {
    custo: { ...custo, COZINHA: arred2(custo.COZINHA - daCozinha), PIZZARIA: arred2(custo.PIZZARIA - daPizzaria), DELIVERY: arred2(custo.DELIVERY + daCozinha + daPizzaria) },
    fatiaDelivery: fatia,
  };
}
