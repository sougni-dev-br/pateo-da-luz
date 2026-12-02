import { Prisma } from "@prisma/client";
import { prisma } from "../../../../config/database.js";
import { NoventaNoveApiException, callNoventaNoveShop } from "./noventa-nove-http-client.js";

// Itens vendidos em cada pedido de delivery da 99. O bill financeiro só traz valores do pedido; o detalhe
// (GET /v1/order/order/detail) traz os pratos. É daí que sai o volume por prato dos "vilões do delivery".
// A 99 aceita ~1–2 pedidos/s no total: o importador anda devagar e pára por tempo, não por quantidade.

export type ItemDoPedido = {
  itemSeq: number;
  appItemId: string | null;
  name: string;
  quantity: number;
  unitPriceCents: number;
  totalPriceCents: number;
  subItems: Array<{ name: string; group: string | null; quantity: number; unitPriceCents: number }> | null;
};

type Bruto = Record<string, unknown>;

const inteiro = (valor: unknown, padrao: number): number => {
  const n = typeof valor === "string" ? Number(valor) : valor;
  return typeof n === "number" && Number.isFinite(n) ? Math.round(n) : padrao;
};
const texto = (valor: unknown): string | null => (typeof valor === "string" && valor.trim() ? valor.trim() : typeof valor === "number" ? String(valor) : null);

/** O detalhe veio num formato que dá para ler? Lista ausente, ou cheia sem nenhum item legível, é formato inesperado. */
export function detalheLegivel(detalhe: unknown, itens: ItemDoPedido[]): boolean {
  const lista = (detalhe as { order_items?: unknown } | null)?.order_items;
  return Array.isArray(lista) && (lista.length === 0 || itens.length > 0);
}

/**
 * Lê os itens do detalhe do pedido. Aceita o que a 99 manda (`app_item_id`, `name`, `amount`, `sku_price`, `total_price`,
 * `sub_item_list`) e descarta o que não tem nome ou quantidade válida: um item torto não pode derrubar o pedido inteiro.
 * Dados do cliente nunca entram aqui: só o que foi vendido.
 */
export function extrairItensDoPedido(detalhe: unknown): ItemDoPedido[] {
  const lista = (detalhe as { order_items?: unknown } | null)?.order_items;
  if (!Array.isArray(lista)) return [];
  const itens: ItemDoPedido[] = [];
  for (const bruto of lista as Bruto[]) {
    const name = texto(bruto?.name);
    const quantity = inteiro(bruto?.amount, 1);
    if (!name || quantity <= 0) continue;
    // -1 = a 99 não informou o preço (diferente de 0, que é item de graça).
    const unitPriceCents = inteiro(bruto.sku_price, -1);
    const sub = Array.isArray(bruto.sub_item_list) ? (bruto.sub_item_list as Bruto[]) : [];
    const subItems = sub.flatMap((s) => {
      const nome = texto(s?.name);
      return nome ? [{ name: nome, group: texto(s.content_name), quantity: Math.max(1, inteiro(s.amount, 1)), unitPriceCents: inteiro(s.sku_price, 0) }] : [];
    });
    itens.push({
      itemSeq: itens.length,
      appItemId: texto(bruto.app_item_id),
      name,
      quantity,
      unitPriceCents,
      totalPriceCents: inteiro(bruto.total_price, Math.max(0, unitPriceCents) * quantity),
      subItems: subItems.length > 0 ? subItems : null,
    });
  }
  return itens;
}

export type PedidoPendente = { id: string; deliveryStoreId: string; externalOrderId: string; orderDate: Date; appShopId: string };
export type BuscarDetalhe = (pedido: PedidoPendente) => Promise<unknown>;

export type OpcoesDaImportacao = {
  /** Tempo máximo da rodada: a rodada diária divide a cota da 99 com o sync de vendas e o cardápio. */
  orcamentoMs: number;
  /** Só pedidos dos últimos N dias (as telas olham 30–90 dias). */
  desdeDias: number;
  /** Intervalo entre chamadas à 99. */
  intervaloMs?: number;
  buscarDetalhe?: BuscarDetalhe;
  /** Há um sync de vendas/cardápio rodando? Os dois dividem a cota da 99: a importação cede a vez. */
  sincronizando?: () => boolean;
  agora?: () => number;
  dormir?: (ms: number) => Promise<void>;
};

export type ResultadoDaImportacao = {
  pedidosLidos: number;
  itensGravados: number;
  falhas: number;
  pendentesRestantes: number;
  parouPor: "ACABOU" | "TEMPO" | "LIMITE_DA_99" | "AUTENTICACAO" | "SYNC";
};

const INTERVALO_PADRAO_MS = 700;
const LOTE = 200;
const TENTATIVAS_NO_LIMITE = 3;
// A janela do limite da 99 é de 20 s (como nas outras chamadas): esperar menos só gasta tentativa.
const ESPERA_NO_LIMITE_MS = 21_000;
/** Janela dos pedidos que valem importar: as telas olham 30–90 dias. */
export const ITENS_DESDE_DIAS = 120;

const buscarNaApi: BuscarDetalhe = (pedido) =>
  callNoventaNoveShop<unknown>(pedido.deliveryStoreId, pedido.appShopId, {
    path: "/v1/order/order/detail",
    query: { order_id: pedido.externalOrderId },
  });

function condicaoDePendentes(desdeDias: number, agora: number): Prisma.NoventaNoveSaleWhereInput {
  return {
    channel: "DELIVERY",
    itemsFetchedAt: null,
    orderDate: { gte: new Date(agora - desdeDias * 86_400_000) },
    deliveryStore: { platform: "NOVENTA_NOVE", active: true, NOT: { externalId: { startsWith: "PENDENTE-" } } },
  };
}

