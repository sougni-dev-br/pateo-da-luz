import { Prisma } from "@prisma/client";
import { prisma } from "../../config/database.js";
import { cmvPurchasePredicate } from "../cmv-real/cmv-purchase-base.service.js";
import { SITUACAO_RECEBIDA } from "../integrations/agile/agile-situacao.js";
import { inicioDaJanelaDePedidos, pedidoNaJanela, STATUS_PEDIDO_COMPROMETIDO, valorEmAbertoDoItem } from "./cmv-pedidos-base.js";
import {
  DIVISOES, divisaoDoCanal, divisaoDoItemDoSalao, dividirFaturamento, indexarRegras, NIVEIS_REGRA, ratearCusto, regraDoProduto,
  transferirParaDelivery, validarCotas, type Cotas, type Divisao, type FaturamentoPorDivisao, type IndiceDeRegras,
  type NivelRegra, type RegraDivisao, type ValorPorProduto,
} from "./cmv-divisoes.logic.js";

// Divisão do CMV da loja: lê compras, pedidos e faturamento que já existem; a única escrita é a tabela de regras.

const VISAO = "accounting" as const;
const num = (v: Prisma.Decimal | number | bigint | null | undefined) => (v == null ? 0 : Number(v));
const arred2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

export class RegraInvalidaError extends Error {}
/** Já existe regra para o mesmo item: trocá-la é edição, e o usuário só tem permissão de criar. */
export class SemPermissaoParaEditarRegraError extends Error {}

type LinhaRegra = Awaited<ReturnType<typeof prisma.cmvDivisaoRegra.findMany>>[number];

const paraCotas = (r: LinhaRegra): Cotas => ({
  COZINHA: num(r.cozinha), BUFFET: num(r.buffet), PIZZARIA: num(r.pizzaria), BAR: num(r.bar), DELIVERY: num(r.delivery),
});

export async function carregarIndiceDeRegras(): Promise<IndiceDeRegras> {
  const regras = await prisma.cmvDivisaoRegra.findMany();
  return indexarRegras(regras.map((r) => ({ nivel: r.nivel as NivelRegra, referenciaId: r.referenciaId, cotas: paraCotas(r) })));
}

type LinhaProduto = { productId: string; subcategoryId: string | null; categoryId: string | null; dreCategoryId: string | null; valor: Prisma.Decimal | null };
const paraValorPorProduto = (r: LinhaProduto): ValorPorProduto => ({
  productId: r.productId, subcategoryId: r.subcategoryId, categoryId: r.categoryId, dreCategoryId: r.dreCategoryId, valor: num(r.valor),
});

/** Compras de CMV (mesma base do CMV Real) somadas por produto no período. */
export async function comprasCmvPorProduto(inicio: Date, fim: Date): Promise<ValorPorProduto[]> {
  const rows = await prisma.$queryRaw<LinhaProduto[]>`
    SELECT pr."id" AS "productId", pr."subcategoryId", pr."categoryId", pr."dreCategoryId", COALESCE(SUM(pi."totalPrice"), 0) AS "valor"
    FROM "Purchase" p
    JOIN "PurchaseItem" pi ON pi."purchaseId" = p."id"
    JOIN "Product" pr ON pr."id" = pi."productId"
    JOIN "DRECategory" dc ON dc."id" = pr."dreCategoryId"
    WHERE p."status" = 'ACTIVE'
      AND ${cmvPurchasePredicate(VISAO)}
      AND p."purchaseDate" >= ${inicio}
      AND p."purchaseDate" <= ${fim}
    GROUP BY pr."id", pr."subcategoryId", pr."categoryId", pr."dreCategoryId"
  `;
  return rows.map(paraValorPorProduto);
}

/** O que falta receber de pedidos comprometidos (mesmas regras dos "pedidos em andamento"), por produto. */
export async function pedidosAbertosPorProduto(statusComprometidos: string[], naJanela: Prisma.Sql, valorEmAberto: Prisma.Sql): Promise<ValorPorProduto[]> {
  const rows = await prisma.$queryRaw<LinhaProduto[]>`
    SELECT pr."id" AS "productId", pr."subcategoryId", pr."categoryId", pr."dreCategoryId", COALESCE(SUM(${valorEmAberto}), 0) AS "valor"
    FROM "PurchaseOrder" po
    JOIN "PurchaseOrderItem" poi ON poi."purchaseOrderId" = po."id"
    JOIN "Product" pr ON pr."id" = poi."productId"
    JOIN "DRECategory" dc ON dc."id" = pr."dreCategoryId"
    WHERE po."status" IN (${Prisma.join(statusComprometidos)})
      AND ${naJanela}
      AND ${cmvPurchasePredicate(VISAO)}
    GROUP BY pr."id", pr."subcategoryId", pr."categoryId", pr."dreCategoryId"
  `;
  return rows.map(paraValorPorProduto);
}

