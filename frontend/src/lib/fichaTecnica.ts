// Regras da tela de Fichas Técnicas que não dependem de React: previsão de custo
// enquanto se monta a ficha, situação de cada prato, filtro e ordenação da lista.
//
// A fonte da verdade do custo é o backend (modules/dishes/dish-cost.ts). A previsão
// daqui só existe para o número aparecer enquanto se digita, e por isso copia as
// mesmas regras de unidade — inclusive os sinônimos (GR, UND, LT...). Sem eles a
// tela mostrava "—" e um aviso falso para o que o backend calcula normalmente.

import type { DishListItem, DishMenu, DishUnitConversion } from "../api/client";
import { OUTRO_CARDAPIO, cardapioCombina, categoriaCombina, type FiltroDeCardapio } from "./categoriasDasFichas";

/** Até aqui o CMV é bom. */
export const CMV_BOM = 32;
/** Acima daqui o CMV é alto; entre os dois, atenção. */
export const CMV_ALTO = 40;

// ─── Unidades ────────────────────────────────────────────────────────────────

const SINONIMOS: Record<string, string> = {
  UNI: "UN", UND: "UN", UNIDADE: "UN", UNIDADES: "UN",
  PECA: "PÇ",
  PEÇA: "PÇ",
  PECAS: "PÇ",
  PEÇAS: "PÇ",
  CAIXA: "CX", PCTE: "PCT", PACOTE: "PCT", FARDO: "FD",
  PORCAO: "PORÇÃO", PORÇAO: "PORÇÃO", PORC: "PORÇÃO",
  LT: "L", LTS: "L", LITRO: "L", LITROS: "L",
  GR: "G", GRS: "G", GRAMA: "G", GRAMAS: "G",
  K: "KG", KGS: "KG", QUILO: "KG", KILO: "KG"
};

/** Massa e volume são física: valem para qualquer produto. */
const FATORES_UNIVERSAIS: Record<string, number> = {
  "G>KG": 0.001, "KG>G": 1000, "ML>L": 0.001, "L>ML": 1000,
  // Barril de chopp: 1 barril = 50 L.
  "BARRIL>L": 50, "L>BARRIL": 0.02, "BARRIL>ML": 50000, "ML>BARRIL": 0.00002
};

/** Unidades que sempre aparecem como opção quando a grandeza combina com a do produto. */
const IRMAS_UNIVERSAIS: Record<string, string[]> = {
  KG: ["G"], G: ["KG"], L: ["ML"], ML: ["L"], BARRIL: ["L", "ML"]
};

export function normalizarUnidade(unidade: unknown): string {
  const bruta = String(unidade ?? "").trim().toUpperCase().replace(/\.+$/, "");
  return SINONIMOS[bruta] ?? bruta;
}

/** Quantos "para" cabem em 1 "de"; null quando não há como saber. */
export function fatorConversao(
  de: unknown,
  para: unknown,
  conversoes: DishUnitConversion[]
): number | null {
  const origem = normalizarUnidade(de);
  const destino = normalizarUnidade(para);
  if (!origem || !destino) return null;
  if (origem === destino) return 1;

  const direta = conversoes.find(
    (c) => normalizarUnidade(c.fromUnit) === origem && normalizarUnidade(c.toUnit) === destino
  );
  if (direta && Number.isFinite(direta.factor) && direta.factor > 0) return direta.factor;

  const inversa = conversoes.find(
    (c) => normalizarUnidade(c.fromUnit) === destino && normalizarUnidade(c.toUnit) === origem
  );
  if (inversa && Number.isFinite(inversa.factor) && inversa.factor > 0) return 1 / inversa.factor;

  return FATORES_UNIVERSAIS[`${origem}>${destino}`] ?? null;
}

/**
 * Unidades em que dá para lançar o ingrediente: a do estoque primeiro, depois as que
 * convertem para ela. Oferecer só estas evita digitar "gr", "g." ou uma unidade sem
 * conversão — o erro que mais deixava a ficha com custo parcial.
 */