// Pedido que falhou e loja sem autorização saem da consulta: com o filtro só depois do take, os mesmos 200 voltariam sempre.
async function proximosPendentes(desdeDias: number, agora: number, pedidosComFalha: string[], lojasBloqueadas: string[]): Promise<PedidoPendente[]> {
  const base = condicaoDePendentes(desdeDias, agora);
  const linhas = await prisma.noventaNoveSale.findMany({
    where: { ...base, id: { notIn: pedidosComFalha }, deliveryStoreId: { notIn: lojasBloqueadas } },
    select: { id: true, deliveryStoreId: true, externalOrderId: true, orderDate: true, deliveryStore: { select: { externalId: true } } },
    orderBy: { orderDate: "desc" },
    take: LOTE,
  });
  return linhas.map((l) => ({ id: l.id, deliveryStoreId: l.deliveryStoreId, externalOrderId: l.externalOrderId, orderDate: l.orderDate, appShopId: l.deliveryStore.externalId }));
}

export async function contarPendentes(desdeDias: number, agora = Date.now()): Promise<number> {
  return prisma.noventaNoveSale.count({ where: condicaoDePendentes(desdeDias, agora) });
}

async function gravar(pedido: PedidoPendente, itens: ItemDoPedido[]): Promise<void> {
  await prisma.$transaction([
    prisma.noventaNoveSaleItem.createMany({
      skipDuplicates: true,
      data: itens.map((i) => ({
        deliveryStoreId: pedido.deliveryStoreId,
        externalOrderId: pedido.externalOrderId,
        orderDate: pedido.orderDate,
        itemSeq: i.itemSeq,
        appItemId: i.appItemId,
        name: i.name,
        quantity: i.quantity,
        unitPriceCents: i.unitPriceCents,
        totalPriceCents: i.totalPriceCents,
        subItems: i.subItems ?? Prisma.DbNull,
      })),
    }),
    prisma.noventaNoveSale.update({ where: { id: pedido.id }, data: { itemsFetchedAt: new Date() } }),
  ]);
}

let emAndamento = false;
export const importacaoDeItensEmAndamento = () => emAndamento;

/** Uma rodada por vez: a rodada diária e o disparo manual dividem a mesma cota da 99. Devolve null se já há uma rodando. */
export async function importarItensGuardado(opcoes: OpcoesDaImportacao): Promise<ResultadoDaImportacao | null> {
  if (emAndamento) return null;
  emAndamento = true;
  try {
    return await importarItensPendentes(opcoes);
  } finally {
    emAndamento = false;
  }
}

/**
 * Busca o detalhe dos pedidos que ainda não têm itens, do mais novo para o mais antigo, até acabar o tempo.
 * Só marca o pedido como lido quando o detalhe veio: falha deixa o pedido para a próxima rodada.
 */
export async function importarItensPendentes(opcoes: OpcoesDaImportacao): Promise<ResultadoDaImportacao> {
  const agora = opcoes.agora ?? Date.now;
  const dormir = opcoes.dormir ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const buscarDetalhe = opcoes.buscarDetalhe ?? buscarNaApi;
  const intervalo = opcoes.intervaloMs ?? INTERVALO_PADRAO_MS;
  const sincronizando = opcoes.sincronizando ?? (() => false);
  const fim = agora() + opcoes.orcamentoMs;
  const resultado: ResultadoDaImportacao = { pedidosLidos: 0, itensGravados: 0, falhas: 0, pendentesRestantes: 0, parouPor: "ACABOU" };
  const comFalha = new Set<string>();
  const lojasBloqueadas = new Set<string>();

  parada: for (;;) {
    const lote = await proximosPendentes(opcoes.desdeDias, agora(), [...comFalha], [...lojasBloqueadas]);
    if (lote.length === 0) break;
    for (const pedido of lote) {
      if (agora() >= fim) { resultado.parouPor = "TEMPO"; break parada; }
      if (sincronizando()) { resultado.parouPor = "SYNC"; break parada; }
      if (lojasBloqueadas.has(pedido.deliveryStoreId)) continue;
      let detalhe: unknown;
      let leu = false;
      for (let tentativa = 1; tentativa <= TENTATIVAS_NO_LIMITE && !leu; tentativa++) {
        try {
          detalhe = await buscarDetalhe(pedido);
          leu = true;
        } catch (erro: unknown) {
          const info = erro instanceof NoventaNoveApiException ? erro.info : null;
          if (info?.isAuthError) { lojasBloqueadas.add(pedido.deliveryStoreId); break; }
          if (info?.isRateLimit && tentativa < TENTATIVAS_NO_LIMITE) { await dormir(ESPERA_NO_LIMITE_MS); continue; }
          if (info?.isRateLimit) { resultado.parouPor = "LIMITE_DA_99"; break parada; }
          break; // outro erro: este pedido fica para a próxima rodada
        }
      }
      if (!leu) { resultado.falhas++; comFalha.add(pedido.id); await dormir(intervalo); continue; }
      const itens = extrairItensDoPedido(detalhe);
      // Marcar como lido um formato que não entendemos esconderia o pedido para sempre.
      if (!detalheLegivel(detalhe, itens)) { resultado.falhas++; comFalha.add(pedido.id); await dormir(intervalo); continue; }
      await gravar(pedido, itens);
      resultado.pedidosLidos++;
      resultado.itensGravados += itens.length;
      await dormir(intervalo);
    }
  }
  // Loja sem autorização não pode passar por rodada limpa, mas também não impede as outras de andar.
  if (resultado.parouPor === "ACABOU" && lojasBloqueadas.size > 0) resultado.parouPor = "AUTENTICACAO";
  resultado.pendentesRestantes = await contarPendentes(opcoes.desdeDias, agora());
  return resultado;
}