/**
 * Faturamento líquido do período por divisão: canais do lançamento + itens vendidos no salão (PDV).
 * Os itens que dão a proporção do salão são só os de venda RECEBIDA (comanda aberta ainda pode mudar) e só
 * até o último dia que já tem o lançamento do salão: o do dia corrente chega à noite, e as comandas de hoje
 * repartiriam um valor que ainda não entrou.
 */
export async function faturamentoDasDivisoes(inicio: Date, fim: Date): Promise<FaturamentoPorDivisao> {
  const canais = await prisma.$queryRaw<Array<{ canal: string; total: Prisma.Decimal | null; ultimoDia: Date | null }>>`
    SELECT "channel" AS "canal", COALESCE(SUM("netAmount"), 0) AS "total", MAX("date") AS "ultimoDia"
    FROM "RevenueEntry"
    WHERE "status" <> 'CANCELLED'
      AND "date" >= CAST(${inicio} AS timestamp)
      AND "date" <= CAST(${fim} AS timestamp)
    GROUP BY "channel"
  `;
  const diasDoSalao = canais.filter((c) => divisaoDoCanal(c.canal) === "SALAO" && c.ultimoDia).map((c) => new Date(c.ultimoDia!).getTime());
  const itens = diasDoSalao.length === 0 ? [] : await prisma.$queryRaw<Array<{ grupo: string | null; categoria: string | null; total: Prisma.Decimal | null }>>`
    SELECT "productGroup" AS "grupo", "productCategory" AS "categoria", COALESCE(SUM("totalAmount"), 0) AS "total"
    FROM "AgileSaleItem"
    WHERE "saleStatus" = ${SITUACAO_RECEBIDA}
      AND "movementDate" >= CAST(${inicio} AS timestamp)
      AND "movementDate" < CAST(${fimDoDia(new Date(Math.max(...diasDoSalao)))} AS timestamp)
      AND "movementDate" <= CAST(${fim} AS timestamp)
    GROUP BY "productGroup", "productCategory"
  `;
  return dividirFaturamento(
    canais.map((c) => ({ canal: c.canal, total: num(c.total) })),
    itens.map((i) => ({ divisao: divisaoDoItemDoSalao(i.grupo, i.categoria), total: num(i.total) })),
  );
}

/** Meia-noite do dia seguinte ao do lançamento (o lançamento do salão é por dia). */
const fimDoDia = (dia: Date) => new Date(Date.UTC(dia.getUTCFullYear(), dia.getUTCMonth(), dia.getUTCDate() + 1));

export type NumerosDasDivisoes = {
  faturamento: FaturamentoPorDivisao;
  /** Custo já com a parte do delivery transferida da cozinha e da pizzaria. */
  compras: Record<Divisao, number>;
  pedidosAbertos: Record<Divisao, number>;
  comprasSemDivisao: number;
  pedidosSemDivisao: number;
  produtosSemDivisao: number;
  /** Fatia do delivery no faturamento de comida (0–1); null sem faturamento de comida. */
  fatiaDelivery: number | null;
};

/** Custo, pedidos e faturamento do período por divisão, com a transferência do delivery aplicada nos dois custos. */
export function montarNumerosDasDivisoes(
  indice: IndiceDeRegras, faturamento: FaturamentoPorDivisao, compras: ValorPorProduto[], pedidos: ValorPorProduto[],
): NumerosDasDivisoes {
  const custo = ratearCusto(compras, indice);
  const abertos = ratearCusto(pedidos, indice);
  const comprasT = transferirParaDelivery(custo.porDivisao, faturamento.porDivisao);
  const pedidosT = transferirParaDelivery(abertos.porDivisao, faturamento.porDivisao);
  return {
    faturamento,
    compras: comprasT.custo,
    pedidosAbertos: pedidosT.custo,
    comprasSemDivisao: custo.semDivisao,
    pedidosSemDivisao: abertos.semDivisao,
    produtosSemDivisao: new Set([...custo.produtosSemDivisao, ...abertos.produtosSemDivisao]).size,
    fatiaDelivery: comprasT.fatiaDelivery,
  };
}

// ─── Cadastro das regras ───────────────────────────────────────────────────────

const DIAS_DO_CADASTRO = 90;

export type ProdutoDoCadastro = {
  productId: string;
  nome: string;
  categoriaDre: { id: string; nome: string } | null;
  categoria: { id: string; nome: string } | null;
  subcategoria: { id: string; nome: string } | null;
  compras: number;
  /** O que falta receber de pedidos em andamento (mesma regra dos "pedidos em andamento" do painel). */
  emPedido: number;
  regra: { nivel: NivelRegra; cotas: Cotas } | null;
};

