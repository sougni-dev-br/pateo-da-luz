import type { Request, Response, Router } from "express";
import { z } from "zod";
import { prisma } from "../../config/database.js";
import { normalizeText } from "../../shared/utils/normalize-text.js";
import { requireMenuPermission } from "../security/security-utils.js";
import { userHasPermission } from "../security/menu-permissions.js";
import { carregarReferenciaDosItens } from "./dish-custo-referencia.js";
import { conversoesDaFicha, separarItensPorCardapio, type ProdutoDoItem } from "./dish-itens.js";
import { SITUACAO_RECEBIDA } from "../integrations/agile/agile-situacao.js";
import { custoDaFichaPelaReferencia } from "../inventory/custo-de-referencia.js";
import {
  CATEGORIAS_DE_COMIDA, JANELA_BASE_DIAS, JANELA_RECENTE_DIAS, aplicarVolume, hojeEmSaoPaulo, montarRadar, porcoesPorPrato,
  resumoDoVolume, simularTroca, somaDias, termosDeTroca,
  type CompraDeInsumo, type FichaParaTroca, type ProdutoDaTroca,
} from "./insumos-radar.js";

// Radar de insumos e simulador de troca (Fichas Técnicas → Radar de insumos). Tudo aqui é preço de compra:
// só vê quem tem a permissão de custos do estoque, a mesma que protege o custo nas outras telas.
const SUGESTOES_POR_TERMO = 2;
const FATOR_MIN = 0.2;
const FATOR_MAX = 5;
const DIAS_DO_VOLUME = 30;

async function exigirCustos(request: Request, response: Response) {
  const user = await requireMenuPermission(request, response);
  if (!user) return null;
  if (!(await userHasPermission(user, "inventory-costs", "view"))) {
    response.status(403).json({ message: "Usuário sem permissão para ver custos do estoque." });
    return null;
  }
  return user;
}

/**
 * Porções vendidas por prato nos últimos 30 dias fechados (até ontem: o dia de hoje ainda está incompleto), pelo vínculo
 * produto do PDV ↔ prato do salão. Só venda RECEBIDA conta, como nas telas de margem do Salão.
 */
async function porcoesDoMes(hoje: string): Promise<Map<string, number>> {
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

type Referencias = ReadonlyMap<string, { valor: number }>;

/**
 * O custo de cada produto como a tela de Fichas o usa: o médio do estoque, ou o de referência quando a chave
 * CUSTO_FICHA_FONTE=referencia está ligada. Sem isso o simulador mostraria "custo hoje" diferente do da ficha.
 */
async function referenciasDe(produtos: ProdutoDoBanco[]): Promise<Referencias> {
  return carregarReferenciaDosItens(produtos.map((p) => ({ product: p as unknown as ProdutoDoItem })));
}

const fonteDoCusto = () => (custoDaFichaPelaReferencia() ? "REFERENCIA" : "ESTOQUE");

function produtoDaTroca(p: ProdutoDoBanco, referencias: Referencias = new Map()): ProdutoDaTroca {
  const referencia = referencias.get(p.id)?.valor;
  const custo = referencia ?? (p.inventoryStock?.averageCost == null ? null : Number(p.inventoryStock.averageCost));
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
}).refine((v) => v.de !== v.para, { message: "Escolha um substituto diferente do insumo que sai." });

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
    // Os dois períodos vão junto para a tela dizer exatamente o que está sendo comparado.
    response.json({
      hoje,
      periodo: {
        recente: { de: somaDias(hoje, -JANELA_RECENTE_DIAS + 1), ate: hoje },
        base: { de: somaDias(hoje, -JANELA_BASE_DIAS), ate: somaDias(hoje, -JANELA_RECENTE_DIAS) },
      },
      linhas: montarRadar(compras, hoje),
    });
  });

  // Alternativas mais baratas já cadastradas, para o insumo escolhido (a cozinha decide e testa).
  router.get("/insumos/:productId/sugestoes", async (request, response) => {
    if (!(await exigirCustos(request, response))) return;
    const original = await prisma.product.findUnique({ where: { id: request.params.productId }, select: produtoSelect });
    if (!original) { response.status(404).json({ message: "Produto não encontrado." }); return; }
    const sugestoes = [];
    const candidatos: Array<{ produto: ProdutoDoBanco; nota: string }> = [];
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
      for (const produto of achados) candidatos.push({ produto, nota: troca.nota });
    }
    const referencias = await referenciasDe([original, ...candidatos.map((c) => c.produto)]);
    const base = produtoDaTroca(original, referencias);
    for (const troca of termosDeTroca(normalizeText(original.name))) {
      const comCusto = candidatos.filter((c) => c.nota === troca.nota).map((c) => produtoDaTroca(c.produto, referencias))
        .filter((p) => p.averageCost != null && p.averageCost > 0);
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
      fonteDoCusto: fonteDoCusto(),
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
      prisma.product.findUnique({ where: { id: de }, select: produtoSelect }),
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
    const referencias = await referenciasDe([
      produtoPara, produtoDe, ...pratos.flatMap((p) => p.items.flatMap((i) => (i.product ? [i.product] : []))),
    ]);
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
            product: produtoDaTroca(i.product!, referencias),
          })),
        });
      }
    }

    const substituto = produtoDaTroca(produtoPara, referencias);
    const saindo = produtoDaTroca(produtoDe, referencias);
    const resultado = simularTroca(fichas, de, substituto, fator);
    const hoje = hojeEmSaoPaulo();
    // Sem ficha do salão não há venda a buscar: poupa as duas consultas.
    const temSalao = resultado.fichas.some((f) => f.menu === "CARDAPIO");
    const fichasComVolume = aplicarVolume(resultado.fichas, temSalao ? await porcoesDoMes(hoje) : new Map());
    // O custo de cada lado vai junto: a tela mostra de onde vem o número (o radar usa o preço pago, a ficha o custo).
    response.json({
      de: { id: saindo.id, name: saindo.name, unit: saindo.unit, custo: saindo.averageCost },
      para: { id: substituto.id, name: substituto.name, unit: substituto.unit, custo: substituto.averageCost },
      fator,
      fonteDoCusto: fonteDoCusto(),
      fichasQueUsam: pratos.length,
      fichas: fichasComVolume,
      // A conta do mês: 30 dias fechados de venda do salão. Sem venda ligada à ficha, o efeito dela fica de fora.
      volume: { hoje, de: somaDias(hoje, -DIAS_DO_VOLUME), ate: somaDias(hoje, -1), dias: DIAS_DO_VOLUME, ...resumoDoVolume(fichasComVolume) },
      ignoradas: [...resultado.ignoradas, ...semProduto],
    });
  });
}
