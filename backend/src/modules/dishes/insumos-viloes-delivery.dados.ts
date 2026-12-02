import { prisma } from "../../config/database.js";
import { DIAS_PADRAO, calcularRazoes, carregarLinhasDeRazaoDa99 } from "./dish-net-ratios.js";
import { DIAS_DO_VOLUME } from "./insumos-radar.dados.js";
import { somaDias } from "./insumos-radar.js";
import { montarVolumeDoDelivery, type VolumeDoDelivery } from "./insumos-viloes-delivery.js";

/** A 99 grava `orderDate` com o relógio de São Paulo marcado como UTC: o dia começa em 00:00Z. */
const inicioDoDia = (dia: string) => new Date(`${dia}T00:00:00.000Z`);

export type VendasDoDelivery = VolumeDoDelivery & {
  pedidosNoPeriodo: number;
  /** Pedidos com pelo menos um item gravado: abaixo do total, o volume está incompleto. */
  pedidosComItens: number;
  /** Líquido ÷ preço de tabela da 99 toda; null sem pedido com preço de tabela. */
  razaoLiquida: number | null;
};

/** Itens vendidos na 99 nos últimos 30 dias fechados (até ontem), já ligados aos pratos. */
export async function carregarVendasDoDelivery(hoje: string): Promise<VendasDoDelivery> {
  const orderDate = { gte: inicioDoDia(somaDias(hoje, -DIAS_DO_VOLUME)), lt: inicioDoDia(hoje) };
  const pedidos = { channel: "DELIVERY", orderDate, deliveryStore: { platform: "NOVENTA_NOVE" as const, active: true } };

  const [itens, listagens, pedidosNoPeriodo, linhasDeRazao] = await Promise.all([
    prisma.noventaNoveSaleItem.findMany({
      where: { orderDate, deliveryStore: { platform: "NOVENTA_NOVE", active: true } },
      select: { deliveryStoreId: true, externalOrderId: true, appItemId: true, name: true, quantity: true, unitPriceCents: true },
    }),
    // Também as inativas: o item vendido no mês pode ter saído do cardápio depois.
    prisma.dishListing.findMany({
      where: { channel: "NOVENTA_NOVE" },
      select: { dishId: true, deliveryStoreId: true, externalItemId: true, externalName: true, price: true, isActive: true },
    }),
    prisma.noventaNoveSale.count({ where: pedidos }),
    carregarLinhasDeRazaoDa99(new Date(Date.now() - DIAS_PADRAO * 86_400_000)),
  ]);

  const razoes = calcularRazoes(linhasDeRazao, DIAS_PADRAO);
  const volume = montarVolumeDoDelivery(
    itens,
    listagens.map((l) => ({ ...l, price: Number(l.price) })),
    { porLoja: new Map(razoes.lojas.map((l) => [l.deliveryStoreId, l.razao])), plataforma: razoes.plataforma.razao },
  );
  // Pedido marcado como lido mas sem item (detalhe vazio) não conta: o volume dele continua faltando.
  const pedidosComItens = Math.min(pedidosNoPeriodo, new Set(itens.map((i) => `${i.deliveryStoreId}|${i.externalOrderId}`)).size);
  return { ...volume, pedidosNoPeriodo, pedidosComItens, razaoLiquida: razoes.plataforma.razao };
}