export function unidadesPossiveis(unidadeDoProduto: string | null, conversoes: DishUnitConversion[]): string[] {
  const base = normalizarUnidade(unidadeDoProduto);
  if (!base) return [];

  const candidatas = [
    base,
    ...(IRMAS_UNIVERSAIS[base] ?? []),
    ...conversoes.flatMap((c) => [normalizarUnidade(c.fromUnit), normalizarUnidade(c.toUnit)])
  ];

  const unicas = [...new Set(candidatas.filter(Boolean))];
  return unicas.filter((u) => fatorConversao(u, base, conversoes) != null);
}

/** Medidas que a ficha sempre oferece; para as que ainda não convertem, a pessoa informa o valor ali mesmo. */
export const MEDIDAS_DA_FICHA = ["G", "KG", "ML", "L"] as const;

export type OpcaoDeUnidade = { value: string; label: string; converte: boolean };

/**
 * Tudo que dá para escolher: a unidade do estoque, g/kg/ml/l e a que já está na linha. Quem não
 * converte ainda vem marcada "(informar)": escolher abre o campo para dizer quanto vale. Antes só
 * apareciam as que já convertiam, e quem queria ml não achava a opção.
 */
export function opcoesDeUnidade(
  unidadeDoProduto: string | null,
  conversoes: DishUnitConversion[],
  unidadeAtual: string,
  ehFicha = false
): OpcaoDeUnidade[] {
  // Ficha de produção: só a unidade de rendimento dela (e g ↔ kg, ml ↔ l por física). Não há o que "informar".
  if (ehFicha) {
    // As conversões da ficha vêm do peso da porção (1 UN = 160 g); sem elas, só a unidade de rendimento e kg ↔ g, ml ↔ l.
    const aceitas = [...new Set([...unidadesPossiveis(unidadeDoProduto, conversoes), normalizarUnidade(unidadeAtual)].filter(Boolean))];
    return aceitas.map((value) => ({ value, converte: true, label: value }));
  }
  const base = normalizarUnidade(unidadeDoProduto);
  const todas = [...new Set([base, ...MEDIDAS_DA_FICHA, normalizarUnidade(unidadeAtual)].filter(Boolean))];
  const convertiveis = new Set(unidadesPossiveis(unidadeDoProduto, conversoes));
  return todas.map((value) => {
    const converte = convertiveis.has(value) || value === base;
    // "(informar)" só onde dá para informar: uma unidade estranha (CX, MÇ) não tem o campo.
    return { value, converte, label: converte || !medidaInformavel(value) ? value : `${value} (informar)` };
  });
}

const MEDIDAS_QUE_NAO_SAO_CONTAGEM = new Set(["G", "KG", "ML", "L", "BARRIL"]);
/** Quantidade em unidade de contagem a partir da qual vale perguntar se não era em gramas ("20 UN" de açúcar). */
const QUANTIDADE_QUE_PEDE_CONFERENCIA = 10;

/** Aviso (não bloqueia) para "20 UN" de um produto que se pesa: o erro clássico de digitar gramas sem trocar a unidade. */
export function avisoDeQuantidadeEmContagem(item: Pick<IngredientePrevisto, "quantity" | "unit" | "unitCost" | "ehFicha"> & { productName: string }): string | null {
  const unidade = normalizarUnidade(item.unit);
  const quantidade = lerNumero(item.quantity);
  if (item.ehFicha || !unidade || MEDIDAS_QUE_NAO_SAO_CONTAGEM.has(unidade)) return null;
  if (!Number.isFinite(quantidade) || quantidade < QUANTIDADE_QUE_PEDE_CONFERENCIA || !(item.unitCost > 0)) return null;
  const custo = (quantidade * item.unitCost).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  return `${formatarNumeroCurto(quantidade)} ${unidade} de ${item.productName} custam ${custo}. Se era em gramas, troque a unidade para G.`;
}

