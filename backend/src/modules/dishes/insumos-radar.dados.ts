import type { Request, Response } from "express";
import { prisma } from "../../config/database.js";
import { requireMenuPermission } from "../security/security-utils.js";
import { userHasPermission } from "../security/menu-permissions.js";
import { SITUACAO_RECEBIDA } from "../integrations/agile/agile-situacao.js";
import {
  CATEGORIAS_DE_COMIDA, JANELA_BASE_DIAS, montarRadar, porcoesPorPrato, somaDias,
  type CompraDeInsumo, type LinhaDoRadar,
} from "./insumos-radar.js";

// Leituras compartilhadas pelo radar, pelo simulador e pelos vilões: preço de compra e vendas do salão.

/** Janela de venda que vira "o mês": 30 dias fechados, até ontem. */
export const DIAS_DO_VOLUME = 30;

/** Tudo aqui é preço de compra: só vê quem tem a permissão de custos do estoque, a mesma que protege o custo nas outras telas. */
export async function exigirCustos(request: Request, response: Response) {
  const user = await requireMenuPermission(request, response);
  if (!user) return null;
  if (!(await userHasPermission(user, "inventory-costs", "view"))) {
    response.status(403).json({ message: "Usuário sem permissão para ver custos do estoque." });
    return null;
  }
  return user;
}

const dia = (data: Date) => data.toISOString().slice(0, 10);

/**
 * Porções vendidas por prato nos últimos 30 dias fechados (até ontem: o dia de hoje ainda está incompleto), pelo vínculo
 * produto do PDV ↔ prato do salão. Só venda RECEBIDA conta, como nas telas de margem do Salão.
 */
export async function porcoesDoMes(hoje: string): Promise<Map<string, number>> {
  const vinculos = await prisma.agileProdutoPrato.findMany({ select: { productCode: true, dishId: true } });
  if (vinculos.length === 0) return new Map();
  const vendas = await prisma.agileSaleItem.groupBy({
    by: ["productCode"],
    where: {
      saleStatus: SITUACAO_RECEBIDA,
      productCode: { in: vinculos.map((v) => v.productCode) },
      movementDate: { gte: new Date(`${somaDias(hoje, -DIAS_DO_VOLUME)}T00:00:00.000Z`), lt: new Date(`${hoje}T00:00:00.000Z`) },
    },
    _sum: { quantity: true },
  });
  return porcoesPorPrato(
    vendas.flatMap((v) => (v.productCode ? [{ codigo: v.productCode, quantidade: Number(v._sum.quantity ?? 0) }] : [])),
    vinculos.map((v) => ({ codigo: v.productCode, pratoId: v.dishId })),
  );
}

/** Preço recente × preço dos 90 dias anteriores, por insumo de comida (a base do radar e dos vilões). */
export async function carregarLinhasDoRadar(hoje: string): Promise<LinhaDoRadar[]> {
  // Do primeiro dia da base, à meia-noite: com a hora de agora a base perderia as compras daquele dia.
  const desde = new Date(`${somaDias(hoje, -JANELA_BASE_DIAS)}T00:00:00Z`);
  const itens = await prisma.purchaseItem.findMany({
    where: {
      purchase: { status: "ACTIVE", purchaseDate: { gte: desde } },
      product: { category: { name: { in: [...CATEGORIAS_DE_COMIDA] } } },
    },
    select: {
      productId: true, unit: true, quantity: true, unitPrice: true,
      convertedUnit: true, convertedQuantity: true, convertedUnitPrice: true, conversionMissing: true,
      purchase: { select: { purchaseDate: true } },
      product: { select: { name: true, category: { select: { name: true } } } },
    },
  });
  const compras: CompraDeInsumo[] = itens.map((i) => {
    // Na unidade do estoque quando a compra foi convertida: o preço fica comparável entre notas em caixa e em kg.
    const convertida = !i.conversionMissing && i.convertedUnit && i.convertedQuantity != null && i.convertedUnitPrice != null;
    return {
      productId: i.productId,
      name: i.product.name,
      category: i.product.category?.name ?? null,
      date: dia(i.purchase.purchaseDate),
      unit: convertida ? i.convertedUnit : i.unit,
      quantity: Number(convertida ? i.convertedQuantity : i.quantity),
      unitPrice: Number(convertida ? i.convertedUnitPrice : i.unitPrice),
    };
  });
  return montarRadar(compras, hoje);
}
