import type { Request, Response, Router } from "express";
import { z } from "zod";
import { prisma } from "../../config/database.js";
import { normalizeText } from "../../shared/utils/normalize-text.js";
import { requireMenuPermission } from "../security/security-utils.js";
import { userHasPermission } from "../security/menu-permissions.js";
import { conversoesDaFicha, separarItensPorCardapio } from "./dish-itens.js";
import {
  CATEGORIAS_DE_COMIDA, JANELA_BASE_DIAS, hojeEmSaoPaulo, montarRadar, simularTroca, somaDias, termosDeTroca,
  type CompraDeInsumo, type FichaParaTroca, type ProdutoDaTroca,
} from "./insumos-radar.js";

// Radar de insumos e simulador de troca (Fichas Técnicas → Radar de insumos). Tudo aqui é preço de compra:
// só vê quem tem a permissão de custos do estoque, a mesma que protege o custo nas outras telas.
const SUGESTOES_POR_TERMO = 2;
const FATOR_MIN = 0.2;
const FATOR_MAX = 5;

async function exigirCustos(request: Request, response: Response) {
  const user = await requireMenuPermission(request, response);
  if (!user) return null;
  if (!(await userHasPermission(user, "inventory-costs", "view"))) {
    response.status(403).json({ message: "Usuário sem permissão para ver custos do estoque." });
    return null;
  }
  return user;
}

const dia = (data: Date) => data.toISOString().slice(0, 10);

const produtoSelect = {
  id: true, name: true, unit: true, stockUnit: true,
  inventoryStock: { select: { averageCost: true } },
  conversions: { where: { isActive: true }, select: { fromUnit: true, toUnit: true, factor: true } },
} as const;

type ProdutoDoBanco = {
  id: string; name: string; unit: string | null; stockUnit: string | null;
  inventoryStock: { averageCost: unknown } | null;
  conversions: Array<{ fromUnit: string; toUnit: string; factor: unknown }>;
};

function produtoDaTroca(p: ProdutoDoBanco): ProdutoDaTroca {
  const custo = p.inventoryStock?.averageCost == null ? null : Number(p.inventoryStock.averageCost);
  return {
    id: p.id,
    name: p.name,
    unit: p.stockUnit || p.unit,
    averageCost: custo,
    conversions: conversoesDaFicha({
      name: p.name, unit: p.unit, stockUnit: p.stockUnit,
      conversions: p.conversions as never,
    }),
  };
}

const simulacaoSchema = z.object({
  de: z.string().trim().min(1, "informe o insumo atual"),
  para: z.string().trim().min(1, "informe o substituto"),
  fator: z.coerce.number().min(FATOR_MIN, "fator baixo demais").max(FATOR_MAX, "fator alto demais").default(1),
});