const formatarNumeroCurto = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 3 });

/** O rendimento já é peso ou volume (KG, G, L, ML): não há "porção" a pesar. */
export const rendeEmMedida = (unidade: string): boolean => ["KG", "G", "L", "ML"].includes(normalizarUnidade(unidade));

/** A medida em que dá para informar a conversão ("1 UN = ? G"); null quando a unidade não é uma delas. */
export function medidaInformavel(unidade: string): string | null {
  const u = normalizarUnidade(unidade);
  return (MEDIDAS_DA_FICHA as readonly string[]).includes(u) ? u : null;
}

/**
 * Unidade em que a pessoa provavelmente lança: grama e mililitro quando existem — é como a
 * cozinha pesa. Sem elas, a do estoque. Quem monta a ficha não deveria digitar 0,03 UN.
 */
export function unidadePadrao(unidadeDoProduto: string | null, conversoes: DishUnitConversion[]): string {
  const possiveis = unidadesPossiveis(unidadeDoProduto, conversoes);
  return possiveis.find((u) => u === "G") ?? possiveis.find((u) => u === "ML") ?? possiveis[0] ?? (normalizarUnidade(unidadeDoProduto) || "UN");
}

// ─── Custo previsto ──────────────────────────────────────────────────────────

export type IngredientePrevisto = {
  /** Texto do campo (aceita "0,5"); vazio conta como zero. */
  quantity: string;
  unit: string;
  /** Perda em PERCENTUAL, como o campo da tela (7 = 7%). */
  wasteFactor: string;
  /** Custo médio por 1 unidade de estoque do produto; 0 quando não há. */
  unitCost: number;
  productUnit: string | null;
  conversions: DishUnitConversion[];
  /** Ficha de produção como ingrediente: a unidade é a de rendimento dela e não há "estoque". */
  ehFicha?: boolean;
  /** Por que a ficha de produção não tem custo (incompleta), quando é o caso. */
  motivoDaFicha?: string | null;
};

/** Chave do ingrediente na lista: produto e ficha de produção têm ids de tabelas diferentes, então a ficha leva prefixo. */
export const chaveDoIngrediente = (item: { productId: string; componentDishId?: string | null }) =>
  item.componentDishId ? `ficha:${item.componentDishId}` : item.productId;

/** "0,5" e "0.5" são o mesmo número; vazio ou lixo viram NaN para quem decide o que fazer. */
export function lerNumero(texto: string | number | null | undefined): number {
  if (typeof texto === "number") return texto;
  const limpo = String(texto ?? "").trim().replace(/\s/g, "").replace(",", ".");
  return limpo === "" ? Number.NaN : Number(limpo);
}

/** Custo do ingrediente, ou null quando falta conversão ou custo (nunca um número errado). */
export function custoPrevisto(item: IngredientePrevisto): number | null {
  if (!item.unitCost) return null;
  const fator = fatorConversao(item.unit, item.productUnit, item.conversions);
  if (fator == null) return null;

  const quantidade = lerNumero(item.quantity);
  const perda = lerNumero(item.wasteFactor);
  const qtd = Number.isFinite(quantidade) ? quantidade : 0;
  const perdaFracao = Number.isFinite(perda) ? perda / 100 : 0;
  return qtd * fator * (1 + perdaFracao) * item.unitCost;
}

/**
 * Quantidade equivalente ao trocar a unidade da linha: 170 G → 0,17 KG. Sem isto o número ficava
 * igual e a unidade mudava por baixo (170 KG de alcatra). Só converte quando há fator conhecido;
 * senão devolve null e a quantidade fica como a pessoa digitou.
 */
