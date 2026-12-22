import { calculateDishCost } from "./dish-cost.js";
import { toCostItem, type ClienteDoBanco } from "./dish-detail.js";
import { abrirSubficha, anexarFichas } from "./dish-fichas-de-producao.js";

/** O cardápio do salão é o "CARDAPIO" das fichas: o delivery tem quantidades e custo próprios. */
export const MENU_DO_SALAO = "CARDAPIO";
export const MENU_DO_DELIVERY = "DELIVERY";
export const UNIDADES_DE_PORCAO = new Set(["UN", "UND", "POR", "PORCAO", "PORÇÃO"]);

export type PratoDoSalaoComCusto = {
  id: string;
  nome: string;
  precoFicha: number | null;
  /** Custo de UMA porção pelos itens do cardápio do salão; null se a ficha do salão não tem itens. */
  custoPorcao: number | null;
  itensNaFicha: number;
  /** false = há ingrediente sem custo médio ou sem conversão de unidade: o custo está subestimado. */
  custoCompleto: boolean;
  /**
   * Insumos da ficha com o custo de uma porção cada. Ficha de produção usada como ingrediente entra aberta nos insumos
   * dela; só fica como um bloco (productId null) quando não dá para abrir ou calcular.
   */
  itens: Array<{ productId: string | null; nome: string; custoPorPorcao: number | null }>;
};

/**
 * Pratos vendidos no salão (principal ou também) com o custo da porção calculado só pelos itens do
 * cardápio do salão. Uma leitura só para todos os pratos: serve ao relatório de margem sem uma
 * consulta por prato.
 */
export function carregarPratosDoSalaoComCusto(client: ClienteDoBanco, referencia?: boolean): Promise<PratoDoSalaoComCusto[]> {
  return carregarPratosComCusto(client, MENU_DO_SALAO, referencia);
}

/** A mesma leitura para qualquer cardápio: cada um tem os seus pratos e as suas quantidades. */
export async function carregarPratosComCusto(client: ClienteDoBanco, menu: string, referencia?: boolean): Promise<PratoDoSalaoComCusto[]> {
  const pratos = await client.dish.findMany({
    where: { isActive: true, fichaDeProducao: false, OR: [{ menu }, { alsoMenu: menu }] },
    select: {
      id: true,
      name: true,
      salePriceDefault: true,
      yieldQty: true,
      yieldUnit: true,
      items: {
        where: { menu },
        select: {
          id: true,
          quantity: true,
          unit: true,
          wasteFactor: true,
          componentDishId: true,
          product: {
            select: {
              id: true,
              name: true,
              unit: true,
              stockUnit: true,
              inventoryStock: { select: { averageCost: true } },
              conversions: { where: { isActive: true }, select: { fromUnit: true, toUnit: true, factor: true } }
            }
          }
        }
      }
    },
    orderBy: { name: "asc" }
  });

  // Ingrediente pode ser outra ficha (de produção): uma leitura só resolve as de todos os pratos.
  const comProduto = new Map((await anexarFichas(client, pratos.flatMap((prato) => prato.items), referencia)).map((item) => [item.id, item]));

  return pratos.map((prato) => {
    const precoFicha = prato.salePriceDefault ? Number(prato.salePriceDefault) : null;
    if (prato.items.length === 0) {
      return { id: prato.id, nome: prato.name, precoFicha, custoPorcao: null, itensNaFicha: 0, custoCompleto: false, itens: [] };
    }
    const custo = calculateDishCost({ yieldQty: Number(prato.yieldQty), salePrice: precoFicha, items: prato.items.map((i) => toCostItem(comProduto.get(i.id)!)) });
    // O relatorio trata cada unidade vendida como UMA porcao: ficha com rendimento em KG ou L daria custo por quilo.
    const rendimentoEmPorcao = UNIDADES_DE_PORCAO.has(String(prato.yieldUnit ?? "").trim().toUpperCase());
    const rendimento = Number(prato.yieldQty) > 0 ? Number(prato.yieldQty) : 1;
    return {
      id: prato.id,
      nome: prato.name,
      precoFicha,
      custoPorcao: custo.costPerServing,
      itensNaFicha: prato.items.length,
      custoCompleto: !(custo.hasMissingCost || custo.hasUnresolvedUnit) && rendimentoEmPorcao,
      itens: prato.items.flatMap((item, i) => {
        const comFicha = comProduto.get(item.id)!;
        const custoDoItem = custo.items[i]?.itemCost;
        const abertos = item.componentDishId && custoDoItem != null ? abrirSubficha(comFicha) : null;
        if (!abertos) {
          return [{
            productId: item.componentDishId ? null : (comFicha.product.id ?? null),
            nome: comFicha.product.name,
            custoPorPorcao: custoDoItem == null ? null : custoDoItem / rendimento
          }];
        }
        const custos = calculateDishCost({ yieldQty: rendimento, salePrice: null, items: abertos.map(toCostItem) }).items;
        return abertos.map((folha, k) => ({
          productId: folha.product.id ?? null,
          nome: folha.product.name,
          custoPorPorcao: custos[k]!.itemCost == null ? null : custos[k]!.itemCost! / rendimento
        }));
      })
    };
  });
}