export function registrarRotasDeInsumos(router: Router) {
  // Preço recente × preço dos 90 dias anteriores, por insumo de comida.
  router.get("/insumos/radar", async (request, response) => {
    if (!(await exigirCustos(request, response))) return;
    const hoje = hojeEmSaoPaulo();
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
    response.json({ hoje, linhas: montarRadar(compras, hoje) });
  });

  // Alternativas mais baratas já cadastradas, para o insumo escolhido (a cozinha decide e testa).
  router.get("/insumos/:productId/sugestoes", async (request, response) => {
    if (!(await exigirCustos(request, response))) return;
    const original = await prisma.product.findUnique({ where: { id: request.params.productId }, select: produtoSelect });
    if (!original) { response.status(404).json({ message: "Produto não encontrado." }); return; }
    const base = produtoDaTroca(original);
    const sugestoes = [];
    for (const troca of termosDeTroca(normalizeText(original.name))) {
      const achados = await prisma.product.findMany({
        where: {
          isActive: true,
          id: { not: original.id },
          normalizedName: { contains: normalizeText(troca.termo) },
          inventoryStock: { is: { averageCost: { gt: 0 } } },
        },
        select: produtoSelect,
        take: 25,
      });
      const comCusto = achados.map(produtoDaTroca).filter((p) => p.averageCost != null && p.averageCost > 0);
      // Só se compara preço na mesma unidade: estes vêm primeiro; em unidade diferente mostra o preço sem a economia.
      const mesmaUnidadeDoOriginal = (p: ProdutoDaTroca) => base.unit != null && p.unit != null && base.unit.toUpperCase() === p.unit.toUpperCase();
      const ordenados = comCusto
        .sort((a, b) => Number(mesmaUnidadeDoOriginal(b)) - Number(mesmaUnidadeDoOriginal(a)) || (a.averageCost ?? 0) - (b.averageCost ?? 0))
        .slice(0, SUGESTOES_POR_TERMO);
      for (const p of ordenados) {
        const mesmaUnidade = mesmaUnidadeDoOriginal(p);
        const economia = mesmaUnidade && base.averageCost ? 1 - (p.averageCost ?? 0) / base.averageCost : null;
        sugestoes.push({ produto: { id: p.id, name: p.name, unit: p.unit, averageCost: p.averageCost }, nota: troca.nota, economia });
      }
    }
    response.json({
      original: { id: base.id, name: base.name, unit: base.unit, averageCost: base.averageCost },
      sugestoes,
    });
  });

  // "E se eu trocar X por Y?": custo por porção de cada ficha que usa X, antes e depois.
  router.get("/insumos/simulacao", async (request, response) => {
    if (!(await exigirCustos(request, response))) return;
    const parsed = simulacaoSchema.safeParse(request.query);
    if (!parsed.success) { response.status(400).json({ message: parsed.error.issues[0]?.message ?? "Parâmetros inválidos." }); return; }
    const { de, para, fator } = parsed.data;
    const [produtoPara, produtoDe] = await Promise.all([
      prisma.product.findUnique({ where: { id: para }, select: produtoSelect }),
      prisma.product.findUnique({ where: { id: de }, select: { id: true, name: true } }),
    ]);
    if (!produtoPara || !produtoDe) { response.status(404).json({ message: "Produto não encontrado." }); return; }

    const pratos = await prisma.dish.findMany({
      where: { isActive: true, items: { some: { productId: de } } },
      select: {
        id: true, name: true, yieldQty: true, menu: true, alsoMenu: true,
        items: { select: { productId: true, quantity: true, unit: true, wasteFactor: true, menu: true, product: { select: produtoSelect } } },
      },
    });

    // Prato vendido nos dois cardápios tem uma lista de itens para cada um: cada lista é uma ficha. Item de cardápio
    // que o prato já não usa fica de fora, como na tela de Fichas.
    const fichas: FichaParaTroca[] = [];
    const semProduto: Array<{ dishId: string; name: string; motivo: string }> = [];
    const rotuloDoCardapio = (menu: string) => (menu === "DELIVERY" ? "delivery" : "salão");
    for (const prato of pratos) {
      const { principais, doOutro } = separarItensPorCardapio(prato);
      const listas = [{ menu: prato.menu, itens: principais }, ...(doOutro.length > 0 ? [{ menu: prato.alsoMenu!, itens: doOutro }] : [])];
      for (const { menu, itens } of listas) {
        if (!itens.some((i) => i.productId === de)) continue;
        const nome = listas.length > 1 ? `${prato.name} (${rotuloDoCardapio(menu)})` : prato.name;
        if (itens.some((i) => !i.product)) {
          semProduto.push({ dishId: prato.id, name: nome, motivo: "Usa ficha de produção como ingrediente; confira à mão." });
          continue;
        }
        fichas.push({
          id: prato.id, name: nome, menu, yieldQty: Number(prato.yieldQty),
          items: itens.map((i) => ({
            productId: i.productId!, quantity: Number(i.quantity), unit: i.unit, wasteFactor: Number(i.wasteFactor),
            product: produtoDaTroca(i.product!),
          })),
        });
      }
    }

    const resultado = simularTroca(fichas, de, produtoDaTroca(produtoPara), fator);
    response.json({
      de: produtoDe, para: { id: produtoPara.id, name: produtoPara.name }, fator,
      fichas: resultado.fichas,
      ignoradas: [...resultado.ignoradas, ...semProduto],
    });
  });
}