export function converterAoTrocarUnidade(
  item: Pick<IngredientePrevisto, "quantity" | "unit" | "conversions">,
  novaUnidade: string
): { quantity: string; aviso: string } | null {
  const quantidade = lerNumero(item.quantity);
  if (!Number.isFinite(quantidade) || quantidade <= 0) return null;

  const de = normalizarUnidade(item.unit);
  const para = normalizarUnidade(novaUnidade);
  if (!de || !para || de === para) return null;

  const fator = fatorConversao(de, para, item.conversions);
  if (fator == null) return null;

  // A quantidade é gravada com 4 casas; arredondar aqui evita 0,1700000000000002 na tela.
  const convertida = Math.round(quantidade * fator * 10_000) / 10_000;
  if (convertida <= 0) return null;

  return {
    quantity: String(convertida),
    aviso: `Quantidade convertida: ${formatarQuantidade(quantidade)} ${de} = ${formatarQuantidade(convertida)} ${para}.`
  };
}

/** Por que o custo do ingrediente não foi calculado; null quando foi. */
export function motivoSemCusto(item: IngredientePrevisto): string | null {
  if (item.ehFicha) {
    if (!item.unitCost) return item.motivoDaFicha ?? "A ficha de produção ainda não tem custo: complete os ingredientes dela.";
    if (fatorConversao(item.unit, item.productUnit, []) == null) return `A ficha rende em ${normalizarUnidade(item.productUnit) || "(vazio)"}: use essa unidade.`;
    return null;
  }
  if (!item.unitCost) return "O produto ainda não tem custo médio no estoque.";
  if (fatorConversao(item.unit, item.productUnit, item.conversions) == null) {
    const de = normalizarUnidade(item.unit) || "(vazio)";
    const para = normalizarUnidade(item.productUnit) || "(vazio)";
    return `Sem conversão de ${de} para ${para}. Cadastre a conversão no produto (Estoque › Produtos).`;
  }
  return null;
}

/** 0,07 → "7"; 0,0525 → "5,25". Evita o 7.000000000000001 de multiplicar por 100 em float. */
export function fracaoParaPercentual(fracao: number): string {
  const percentual = Math.round((Number(fracao) || 0) * 10_000) / 100;
  return String(percentual);
}

/** "7" → 0,07 (4 casas, que é o que o banco guarda). */
export function percentualParaFracao(texto: string): number {
  const percentual = lerNumero(texto);
  if (!Number.isFinite(percentual)) return 0;
  return Math.round(percentual * 100) / 10_000;
}

// ─── Situação de cada prato ──────────────────────────────────────────────────

export type SituacaoDaFicha = "sem-ficha" | "incompleta" | "sem-preco" | "cmv-alto" | "ok";

type PratoParaSituacao = Pick<DishListItem, "itemsCount" | "custoIncompleto" | "salePriceDefault" | "cmvPercentual"> & { listingsCount?: number };

/**
 * Em que pé está a ficha. A ordem importa: custo parcial subestima o CMV, então
 * "incompleta" vem antes de qualquer julgamento sobre preço ou margem.
 */
export function situacaoDaFicha(prato: PratoParaSituacao): SituacaoDaFicha {
  if (prato.itemsCount === 0) return "sem-ficha";
  if (prato.custoIncompleto) return "incompleta";
  // Prato do delivery pode não ter preço no salão e ter o de cada loja: aí o preço existe, só não é um.
  if (prato.salePriceDefault == null && !(prato.listingsCount && prato.listingsCount > 0)) return "sem-preco";
  if (prato.cmvPercentual != null && prato.cmvPercentual > CMV_ALTO) return "cmv-alto";
  return "ok";
}

export type FaixaDeCmv = { tom: "success" | "warning" | "danger"; rotulo: string };

export function faixaDeCmv(cmv: number | null | undefined): FaixaDeCmv | null {
  if (cmv == null || !Number.isFinite(cmv)) return null;
  if (cmv > CMV_ALTO) return { tom: "danger", rotulo: "alto" };
  if (cmv > CMV_BOM) return { tom: "warning", rotulo: "atenção" };
  return { tom: "success", rotulo: "bom" };
}

// ─── Lista: busca, filtro, ordem ─────────────────────────────────────────────