export type RegraDoCadastro = { id: string; nivel: NivelRegra; referenciaId: string; nome: string; cotas: Cotas };

/**
 * Para a tela das regras: os produtos de CMV comprados desde o início do mês consultado ou dos últimos 90 dias
 * (o que vier antes), com a regra que vale para cada um (ou nenhuma), e as regras cadastradas com o nome do que
 * cada uma cobre. Entram também os produtos que só estão em pedido em andamento: assim a lista cobre os produtos
 * que o painel do mês aponta como "sem divisão".
 */
export async function cadastroDasDivisoes(hoje: string, mes?: string) {
  const noventaDias = new Date(new Date(`${hoje}T00:00:00.000Z`).getTime() - DIAS_DO_CADASTRO * 86_400_000);
  const inicioDoMes = mes ? new Date(`${mes}-01T00:00:00.000Z`) : null;
  const desde = inicioDoMes && inicioDoMes < noventaDias ? inicioDoMes : noventaDias;
  const [linhas, regras] = await Promise.all([
    prisma.$queryRaw<Array<{
      productId: string; nome: string; subcategoryId: string | null; subcategoria: string | null; categoryId: string | null; categoria: string | null;
      dreCategoryId: string | null; categoriaDre: string | null; valor: Prisma.Decimal | null; emPedido: Prisma.Decimal | null;
    }>>`
      WITH base AS (
        SELECT pi."productId" AS "pid", pi."totalPrice" AS "compra", 0::numeric AS "pedido"
        FROM "Purchase" p
        JOIN "PurchaseItem" pi ON pi."purchaseId" = p."id"
        JOIN "Product" pr ON pr."id" = pi."productId"
        JOIN "DRECategory" dc ON dc."id" = pr."dreCategoryId"
        WHERE p."status" = 'ACTIVE'
          AND ${cmvPurchasePredicate(VISAO)}
          AND p."purchaseDate" >= ${desde}
        UNION ALL
        -- Produto que só está em pedido em andamento também entra: o painel o conta na divisão (ou no "sem divisão").
        SELECT poi."productId", 0::numeric, ${valorEmAbertoDoItem}
        FROM "PurchaseOrder" po
        JOIN "PurchaseOrderItem" poi ON poi."purchaseOrderId" = po."id"
        JOIN "Product" pr ON pr."id" = poi."productId"
        JOIN "DRECategory" dc ON dc."id" = pr."dreCategoryId"
        WHERE po."status" IN (${Prisma.join(STATUS_PEDIDO_COMPROMETIDO)})
          AND ${pedidoNaJanela(inicioDaJanelaDePedidos(hoje))}
          AND ${cmvPurchasePredicate(VISAO)}
      )
      SELECT pr."id" AS "productId", pr."name" AS "nome",
        pr."subcategoryId", sc."name" AS "subcategoria", pr."categoryId", c."name" AS "categoria",
        pr."dreCategoryId", dc."name" AS "categoriaDre",
        COALESCE(SUM(b."compra"), 0) AS "valor", COALESCE(SUM(b."pedido"), 0) AS "emPedido"
      FROM base b
      JOIN "Product" pr ON pr."id" = b."pid"
      LEFT JOIN "DRECategory" dc ON dc."id" = pr."dreCategoryId"
      LEFT JOIN "Category" c ON c."id" = pr."categoryId"
      LEFT JOIN "Subcategory" sc ON sc."id" = pr."subcategoryId"
      GROUP BY pr."id", pr."name", pr."subcategoryId", sc."name", pr."categoryId", c."name", pr."dreCategoryId", dc."name"
      HAVING SUM(b."compra") <> 0 OR SUM(b."pedido") <> 0
      ORDER BY SUM(b."compra") + SUM(b."pedido") DESC
    `,
    prisma.cmvDivisaoRegra.findMany({ orderBy: [{ nivel: "asc" }, { updatedAt: "desc" }] }),
  ]);
  const indice = indexarRegras(regras.map((r) => ({ nivel: r.nivel as NivelRegra, referenciaId: r.referenciaId, cotas: paraCotas(r) })));
  const produtos: ProdutoDoCadastro[] = linhas.map((l) => ({
    productId: l.productId,
    nome: l.nome,
    categoriaDre: l.dreCategoryId ? { id: l.dreCategoryId, nome: l.categoriaDre ?? "" } : null,
    categoria: l.categoryId ? { id: l.categoryId, nome: l.categoria ?? "" } : null,
    subcategoria: l.subcategoryId ? { id: l.subcategoryId, nome: l.subcategoria ?? "" } : null,
    compras: arred2(num(l.valor)),
    emPedido: arred2(num(l.emPedido)),
    regra: regraDoProduto({ productId: l.productId, subcategoryId: l.subcategoryId, categoryId: l.categoryId, dreCategoryId: l.dreCategoryId }, indice),
  }));
  return { desde: desde.toISOString().slice(0, 10), produtos, regras: await nomearRegras(regras) };
}

