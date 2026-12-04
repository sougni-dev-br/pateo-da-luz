// Volume e preço dos pratos no delivery da 99, a partir dos itens dos pedidos. Pura.
//
// Cada item vendido é ligado ao prato pela listagem importada do cardápio da 99. O preço que vira base do CMV é o
// do item no pedido vezes a fração que de fato chega ao caixa naquela loja (a mesma "razão líquida" das fichas).
// Só a 99 informa itens: iFood e Keeta ficam fora do volume.

export type ItemVendido = {
  deliveryStoreId: string;
  appItemId: string | null;
  name: string;
  quantity: number;
  /** Preço do item sem os adicionais, em centavos. 0 = saiu de graça; negativo = o pedido não informou o preço. */
  unitPriceCents: number;
};

export type ListagemDa99 = {
  dishId: string;
  deliveryStoreId: string | null;
  externalItemId: string;
  externalName: string;
  price: number;
  isActive: boolean;
};

export type RazoesDaVenda = { porLoja: ReadonlyMap<string, number | null>; plataforma: number | null };

export type VolumeDoPrato = {
  unidades: number;
  /** Média do que entra no caixa por unidade; null sem razão líquida para alguma das vendas. */
  precoRecebido: number | null;
};

export type VolumeDoDelivery = {
  porPrato: Map<string, VolumeDoPrato>;
  unidadesVendidas: number;
  /** Unidades em que o pedido não trouxe o preço e valeu o do cardápio. */
  unidadesComPrecoDoCardapio: number;
  /** Itens vendidos que não casaram com nenhum prato do ERP, somados por nome, os mais vendidos primeiro. */
  itensSemPrato: Array<{ name: string; quantity: number }>;
};

// Sem acento, caixa nem pontuação: a importação do cardápio também trata "…fritas" e "…fritas." como o mesmo prato.
const normalizar = (texto: string) => texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[.,;:!?"'()]+/g, " ").replace(/\s+/g, " ").trim();
const chave = (loja: string | null, valor: string) => `${loja ?? ""}|${valor}`;

/** Índice chave → listagem; null quando a chave aponta para pratos diferentes (ambíguo: não casa). */
type Indice = Map<string, ListagemDa99 | null>;

function indexar(indice: Indice, k: string, listagem: ListagemDa99) {
  const atual = indice.get(k);
  if (atual === undefined) indice.set(k, listagem);
  // Listagem que saiu do cardápio não disputa a chave com a que está no ar.
  else if (atual && atual.dishId !== listagem.dishId && atual.isActive === listagem.isActive) indice.set(k, null);
}

function criarCasador(listagens: ListagemDa99[]) {
  const porLojaECodigo: Indice = new Map();
  const porCodigo: Indice = new Map();
  const porLojaENome: Indice = new Map();
  const porNome: Indice = new Map();
  // As ativas entram primeiro e têm a preferência.
  for (const l of [...listagens].sort((x, y) => Number(y.isActive) - Number(x.isActive))) {
    indexar(porLojaECodigo, chave(l.deliveryStoreId, l.externalItemId), l);
    indexar(porCodigo, l.externalItemId, l);
    indexar(porLojaENome, chave(l.deliveryStoreId, normalizar(l.externalName)), l);
    indexar(porNome, normalizar(l.externalName), l);
  }
  // Do mais seguro para o menos: código na loja, nome na loja, código em qualquer loja, nome em qualquer loja.
  return (item: ItemVendido): ListagemDa99 | null => {
    const nome = normalizar(item.name);
    const { appItemId, deliveryStoreId } = item;
    return (
      (appItemId ? porLojaECodigo.get(chave(deliveryStoreId, appItemId)) : null) ??
      porLojaENome.get(chave(deliveryStoreId, nome)) ??
      (appItemId ? porCodigo.get(appItemId) : null) ??
      porNome.get(nome) ??
      null
    );
  };
}

export function montarVolumeDoDelivery(itens: ItemVendido[], listagens: ListagemDa99[], razoes: RazoesDaVenda): VolumeDoDelivery {
  const casar = criarCasador(listagens);
  const acumulado = new Map<string, { unidades: number; recebido: number; semRazao: boolean }>();
  const semPrato = new Map<string, { name: string; quantity: number }>();
  let unidadesVendidas = 0;
  let unidadesComPrecoDoCardapio = 0;

  for (const item of itens) {
    unidadesVendidas += item.quantity;
    const listagem = casar(item);
    if (!listagem) {
      const k = normalizar(item.name);
      semPrato.set(k, { name: semPrato.get(k)?.name ?? item.name, quantity: (semPrato.get(k)?.quantity ?? 0) + item.quantity });
      continue;
    }
    const razao = razoes.porLoja.get(item.deliveryStoreId) ?? razoes.plataforma;
    // Brinde (0) é receita zero; só o preço não informado cai no do cardápio.
    if (item.unitPriceCents < 0) unidadesComPrecoDoCardapio += item.quantity;
    const preco = item.unitPriceCents >= 0 ? item.unitPriceCents / 100 : listagem.price;
    const a = acumulado.get(listagem.dishId) ?? { unidades: 0, recebido: 0, semRazao: false };
    a.unidades += item.quantity;
    if (razao == null) a.semRazao = true;
    else a.recebido += preco * razao * item.quantity;
    acumulado.set(listagem.dishId, a);
  }

  const porPrato = new Map<string, VolumeDoPrato>(
    [...acumulado].map(([dishId, a]) => [dishId, { unidades: a.unidades, precoRecebido: a.semRazao || a.unidades <= 0 ? null : a.recebido / a.unidades }]),
  );
  return { porPrato, unidadesVendidas, unidadesComPrecoDoCardapio, itensSemPrato: [...semPrato.values()].sort((a, b) => b.quantity - a.quantity) };
}