/** Sem acento, minúsculo e com espaços únicos: "Purê" acha "pure". */
export function normalizarBusca(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export type FiltroDaLista = {
  busca: string;
  /** Salão, delivery ou os dois. */
  menu: FiltroDeCardapio;
  /** Categoria principal ou subcategoria; a principal inclui as subcategorias dela. */
  categoriaId: string;
  situacao: SituacaoDaFicha | "todos";
  mostrarInativos: boolean;
};

export function filtrarPratos(pratos: DishListItem[], filtro: FiltroDaLista): DishListItem[] {
  // Cada palavra digitada precisa aparecer, em qualquer ordem: "risoto camarao" acha "Risoto de camarão".
  const palavras = normalizarBusca(filtro.busca).split(" ").filter(Boolean);
  return pratos.filter((prato) => {
    if (!filtro.mostrarInativos && !prato.isActive) return false;
    if (!cardapioCombina(prato, filtro.menu)) return false;
    if (filtro.categoriaId && !categoriaCombina(prato, filtro.categoriaId, filtro.menu)) return false;
    if (filtro.situacao !== "todos" && situacaoDaFicha(prato) !== filtro.situacao) return false;
    if (palavras.length === 0) return true;
    const texto = normalizarBusca(`${prato.name} ${prato.code ?? ""} ${prato.category?.name ?? ""} ${prato.category?.parentName ?? ""}`);
    return palavras.every((palavra) => texto.includes(palavra));
  });
}

export type OrdemDaLista = "nome" | "cmv" | "margem" | "pendencias";

const porNome = (a: DishListItem, b: DishListItem) => a.name.localeCompare(b.name, "pt-BR");

/** Quem não tem o número vai para o fim — "sem CMV" não é "CMV baixo". */
function nulosPorUltimo(a: number | null, b: number | null, decrescente: boolean): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return decrescente ? b - a : a - b;
}

const PESO_PENDENCIA: Record<SituacaoDaFicha, number> = {
  "sem-ficha": 0, incompleta: 1, "sem-preco": 2, "cmv-alto": 3, ok: 4
};

export function ordenarPratos(pratos: DishListItem[], ordem: OrdemDaLista): DishListItem[] {
  const copia = [...pratos];
  switch (ordem) {
    case "cmv":
      return copia.sort((a, b) => nulosPorUltimo(a.cmvPercentual, b.cmvPercentual, true) || porNome(a, b));
    case "margem":
      return copia.sort((a, b) => nulosPorUltimo(a.margemBruta, b.margemBruta, false) || porNome(a, b));
    case "pendencias":
      return copia.sort((a, b) => PESO_PENDENCIA[situacaoDaFicha(a)] - PESO_PENDENCIA[situacaoDaFicha(b)] || porNome(a, b));
    default:
      return copia.sort(porNome);
  }
}

/**
 * Quantos pratos em cada situação, para os contadores dos filtros e a barra de andamento.
 * Por padrão só os ATIVOS: ninguém monta ficha de prato que saiu. Os chips passam
 * `incluirInativos` quando "Mostrar inativos" está ligado, para o número bater com a lista.
 */
export function contarPorSituacao(
  pratos: DishListItem[],
  incluirInativos = false
): Record<SituacaoDaFicha, number> & { total: number; comFicha: number } {
  const contagem = { "sem-ficha": 0, incompleta: 0, "sem-preco": 0, "cmv-alto": 0, ok: 0, total: 0, comFicha: 0 };
  for (const prato of pratos) {
    if (!prato.isActive && !incluirInativos) continue;
    contagem[situacaoDaFicha(prato)] += 1;
    contagem.total += 1;
    if (prato.itemsCount > 0) contagem.comFicha += 1;
  }
  return contagem;
}

/** Quantidade sem zeros inúteis: 150 → "150", 0,25 → "0,25", 1,5 → "1,5". */
export function formatarQuantidade(quantidade: number): string {
  return quantidade.toLocaleString("pt-BR", { maximumFractionDigits: 4 });
}