async function nomearRegras(regras: LinhaRegra[]): Promise<RegraDoCadastro[]> {
  const ids = (nivel: NivelRegra) => regras.filter((r) => r.nivel === nivel).map((r) => r.referenciaId);
  const [produtos, subcategorias, categorias, dre] = await Promise.all([
    prisma.product.findMany({ where: { id: { in: ids("PRODUTO") } }, select: { id: true, name: true } }),
    prisma.subcategory.findMany({ where: { id: { in: ids("SUBCATEGORIA") } }, select: { id: true, name: true } }),
    prisma.category.findMany({ where: { id: { in: ids("CATEGORIA") } }, select: { id: true, name: true } }),
    prisma.dRECategory.findMany({ where: { id: { in: ids("CATEGORIA_DRE") } }, select: { id: true, name: true } }),
  ]);
  const nomes = new Map<string, string>();
  for (const [nivel, lista] of [["PRODUTO", produtos], ["SUBCATEGORIA", subcategorias], ["CATEGORIA", categorias], ["CATEGORIA_DRE", dre]] as const) {
    for (const item of lista) nomes.set(`${nivel}:${item.id}`, item.name);
  }
  return regras.map((r) => ({
    id: r.id, nivel: r.nivel as NivelRegra, referenciaId: r.referenciaId,
    nome: nomes.get(`${r.nivel}:${r.referenciaId}`) ?? "(removido do cadastro)", cotas: paraCotas(r),
  }));
}

async function referenciaExiste(nivel: NivelRegra, id: string): Promise<boolean> {
  const onde = { where: { id }, select: { id: true } } as const;
  switch (nivel) {
    case "PRODUTO": return Boolean(await prisma.product.findUnique(onde));
    case "SUBCATEGORIA": return Boolean(await prisma.subcategory.findUnique(onde));
    case "CATEGORIA": return Boolean(await prisma.category.findUnique(onde));
    case "CATEGORIA_DRE": return Boolean(await prisma.dRECategory.findUnique(onde));
  }
}

export type EntradaRegra = {
  nivel: string; referenciaId: string; cotas: Partial<Record<string, unknown>>; userId: string;
  /** Pode trocar uma regra que já existe (permissão "editar" do CMV Real); criar já foi checado pela rota. */
  podeEditar: boolean;
};

/** Cria ou troca a regra de um produto/subcategoria/categoria/categoria do DRE. Devolve a regra e como estava antes. */
export async function salvarRegra(entrada: EntradaRegra) {
  if (!(NIVEIS_REGRA as readonly string[]).includes(entrada.nivel)) throw new RegraInvalidaError("Nível da regra inválido.");
  const nivel = entrada.nivel as NivelRegra;
  const erro = validarCotas(entrada.cotas);
  if (erro) throw new RegraInvalidaError(erro);
  if (!(await referenciaExiste(nivel, entrada.referenciaId))) throw new RegraInvalidaError("O item da regra não foi encontrado no cadastro.");
  const cotas = Object.fromEntries(DIVISOES.map((d) => [d, arred2(Number(entrada.cotas[d] ?? 0))])) as Cotas;
  const dados = { cozinha: cotas.COZINHA, buffet: cotas.BUFFET, pizzaria: cotas.PIZZARIA, bar: cotas.BAR, delivery: cotas.DELIVERY, updatedById: entrada.userId };
  const chave = { nivel_referenciaId: { nivel, referenciaId: entrada.referenciaId } };
  return prisma.$transaction(async (tx) => {
    const anterior = await tx.cmvDivisaoRegra.findUnique({ where: chave });
    if (anterior && !entrada.podeEditar) throw new SemPermissaoParaEditarRegraError("Este item já tem regra de rateio. Trocá-la exige a permissão de editar o CMV Real.");
    const regra = await tx.cmvDivisaoRegra.upsert({ where: chave, create: { nivel, referenciaId: entrada.referenciaId, ...dados }, update: dados });
    return { regra, anterior: anterior ? { nivel, referenciaId: anterior.referenciaId, cotas: paraCotas(anterior) } : null };
  });
}

export async function removerRegra(id: string) {
  const existente = await prisma.cmvDivisaoRegra.findUnique({ where: { id } });
  if (!existente) return null;
  await prisma.cmvDivisaoRegra.delete({ where: { id } });
  return { id: existente.id, nivel: existente.nivel, referenciaId: existente.referenciaId, cotas: paraCotas(existente) };
}

export type { RegraDivisao };
