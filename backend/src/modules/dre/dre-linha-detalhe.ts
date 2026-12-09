// Detalhamento das linhas do DRE que não são categoria de despesa: receita por canal, taxa de serviço,
// comissão das plataformas, compras do CMV e estoques. Cada consulta usa o MESMO filtro do calcDRE, então a
// soma das linhas devolvidas é o valor que a linha mostra no DRE.

import { Prisma } from "@prisma/client";
import { prisma } from "../../config/database.js";
import { cmvPurchasePredicate } from "../cmv-real/cmv-purchase-base.service.js";

export type LinhaDre = "receita-canal" | "servico" | "comissao" | "cmv-compras" | "estoque-inicial" | "estoque-final";

export const LINHAS_DRE: LinhaDre[] = ["receita-canal", "servico", "comissao", "cmv-compras", "estoque-inicial", "estoque-final"];

export type ItemDetalheLinha = {
  id: string;
  titulo: string;
  subtitulo: string | null;
  data: Date | null;
  valor: number;
};

type Periodo = { from: Date; to: Date; competencia: { year: number; month: number } | null };

const arredonda2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => (v == null ? 0 : Number(v));

async function receitaPorDia(p: Periodo, canal: string): Promise<ItemDetalheLinha[]> {
  const rows = await prisma.$queryRaw<Array<{ dia: Date; bruto: string; tickets: number }>>`
    SELECT date AS dia, SUM("grossAmount")::text AS bruto, SUM(tickets)::int AS tickets
    FROM "RevenueEntry"
    WHERE status <> 'CANCELLED' AND channel = ${canal} AND date >= ${p.from} AND date <= ${p.to}
    GROUP BY date ORDER BY date`;
  return rows.map((r) => ({
    id: `${canal}-${r.dia.toISOString()}`, titulo: "Faturamento do dia", subtitulo: r.tickets ? `${r.tickets} comandas` : null,
    data: r.dia, valor: arredonda2(num(r.bruto)),
  }));
}

// Taxa de serviço e comissão: uma linha por canal, com a mesma conta do calcDRE (bruto − serviço − líquido).
async function porCanal(p: Periodo, tipo: "servico" | "comissao"): Promise<ItemDetalheLinha[]> {
  const rows = await prisma.$queryRaw<Array<{ canal: string; bruto: string; servico: string; liquido: string }>>`
    SELECT channel AS canal, SUM("grossAmount")::text AS bruto, SUM("serviceAmount")::text AS servico, SUM("netAmount")::text AS liquido
    FROM "RevenueEntry"
    WHERE status <> 'CANCELLED' AND date >= ${p.from} AND date <= ${p.to}
    GROUP BY channel ORDER BY channel`;
  return rows.map((r) => ({
    id: `${tipo}-${r.canal}`, titulo: r.canal, subtitulo: null, data: null,
    valor: arredonda2(tipo === "servico" ? num(r.servico) : num(r.bruto) - num(r.servico) - num(r.liquido)),
  }));
}

// Uma linha por nota de compra com item de CMV (mesma regra de competência/data do calcDRE).
async function comprasDoCmv(p: Periodo): Promise<ItemDetalheLinha[]> {
  const periodo = p.competencia
    ? Prisma.sql`p."competenceYear" = ${p.competencia.year} AND p."competenceMonth" = ${p.competencia.month} AND p."status" <> 'CANCELLED'`
    : Prisma.sql`p."status" = 'ACTIVE' AND p."purchaseDate" >= ${p.from} AND p."purchaseDate" <= ${p.to}`;
  const rows = await prisma.$queryRaw<Array<{ id: string; fornecedor: string; nota: string | null; dia: Date; valor: string; itens: number }>>`
    SELECT p.id, s.name AS fornecedor, p."invoiceNumber" AS nota, p."purchaseDate" AS dia,
           SUM(pi."totalPrice")::text AS valor, COUNT(*)::int AS itens
    FROM "Purchase" p
    JOIN "PurchaseItem" pi ON pi."purchaseId" = p.id
    JOIN "Product" pr ON pr.id = pi."productId"
    JOIN "DRECategory" dc ON dc.id = pr."dreCategoryId"
    JOIN "Supplier" s ON s.id = p."supplierId"
    WHERE ${periodo} AND ${cmvPurchasePredicate("accounting")}
    GROUP BY p.id, s.name, p."invoiceNumber", p."purchaseDate"
    ORDER BY p."purchaseDate", s.name`;
  return rows.map((r) => ({
    id: r.id, titulo: r.fornecedor, subtitulo: `${r.nota ? `NF ${r.nota} · ` : ""}${r.itens} item(ns) de CMV`, data: r.dia, valor: arredonda2(num(r.valor)),
  }));
}

// Contagem usada pelo DRE: a mais recente antes do período (inicial) ou até o fim dele (final).
async function estoque(p: Periodo, quando: "inicial" | "final"): Promise<ItemDetalheLinha[]> {
  const corte = quando === "inicial" ? Prisma.sql`"countDate" < ${p.from}` : Prisma.sql`"countDate" <= ${p.to}`;
  const rows = await prisma.$queryRaw<Array<{ id: string; nome: string; unidade: string | null; qtd: string; custo: string | null; contagem: Date }>>`
    SELECT si.id, si."productName" AS nome, si.unit AS unidade, si.quantity::text AS qtd, si."totalCost"::text AS custo, s."countDate" AS contagem
    FROM "InventorySnapshotItem" si
    JOIN "InventorySnapshot" s ON s.id = si."snapshotId"
    WHERE s.id = (
      SELECT id FROM "InventorySnapshot"
      WHERE status = 'ACTIVE' AND ${corte} AND type IN ('INVENTARIO_INICIAL', 'INVENTARIO_FINAL', 'CONTAGEM_PARCIAL')
      ORDER BY "countDate" DESC LIMIT 1
    ) AND si."totalCost" IS NOT NULL
    ORDER BY si."totalCost" DESC`;
  return rows.map((r) => ({
    id: r.id, titulo: r.nome, subtitulo: `${num(r.qtd)} ${r.unidade ?? ""}`.trim(), data: r.contagem, valor: arredonda2(num(r.custo)),
  }));
}

export async function detalharLinhaDre(linha: LinhaDre, periodo: Periodo, canal: string | null) {
  let itens: ItemDetalheLinha[];
  switch (linha) {
    case "receita-canal": itens = canal ? await receitaPorDia(periodo, canal) : []; break;
    case "servico": itens = await porCanal(periodo, "servico"); break;
    case "comissao": itens = await porCanal(periodo, "comissao"); break;
    case "cmv-compras": itens = await comprasDoCmv(periodo); break;
    case "estoque-inicial": itens = await estoque(periodo, "inicial"); break;
    case "estoque-final": itens = await estoque(periodo, "final"); break;
  }
  return { linha, total: arredonda2(itens.reduce((s, i) => s + i.valor, 0)), itens };
}