// ─── Rótulos ─────────────────────────────────────────────────────────────────

const CANAIS: Record<string, string> = {
  NOVENTA_NOVE: "99 Food",
  IFOOD: "iFood",
  KEETA: "Keeta",
  SALAO: "Salão"
};

export function rotuloDoCanal(canal: string): string {
  return CANAIS[canal] ?? canal;
}

export const ROTULO_DA_SITUACAO: Record<SituacaoDaFicha, string> = {
  "sem-ficha": "Sem ficha",
  incompleta: "Incompleta",
  "sem-preco": "Sem preço",
  "cmv-alto": "CMV alto",
  ok: "Pronta"
};

// ─── Formulário: validação e payload ─────────────────────────────────────────

export type CamposDaFicha = {
  name: string;
  code: string;
  /** Salão ou delivery: a categoria escolhida precisa ser do mesmo cardápio. */
  menu: DishMenu;
  categoryId: string;
  /** Outro cardápio em que o mesmo prato também é vendido; null = só em `menu`. */
  alsoMenu: DishMenu | null;
  /** Categoria no outro cardápio. */
  alsoCategoryId: string;
  salePriceDefault: string;
  yieldQty: string;
  yieldUnit: string;
  /** Peso de cada porção em gramas; vazio = não informado. */
  portionWeightG: string;
  /** Validade de uso do preparo, em dias; vazio = não informado. */
  shelfLifeDays: string;
  notes: string;
};

export type ItemDaFicha = IngredientePrevisto & {
  tempId: string;
  /** Vazio quando o ingrediente é uma ficha de produção: aí vale `componentDishId`. */
  productId: string;
  componentDishId?: string | null;
  productName: string;
  notes: string;
  /** Texto "1 UN = 5 KG (lido do nome do produto)" quando a conversão veio do nome. */
  embalagemInferida?: string | null;
  /** "Quantidade convertida: 170 G = 0,17 KG." logo depois de trocar a unidade; some ao editar a quantidade. */
  avisoDeConversao?: string | null;
  /** A quantidade foi digitada nesta tela: trocar a unidade só corrige o rótulo (6 → "6 KG"), não converte o número. */
  quantidadeDigitada?: boolean;
};

export type ErroDoItem = { campo: "quantity" | "wasteFactor"; mensagem: string };

export type ErrosDaFicha = {
  name?: string;
  salePriceDefault?: string;
  yieldQty?: string;
  portionWeightG?: string;
  shelfLifeDays?: string;
  /** Por `tempId` do ingrediente (de qualquer das duas listas); `campo` diz qual entrada corrigir. */
  itens: Record<string, ErroDoItem>;
  /** Prato nos dois cardápios sem nenhuma quantidade do delivery: as do a la carte não valem para ele. */
  semQuantidadesDoOutro?: string;
};

/**
 * `itensDoOutro` são as quantidades do outro cardápio (o delivery), obrigatórias quando o prato é vendido nos dois:
 * a quantidade do a la carte não é a do delivery.
 */
export function validarFicha(campos: CamposDaFicha, itens: ItemDaFicha[], itensDoOutro: ItemDaFicha[] = []): ErrosDaFicha {
  const erros: ErrosDaFicha = { itens: {} };
  if (campos.alsoMenu && itensDoOutro.length === 0) {
    erros.semQuantidadesDoOutro = "Informe as quantidades do delivery: as do a la carte não valem para ele.";
  }

  if (!campos.name.trim()) erros.name = "Informe o nome do prato.";

  if (campos.salePriceDefault.trim() !== "") {
    const preco = lerNumero(campos.salePriceDefault);
    if (!Number.isFinite(preco) || preco < 0) erros.salePriceDefault = "Informe um preço válido (zero ou mais).";
  }

  const rendimento = lerNumero(campos.yieldQty);
  if (!Number.isFinite(rendimento) || rendimento <= 0) erros.yieldQty = "O rendimento precisa ser maior que zero.";

  if (campos.portionWeightG.trim() !== "") {
    const peso = lerNumero(campos.portionWeightG);
    if (!Number.isFinite(peso) || peso <= 0) erros.portionWeightG = "O peso da porção precisa ser maior que zero (em gramas).";
  }
  if (campos.shelfLifeDays.trim() !== "") {
    const dias = lerNumero(campos.shelfLifeDays);
    if (!Number.isInteger(dias) || dias <= 0) erros.shelfLifeDays = "A validade precisa ser um número inteiro de dias, maior que zero.";
  }

  for (const item of [...itens, ...(campos.alsoMenu ? itensDoOutro : [])]) {
    const quantidade = lerNumero(item.quantity);
    if (!Number.isFinite(quantidade) || quantidade <= 0) {
      erros.itens[item.tempId] = { campo: "quantity", mensagem: "Informe a quantidade (maior que zero)." };
      continue;
    }
    if (item.wasteFactor.trim() !== "") {
      const perda = lerNumero(item.wasteFactor);
      if (!Number.isFinite(perda) || perda < 0 || perda > 100) {
        erros.itens[item.tempId] = { campo: "wasteFactor", mensagem: "A perda deve ficar entre 0% e 100%." };
      }
    }
  }

  return erros;
}

export type OndeVende = DishMenu | "AMBOS";

export const ondeVende = (campos: Pick<CamposDaFicha, "menu" | "alsoMenu">): OndeVende => (campos.alsoMenu ? "AMBOS" : campos.menu);

/**
 * "Vendido em" do formulário: salão, delivery ou os dois. Ficar nos dois guarda o outro cardápio; sair de um
 * dos dois mantém o que sobrou (e a categoria dele); trocar de cardápio solto limpa a categoria que ficou do outro lado.
 */
export function trocarOndeVende(campos: CamposDaFicha, novo: OndeVende): CamposDaFicha {
  const atual = ondeVende(campos);
  if (novo === atual) return campos;
  // O prato nos dois cardápios tem o salão como principal e o delivery como segundo: um prato só do delivery que passa
  // a sair também no salão troca de lugar (com a categoria que tinha, que passa a ser a do delivery).
  if (novo === "AMBOS") {
    return campos.menu === "DELIVERY"
      ? { ...campos, menu: "CARDAPIO", categoryId: "", alsoMenu: "DELIVERY", alsoCategoryId: campos.categoryId }
      : { ...campos, alsoMenu: "DELIVERY", alsoCategoryId: "" };
  }
  if (campos.alsoMenu) {
    // Era nos dois: fica o cardápio escolhido, com a categoria que ele já tinha.
    return novo === campos.menu
      ? { ...campos, alsoMenu: null, alsoCategoryId: "" }
      : { ...campos, menu: novo, categoryId: campos.alsoCategoryId, alsoMenu: null, alsoCategoryId: "" };
  }
  return { ...campos, menu: novo, categoryId: "" };
}

export function temErros(erros: ErrosDaFicha): boolean {
  return Boolean(erros.name || erros.salePriceDefault || erros.yieldQty || erros.portionWeightG || erros.shelfLifeDays || erros.semQuantidadesDoOutro || Object.keys(erros.itens).length > 0);
}

/** O que o backend espera: números de verdade, unidade normalizada e perda como fração. */
export function montarPayloadDaFicha(
  campos: CamposDaFicha,
  itens: ItemDaFicha[],
  opcoes: { id?: string; isActive?: boolean; fichaDeProducao?: boolean } = {},
  itensDoOutro: ItemDaFicha[] = []
): Record<string, unknown> {
  // Ficha de produção não é vendida: sem preço, categoria nem segundo cardápio.
  const producao = opcoes.fichaDeProducao === true;
  const preco = producao ? Number.NaN : lerNumero(campos.salePriceDefault);
  const paraOBanco = (lista: ItemDaFicha[]) => lista.map((item, indice) => ({
    // Ingrediente é um produto comprado OU uma ficha de produção, nunca os dois.
    productId: item.componentDishId ? null : item.productId,
    componentDishId: item.componentDishId ?? null,
    quantity: lerNumero(item.quantity),
    unit: normalizarUnidade(item.unit) || item.unit.trim(),
    wasteFactor: percentualParaFracao(item.wasteFactor),
    notes: item.notes.trim() || null,
    sortOrder: indice
  }));
  return {
    ...(opcoes.id ? { id: opcoes.id } : {}),
    name: campos.name.trim(),
    code: campos.code.trim(),
    // Ficha de produção não é de cardápio nenhum; "CARDAPIO" é só o padrão do cadastro, e é por ele que o custo a lê.
    menu: producao ? "CARDAPIO" : campos.menu,
    ...(producao ? { fichaDeProducao: true } : {}),
    categoryId: producao ? "" : campos.categoryId,
    alsoMenu: producao ? null : campos.alsoMenu,
    alsoCategoryId: campos.alsoMenu && !producao ? campos.alsoCategoryId : "",
    salePriceDefault: Number.isFinite(preco) ? preco : null,
    yieldQty: lerNumero(campos.yieldQty),
    yieldUnit: campos.yieldUnit.trim().toUpperCase() || "UN",
    // Vazio limpa o valor gravado (null); preenchido grava o número.
    // Rendimento já em peso/volume (9,1 KG): o peso da porção não faz sentido e um valor antigo ali enganaria o custo por kg.
    portionWeightG: campos.portionWeightG.trim() === "" || (producao && rendeEmMedida(campos.yieldUnit)) ? null : lerNumero(campos.portionWeightG),
    shelfLifeDays: campos.shelfLifeDays.trim() === "" ? null : lerNumero(campos.shelfLifeDays),
    notes: campos.notes.trim(),
    ...(opcoes.isActive === undefined ? {} : { isActive: opcoes.isActive }),
    items: paraOBanco(itens),
    // As quantidades do delivery só vão quando o prato é vendido nos dois cardápios.
    ...(campos.alsoMenu && !producao ? { alsoItems: paraOBanco(itensDoOutro) } : {})
  };
}

/** Custo de 1 kg do preparo, a partir do custo de uma porção e do peso dela (em gramas); null sem peso ou sem custo. */
export function custoPorKg(custoPorPorcao: number | null | undefined, pesoDaPorcaoG: number | null | undefined): number | null {
  if (custoPorPorcao == null || pesoDaPorcaoG == null || !Number.isFinite(custoPorPorcao) || !(pesoDaPorcaoG > 0)) return null;
  return (custoPorPorcao / pesoDaPorcaoG) * 1000;
}

/** "4 dias" / "1 dia". */
export const rotuloDeDias = (dias: number): string => `${dias} ${dias === 1 ? "dia" : "dias"}`;

/** Totais ao vivo do formulário, na mesma regra do backend (preço é por porção). */
export function resumoDaFicha(campos: Pick<CamposDaFicha, "salePriceDefault" | "yieldQty">, itens: IngredientePrevisto[]) {
  const custoDaReceita = itens.reduce((soma, item) => soma + (custoPrevisto(item) ?? 0), 0);
  const rendimento = lerNumero(campos.yieldQty);
  const porcoes = Number.isFinite(rendimento) && rendimento > 0 ? rendimento : 1;
  const custoPorPorcao = custoDaReceita / porcoes;
  const preco = lerNumero(campos.salePriceDefault);
  const temPreco = Number.isFinite(preco) && preco >= 0 && campos.salePriceDefault.trim() !== "";

  return {
    custoDaReceita,
    custoPorPorcao,
    margemBruta: temPreco ? preco - custoPorPorcao : null,
    cmvPercentual: temPreco && preco > 0 ? (custoPorPorcao / preco) * 100 : null,
    incompleto: itens.some((item) => custoPrevisto(item) == null)
  };
}
