import crypto from "node:crypto";
import { Router } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../../config/database.js";
import { auditLog, requireRole } from "../security/security-utils.js";
import { FERIAS_CATEGORY, FOLHA_CATEGORY, RESCISAO_CATEGORY, VT_CATEGORY } from "../payroll/payroll.service.js";
import { custoExtrasSql } from "../payroll/extras-custo.js";
import { descontarGorjetaDaFolha } from "./dre-gorjeta.js";
import {
  competenciaDoPeriodo, competenciaSql, datasDaCompetencia, deslocarCompetencia, ehPeriodoFiltro, mesesDaCompetencia, totalDeMeses, type Competencia,
} from "./dre-competencia.js";
import { hojeEmBrasilia } from "../monthly/revenue-coverage.service.js";
import { chaveDoDia, mesmoDiaMesesAntes, periodoEmAndamento, rotuloDoRecorte } from "./dre-recorte.js";
import { montarDetalheFolha } from "./dre-folha-detalhe.js";
import { detalharLinhaDre, LINHAS_DRE, type LinhaDre } from "./dre-linha-detalhe.js";
import { createDrePdf, type DreSummary } from "./dre-pdf.js";
import { suggestCategory } from "./sugestao-categoria.js";
import { intervaloAnoAnterior, intervaloMesAnterior } from "./dre-periodo.js";
import {
  CATEGORIAS_CMV_GERENCIAL,
  getCmvPurchaseTotalByCompetenceMonth,
  getCmvPurchaseTotalsByCompetenceRange,
  getCmvPurchaseTotalByPurchaseDateRange,
  type CmvVisionKey,
} from "../cmv-real/cmv-purchase-base.service.js";
import { excludeAggregatorsSql } from "../purchases/purchase-aggregators.js";
import { semParcelamentoForaDoDreSql } from "../parcelamentos/parcelamento-dre.js";
import { taxPaymentDreLinhasSql } from "../tax-payments/tax-payment-dre.js";

export const dreRouter = Router();

dreRouter.use(async (request, response, next) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA", "ESTOQUISTA", "VISUALIZACAO"]);
  if (!user) return;
  next();
});

// ─────────────────────────────────────────────
// GROUP META (ordem da planilha RESU 0000)
// ─────────────────────────────────────────────

const GROUP_META = [
  { key: "CMV_COMPRAS",           label: "CMV / Compras sem NF", sortOrder: 5  },
  { key: "PESSOAL",               label: "Pessoal",             sortOrder: 10 },
  { key: "VALE_TRANSPORTE",       label: "Vale-Transporte",     sortOrder: 20 },
  { key: "LOCACAO",               label: "Ocupação e Locação",  sortOrder: 30 },
  { key: "TARIFAS_BANCARIAS",     label: "Tarifas Bancárias",   sortOrder: 40 },
  { key: "TARIFAS_PUBLICAS",      label: "Tarifas Públicas",    sortOrder: 50 },
  { key: "IMPOSTOS",              label: "Impostos",            sortOrder: 60 },
  { key: "DESPESAS_GERAIS",       label: "Despesas Gerais",     sortOrder: 70 },
  { key: "PLANEJAMENTO",          label: "Planejamento",        sortOrder: 80 },
  { key: "DESPESAS_OPERACIONAIS", label: "Despesas Diversas",   sortOrder: 90 },
  { key: "DEDUCOES",              label: "Deduções de Receita", sortOrder: 100 },
];

// buildExpenseGroups devolve SO os grupos de GROUP_META: grupo fora da lista e
// descartado do relatorio. Mas totalExpenses soma TODAS as linhas. Uma categoria
// com dreGroup desconhecido — "DESPESAS GERAIS" com espaco em vez de sublinhado,
// por exemplo — faria a despesa contar no total e sumir da tela, e a soma dos
// grupos exibidos deixaria de bater com o total exibido, sem explicacao. Mesma
// forma do F-40, onde a linha de deducoes nao fechava.
//
// A coluna e text livre com default, entao a unica defesa e a porta de entrada.
const GRUPOS_VALIDOS = GROUP_META.map((g) => g.key);

function grupoInvalido(valor: unknown): string | null {
  const g = String(valor ?? "DESPESAS_OPERACIONAIS").trim();
  return GRUPOS_VALIDOS.includes(g) ? null : g;
}

const SEED_CATEGORIES = [
  // CMV_COMPRAS
  { name: "Custo de Alimentos",      dreGroup: "CMV_COMPRAS", sortOrder: 1 },
  { name: "Bebidas",                 dreGroup: "CMV_COMPRAS", sortOrder: 2 },
  { name: "Insumos",                 dreGroup: "CMV_COMPRAS", sortOrder: 3 },
  { name: "Embalagens",              dreGroup: "CMV_COMPRAS", sortOrder: 4 },
  { name: "Descartáveis / Delivery", dreGroup: "CMV_COMPRAS", sortOrder: 5 },
  { name: "Compras sem NF - Outros", dreGroup: "CMV_COMPRAS", sortOrder: 6 },
  // PESSOAL
  { name: "Folha de Pagamento",   dreGroup: "PESSOAL",           sortOrder: 11 },
  { name: "Hora Extra",           dreGroup: "PESSOAL",           sortOrder: 12 },
  { name: "Comissões",            dreGroup: "PESSOAL",           sortOrder: 13 },
  { name: "Férias",               dreGroup: "PESSOAL",           sortOrder: 14 },
  { name: "Rescisão",             dreGroup: "PESSOAL",           sortOrder: 15 },
  { name: "Pró-labore",           dreGroup: "PESSOAL",           sortOrder: 16 },
  { name: "INSS",                 dreGroup: "PESSOAL",           sortOrder: 17 },
  { name: "FGTS",                 dreGroup: "PESSOAL",           sortOrder: 18 },
  { name: "Prêmios / Gratificações", dreGroup: "PESSOAL",        sortOrder: 19 },
  { name: "Extras / Diárias",     dreGroup: "PESSOAL",           sortOrder: 20 },
  // VALE_TRANSPORTE
  { name: "Vale-Transporte",      dreGroup: "VALE_TRANSPORTE",   sortOrder: 21 },
  // LOCACAO
  { name: "Aluguel",              dreGroup: "LOCACAO",           sortOrder: 31 },
  { name: "Condomínio",           dreGroup: "LOCACAO",           sortOrder: 32 },
  { name: "Fundo de Promoção",    dreGroup: "LOCACAO",           sortOrder: 33 },
  { name: "IPTU",                 dreGroup: "LOCACAO",           sortOrder: 34 },
  { name: "Exaustão / Renovação", dreGroup: "LOCACAO",           sortOrder: 35 },
  { name: "Seguro",               dreGroup: "LOCACAO",           sortOrder: 36 },
  { name: "Fundo de Reserva",     dreGroup: "LOCACAO",           sortOrder: 37 },
  // TARIFAS_BANCARIAS
  { name: "Tarifa PIX / TEF",     dreGroup: "TARIFAS_BANCARIAS", sortOrder: 41 },
  { name: "Juros e IOF",          dreGroup: "TARIFAS_BANCARIAS", sortOrder: 42 },
  // TARIFAS_PUBLICAS
  { name: "Energia Elétrica",     dreGroup: "TARIFAS_PUBLICAS",  sortOrder: 51 },
  { name: "Gás",                  dreGroup: "TARIFAS_PUBLICAS",  sortOrder: 52 },
  { name: "Ar-Condicionado",      dreGroup: "TARIFAS_PUBLICAS",  sortOrder: 53 },
  { name: "Água e Esgoto",        dreGroup: "TARIFAS_PUBLICAS",  sortOrder: 54 },
  { name: "Telefonia / Internet", dreGroup: "TARIFAS_PUBLICAS",  sortOrder: 55 },
  { name: "Streaming / TV",       dreGroup: "TARIFAS_PUBLICAS",  sortOrder: 56 },
  // IMPOSTOS
  { name: "Simples Nacional",     dreGroup: "IMPOSTOS",          sortOrder: 61 },
  { name: "IRRF / DARF",          dreGroup: "IMPOSTOS",          sortOrder: 62 },
  { name: "GARE / ICMS",          dreGroup: "IMPOSTOS",          sortOrder: 63 },
  // DESPESAS_GERAIS
  { name: "Equipamentos",         dreGroup: "DESPESAS_GERAIS",   sortOrder: 71 },
  { name: "Contador",             dreGroup: "DESPESAS_GERAIS",   sortOrder: 72 },
  { name: "Sistema / Software",   dreGroup: "DESPESAS_GERAIS",   sortOrder: 73 },
  { name: "Plano de Saúde",       dreGroup: "DESPESAS_GERAIS",   sortOrder: 74 },
  { name: "Material de Limpeza",  dreGroup: "DESPESAS_GERAIS",   sortOrder: 75 },
  { name: "Manutenção",           dreGroup: "DESPESAS_GERAIS",   sortOrder: 76 },
  { name: "Uniformes",             dreGroup: "DESPESAS_GERAIS",   sortOrder: 77 },
  { name: "Descartáveis",          dreGroup: "DESPESAS_GERAIS",   sortOrder: 78 },
  { name: "Material de Escritório",dreGroup: "DESPESAS_GERAIS",   sortOrder: 78 },
  { name: "Publicidade",           dreGroup: "DESPESAS_GERAIS",   sortOrder: 79 },
  { name: "Outras Despesas Gerais",dreGroup: "DESPESAS_GERAIS",   sortOrder: 80 },
  { name: "Utensílios Operacionais",dreGroup: "DESPESAS_GERAIS",  sortOrder: 81 },
  { name: "Transporte / Mobilidade",dreGroup: "DESPESAS_GERAIS",  sortOrder: 90 },
  { name: "Serviços de Terceiros", dreGroup: "DESPESAS_GERAIS",   sortOrder: 91 },
  // PLANEJAMENTO
  { name: "Provisão 13° Salário", dreGroup: "PLANEJAMENTO",      sortOrder: 81 },
  { name: "Marketing",            dreGroup: "PLANEJAMENTO",      sortOrder: 82 },
  { name: "Investimentos",        dreGroup: "PLANEJAMENTO",      sortOrder: 83 },
];

// ─────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────

function parseLocalDate(s: string): Date | null {
  // Monta a meia-noite no fuso do PROCESSO, nao a partir da string ISO.
  // new Date("2026-05-01") seria meia-noite UTC; em UTC-3 isso vira 30/04.
  //
  // O fuso do processo e travado em UTC (render.yaml e .env.example), entao o
  // resultado e deterministico e bate com como as datas sao gravadas. Rodar
  // com outro TZ desalinha leitura e escrita: ha 22 titulos que vencem no dia
  // 1 gravados as 00:00Z (R$ 98 mil) que, lidos em UTC-3, cairiam no mes
  // anterior. O server avisa no boot se o fuso nao for UTC.
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

// A spec arquitetura-cmv-dre-v2 diz em tres lugares que DRE = mes calendario
// (competencia), e nao a janela de datas do Ciclo Operacional. O passo 1 do
// refactor foi aplicado — as funcoes de CMV passaram a filtrar por purchaseDate
// — mas o DRE ficou apontando para elas. Media da divergencia contra o
// Fechamento Contabil em 09/2026: R$ [valor] no CMV compras (pior mes,
// agosto, R$ [valor]) e R$ [valor] na despesa de nota sem item, que ainda
// era reconhecida por pagamento (caixa) em vez de competencia.
//
// Quando o pedido vem por year+month, competencia manda. No modo de intervalo
// livre nao ha competencia que corresponda a um intervalo arbitrario, entao
// continua por data — e a tela avisa que aquele modo nao bate com o fechamento.
function parseRange(query: Record<string, unknown>): { from: Date; to: Date; competencia: Competencia | null } | null {
  const year = query.year ? Number(query.year) : null;
  const month = query.month ? Number(query.month) : null;
  const from = query.from ? parseLocalDate(String(query.from)) : null;
  const to   = query.to   ? parseLocalDate(String(query.to))   : null;

  const periodo = query.period ? String(query.period) : null;

  const competencia = year && month
    ? { year, month }
    : year && periodo && ehPeriodoFiltro(periodo)
      ? competenciaDoPeriodo(year, periodo)
      : null;
  if (competencia) return { ...datasDaCompetencia(competencia), competencia };
  if (from && to) {
    to.setHours(23, 59, 59, 999);
    return { from, to, competencia: null };
  }
  return null;
}

// Importada de cmv-purchase-base, onde o predicado de CMV usa a MESMA lista. Os
// dois predicados sao complementares e precisam concordar: divergir faz a despesa
// sumir das duas pontas ou contar nas duas.
const MANAGERIAL_CMV_CATEGORY_NAMES = [...CATEGORIAS_CMV_GERENCIAL];

function expensePredicateByMode(mode: CmvVisionKey) {
  return mode === "managerial"
    ? Prisma.sql`COALESCE(dc."dreGroup", '') <> 'CMV_COMPRAS' AND COALESCE(dc.name, '') NOT IN (${Prisma.join(MANAGERIAL_CMV_CATEGORY_NAMES)})`
    : Prisma.sql`COALESCE(dc."dreGroup", '') <> 'CMV_COMPRAS'`;
}

// Titulo de ciclo de fornecedor, de fatura de cartao ou de reembolso a
// funcionario repete compras que ja estao no CMV ou na Parte B pelos itens delas.
// Medido em producao em 08/10/2026: a Parte A de jun–set era 100% desses titulos
// — R$ [valor] de despesa contada duas vezes. Vale para a soma, o detalhamento
// e as pendencias. O helper cobre os tres tipos (ver purchase-aggregators.ts).
const semTituloDeAgregador = excludeAggregatorsSql("p");
// Parcelamento marcado "fora do DRE" (despesa já lançada nos meses de origem) não entra de novo.
const semParcelamentoForaDoDre = semParcelamentoForaDoDreSql("p");

// Parte A da despesa = nota SEM itens (servico, despesa fixa). Era reconhecida
// por pagamento, com fallback no vencimento: regime de
// caixa dentro de um relatorio de competencia. Em 06/2026 isso mostrava R$ 0,00
// no DRE contra R$ [valor] por competencia.
function filtroDespesaSemItens(competencia: Competencia | null, from: Date, to: Date) {
  return competencia
    ? competenciaSql("p", competencia)
    : Prisma.sql`(
            (pi."paidDate" IS NOT NULL AND pi."paidDate" >= ${from} AND pi."paidDate" <= ${to})
            OR (pi."paidDate" IS NULL AND pi."dueDate" IS NOT NULL AND pi."dueDate" >= ${from} AND pi."dueDate" <= ${to})
          )`;
}

// Parte B = nota COM itens de produto, fora de CMV_COMPRAS.
function filtroDespesaComItens(competencia: Competencia | null, from: Date, to: Date) {
  const periodo = competencia
    ? competenciaSql("p", competencia)
    : Prisma.sql`p."purchaseDate" >= ${from} AND p."purchaseDate" <= ${to}`;
  // Parcelamento marcado "fora do DRE": a despesa já foi lançada nos meses de origem.
  return Prisma.sql`${periodo} AND ${semParcelamentoForaDoDre}`;
}

type ExpenseItem = DreSummary["expenses"][number];
type ExpenseGroup = NonNullable<DreSummary["expenseGroups"]>[number];

function buildExpenseGroups(expenses: ExpenseItem[]): ExpenseGroup[] {
  const groupMap: Record<string, { total: number; lines: ExpenseItem[] }> = {};
  for (const exp of expenses) {
    const groupKey = exp.dreGroup;
    if (!groupMap[groupKey]) groupMap[groupKey] = { total: 0, lines: [] };
    groupMap[groupKey].total += exp.total;
    groupMap[groupKey].lines.push(exp);
  }
  return GROUP_META
    .map((group) => ({
      key: group.key,
      label: group.label,
      sortOrder: group.sortOrder,
      total: groupMap[group.key]?.total ?? 0,
      lines: groupMap[group.key]?.lines ?? []
    }))
    .filter((group) => group.lines.length > 0);
}

// Diária é data pura; from/to vêm no fuso do servidor. Comparar como DATA, com
// os mesmos campos locais, não perde o dia 1º nem invade o mês seguinte.
const diaLocal = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// Receita por canal de um intervalo de datas.
function receitaPorCanal(from: Date, to: Date) {
  return prisma.$queryRaw<Array<{
    channel: string;
    grossAmount: string;
    discounts: string;
    platformFees: string;
    netAmount: string;
    serviceAmount: string;
    tickets: number;
  }>>`
    SELECT
      channel,
      SUM("grossAmount")   AS "grossAmount",
      SUM(discounts)       AS "discounts",
      SUM("platformFees")  AS "platformFees",
      SUM("netAmount")     AS "netAmount",
      SUM("serviceAmount") AS "serviceAmount",
      SUM(tickets)         AS tickets
    FROM "RevenueEntry"
    -- <> 'CANCELLED', nao = 'ACTIVE'. O campo status e String livre (nao enum)
    -- e a importacao de faturamento aceita o valor vindo da planilha, entao um
    -- "Ativo" ou um espaco a mais criaria um lancamento que SOME daqui e
    -- continua contando no CMV e nos outros 14 leitores, que usam <> 'CANCELLED'.
    -- A mesma receita apareceria num relatorio e no outro nao.
    WHERE status <> 'CANCELLED'
      AND date >= ${from} AND date <= ${to}
    GROUP BY channel
    ORDER BY channel
  `;
}

function agregarReceita(rows: Awaited<ReturnType<typeof receitaPorCanal>>) {
  const grossByChannel: Record<string, number> = {};
  let totalGross = 0, totalDiscounts = 0, totalPlatformFees = 0, totalNet = 0, totalService = 0, totalTickets = 0;
  for (const row of rows) {
    const g = Number(row.grossAmount);
    grossByChannel[row.channel] = g;
    totalGross += g;
    totalDiscounts += Number(row.discounts);
    totalPlatformFees += Number(row.platformFees);
    totalNet += Number(row.netAmount);
    totalService += Number(row.serviceAmount);
    totalTickets += Number(row.tickets);
  }
  // Bruto - servico - liquido = o que a plataforma reteve de fato. Sai dos tres
  // valores gravados, nao da convencao de campo de cada integracao: o Agile poe
  // desconto informativo em discounts, a 99 poe ali a comissao ja abatida do
  // liquido. Somar discounts na deducao misturaria os dois significados.
  const comissaoPlataforma = Math.max(0, Math.round((totalGross - totalService - totalNet) * 100) / 100);
  return { grossByChannel, totalGross, totalDiscounts, totalPlatformFees, totalNet, totalService, totalTickets, comissaoPlataforma };
}

// Último dia com faturamento lançado no período, nunca além de hoje (a regra do dashboard).
async function ultimoDiaLancado(from: Date, to: Date, hoje: string): Promise<Date | null> {
  const limite = new Date(Math.min(to.getTime(), new Date(`${hoje}T23:59:59.999Z`).getTime()));
  const [row] = await prisma.$queryRaw<Array<{ dia: string | null }>>`
    SELECT to_char(MAX("date"), 'YYYY-MM-DD') AS "dia"
    FROM "RevenueEntry"
    WHERE status <> 'CANCELLED' AND "grossAmount" <> 0 AND date >= ${from} AND date <= ${limite}
  `;
  return row?.dia ? new Date(`${row.dia}T23:59:59.999Z`) : null;
}

async function receitaDoTrecho(de: Date, ate: Date) {
  const r = agregarReceita(await receitaPorCanal(de, ate));
  return {
    byChannel: r.grossByChannel,
    grossAmount: r.totalGross,
    serviceAmount: r.totalService,
    platformCommission: r.comissaoPlataforma,
    netAmount: r.totalNet,
  };
}

// Mês, trimestre, semestre ou ano ainda em andamento: a receita é comparada pelos mesmos dias.
async function calcularRecorte(range: { from: Date; to: Date; competencia: Competencia | null }) {
  const hoje = hojeEmBrasilia();
  if (!range.competencia || !periodoEmAndamento(range.from, range.to, hoje)) return null;
  const corte = await ultimoDiaLancado(range.from, range.to, hoje);
  if (!corte) return { ate: null, atual: null, anterior: null, anoAnterior: null };

  const meses = totalDeMeses(range.competencia);
  const trecho = async (atras: number, comAno: boolean) => {
    const { from } = datasDaCompetencia(deslocarCompetencia(range.competencia!, -atras));
    const ate = mesmoDiaMesesAntes(corte, atras);
    return { rotulo: rotuloDoRecorte(from, ate, comAno), receita: await receitaDoTrecho(from, ate) };
  };
  const [atual, anterior, anoAnterior] = await Promise.all([
    receitaDoTrecho(range.from, corte),
    meses < 12 ? trecho(meses, false) : Promise.resolve(null),
    trecho(12, true),
  ]);
  return { ate: chaveDoDia(corte), atual, anterior, anoAnterior };
}

// Compras do CMV: por competência (mês ou intervalo) ou, no período livre, pela data da compra.
function comprasDoCmv(from: Date, to: Date, competencia: Competencia | null, mode: CmvVisionKey) {
  if (!competencia) return getCmvPurchaseTotalByPurchaseDateRange(from, to, mode);
  if (totalDeMeses(competencia) === 1) return getCmvPurchaseTotalByCompetenceMonth(competencia.year, competencia.month, mode);
  return getCmvPurchaseTotalsByCompetenceRange(from, to, mode).then((r) => r.total);
}

async function calcDRE(from: Date, to: Date, competencia: Competencia | null) {
  // Todas as queries são independentes entre si — rodam em paralelo
  const [revenueRows, snapInitialValue, snapFinalValue, comprasCmv, comprasGerenciais, expenseRows, managerialExpenseRows, taxExpenseRows, payrollExpenseRowsBrutas, payrollTipItems, extrasExpenseRows] = await Promise.all([
    receitaPorCanal(from, to),
    // ── Estoque inicial: snapshot mais recente ANTES do período ──
    prisma.$queryRaw<Array<{ totalValue: string | null }>>`
      SELECT SUM(si."totalCost") AS "totalValue"
      FROM "InventorySnapshotItem" si
      JOIN "InventorySnapshot" s ON s.id = si."snapshotId"
      WHERE s.id = (
        SELECT id FROM "InventorySnapshot"
        WHERE status = 'ACTIVE'
          AND "countDate" < ${from}
          AND type IN ('INVENTARIO_INICIAL', 'INVENTARIO_FINAL', 'CONTAGEM_PARCIAL')
        ORDER BY "countDate" DESC
        LIMIT 1
      )
    `,
    // ── Estoque final: snapshot mais recente ATÉ o final do período ──
    prisma.$queryRaw<Array<{ totalValue: string | null }>>`
      SELECT SUM(si."totalCost") AS "totalValue"
      FROM "InventorySnapshotItem" si
      JOIN "InventorySnapshot" s ON s.id = si."snapshotId"
      WHERE s.id = (
        SELECT id FROM "InventorySnapshot"
        WHERE status = 'ACTIVE'
          AND "countDate" <= ${to}
          AND type IN ('INVENTARIO_INICIAL', 'INVENTARIO_FINAL', 'CONTAGEM_PARCIAL')
        ORDER BY "countDate" DESC
        LIMIT 1
      )
    `,
    // ── CMV Compras: entra apenas item de produto classificado em CMV_COMPRAS.
    comprasDoCmv(from, to, competencia, "accounting"),
    comprasDoCmv(from, to, competencia, "managerial"),
    // ── Despesas por categoria DRE — nova lógica em duas partes (UNION):
    // Parte A: parcelas de compras SEM itens de produto → usa pi.dreCategory (manual).
    // Parte B: itens de produto fora de CMV_COMPRAS → usa Product.dreCategoryId.
    // Itens em CMV_COMPRAS são excluídos das despesas e entram no CMV.
    prisma.$queryRaw<Array<{
      dreCategory: string | null;
      dreCategoryName: string | null;
      dreSortOrder: number | null;
      dreGroup: string | null;
      total: string;
      count: number;
    }>>`
      SELECT
        sub."dreCategory",
        sub."dreCategoryName",
        sub."dreSortOrder",
        sub."dreGroup",
        SUM(sub.total)::text      AS total,
        SUM(sub.cnt)::int         AS count
      FROM (
        -- Parte A: parcelas de compras sem itens de produto (despesas operacionais puras)
        SELECT
          pi."dreCategory",
          dc.name        AS "dreCategoryName",
          dc."sortOrder" AS "dreSortOrder",
          dc."dreGroup"  AS "dreGroup",
          SUM(COALESCE(pi."paidAmount", pi.amount, 0)) AS total,
          COUNT(*)::bigint AS cnt
        FROM "PaymentInstallment" pi
        JOIN "Purchase" p ON p.id = pi."purchaseId"
        LEFT JOIN "DRECategory" dc ON dc.id = pi."dreCategory"
        WHERE p.status = 'ACTIVE'
          AND pi.status NOT IN ('CANCELLED')
          AND ${semTituloDeAgregador}
          AND ${semParcelamentoForaDoDre}
          AND NOT EXISTS (SELECT 1 FROM "PurchaseItem" px WHERE px."purchaseId" = p.id)
          AND ${filtroDespesaSemItens(competencia, from, to)}
        GROUP BY pi."dreCategory", dc.name, dc."sortOrder", dc."dreGroup"

        UNION ALL

        -- Parte B: itens de produto fora de CMV_COMPRAS → categoria DRE do produto
        SELECT
          prod."dreCategoryId" AS "dreCategory",
          dc.name              AS "dreCategoryName",
          dc."sortOrder"       AS "dreSortOrder",
          dc."dreGroup"        AS "dreGroup",
          SUM(pitem."totalPrice")      AS total,
          COUNT(DISTINCT p.id)::bigint AS cnt
        FROM "PurchaseItem" pitem
        JOIN "Purchase" p   ON p.id   = pitem."purchaseId"
        JOIN "Product"  prod ON prod.id = pitem."productId"
        LEFT JOIN "DRECategory" dc ON dc.id = prod."dreCategoryId"
        WHERE p.status = 'ACTIVE'
          AND ${expensePredicateByMode("accounting")}
          AND ${filtroDespesaComItens(competencia, from, to)}
        GROUP BY prod."dreCategoryId", dc.name, dc."sortOrder", dc."dreGroup"
      ) sub
      GROUP BY sub."dreCategory", sub."dreCategoryName", sub."dreSortOrder", sub."dreGroup"
      ORDER BY COALESCE(sub."dreSortOrder", 999), COALESCE(sub."dreCategoryName", 'ZZZ')
    `,
    prisma.$queryRaw<Array<{
      dreCategory: string | null;
      dreCategoryName: string | null;
      dreSortOrder: number | null;
      dreGroup: string | null;
      total: string;
      count: number;
    }>>`
      SELECT
        sub."dreCategory",
        sub."dreCategoryName",
        sub."dreSortOrder",
        sub."dreGroup",
        SUM(sub.total)::text      AS total,
        SUM(sub.cnt)::int         AS count
      FROM (
        SELECT
          pi."dreCategory",
          dc.name        AS "dreCategoryName",
          dc."sortOrder" AS "dreSortOrder",
          dc."dreGroup"  AS "dreGroup",
          SUM(COALESCE(pi."paidAmount", pi.amount, 0)) AS total,
          COUNT(*)::bigint AS cnt
        FROM "PaymentInstallment" pi
        JOIN "Purchase" p ON p.id = pi."purchaseId"
        LEFT JOIN "DRECategory" dc ON dc.id = pi."dreCategory"
        WHERE p.status = 'ACTIVE'
          AND pi.status NOT IN ('CANCELLED')
          AND ${semTituloDeAgregador}
          AND ${semParcelamentoForaDoDre}
          AND NOT EXISTS (SELECT 1 FROM "PurchaseItem" px WHERE px."purchaseId" = p.id)
          AND ${filtroDespesaSemItens(competencia, from, to)}
        GROUP BY pi."dreCategory", dc.name, dc."sortOrder", dc."dreGroup"

        UNION ALL

        SELECT
          prod."dreCategoryId" AS "dreCategory",
          dc.name              AS "dreCategoryName",
          dc."sortOrder"       AS "dreSortOrder",
          dc."dreGroup"        AS "dreGroup",
          SUM(pitem."totalPrice")      AS total,
          COUNT(DISTINCT p.id)::bigint AS cnt
        FROM "PurchaseItem" pitem
        JOIN "Purchase" p   ON p.id   = pitem."purchaseId"
        JOIN "Product"  prod ON prod.id = pitem."productId"
        LEFT JOIN "DRECategory" dc ON dc.id = prod."dreCategoryId"
        WHERE p.status = 'ACTIVE'
          AND ${expensePredicateByMode("managerial")}
          AND ${filtroDespesaComItens(competencia, from, to)}
        GROUP BY prod."dreCategoryId", dc.name, dc."sortOrder", dc."dreGroup"
      ) sub
      GROUP BY sub."dreCategory", sub."dreCategoryName", sub."dreSortOrder", sub."dreGroup"
      ORDER BY COALESCE(sub."dreSortOrder", 999), COALESCE(sub."dreCategoryName", 'ZZZ')
    `,
    // ── Impostos e Guias por competência ──
    // TaxPayments entram no DRE pela competenceDate (não pela data de pagamento).
    // Registros sem competenceDate são ignorados do DRE (entram apenas no fluxo de caixa).
    // O DARF que junta INSS e IRRF é dividido por linha (taxPaymentDreLinhasSql): cada parte vai para a sua categoria.
    prisma.$queryRaw<Array<{
      dreCategory: string | null;
      dreCategoryName: string | null;
      dreSortOrder: number | null;
      dreGroup: string | null;
      total: string;
      count: number;
    }>>`
      SELECT
        tp."dreCategoryId"  AS "dreCategory",
        dc.name             AS "dreCategoryName",
        dc."sortOrder"      AS "dreSortOrder",
        dc."dreGroup"       AS "dreGroup",
        SUM(tp.amount)::text AS total,
        COUNT(DISTINCT tp."taxPaymentId")::int AS count
      FROM (${taxPaymentDreLinhasSql}) tp
      LEFT JOIN "DRECategory" dc ON dc.id = tp."dreCategoryId"
      WHERE tp."deletedAt" IS NULL
        AND tp.status NOT IN ('CANCELED')
        AND tp."competenceDate" IS NOT NULL
        AND tp."competenceDate" >= ${from}
        AND tp."competenceDate" <= ${to}
      GROUP BY tp."dreCategoryId", dc.name, dc."sortOrder", dc."dreGroup"
    `,
    // ── Folha de Pagamento por competência ──
    // PayrollItems (VT, adiantamento, salário) entram no DRE pela competência
    // (competenceYear/Month), somados por categoria DRE. Adiantamento + salário
    // somam a base (2 parcelas de 1 competência), então não dobram a folha.
    prisma.$queryRaw<Array<{
      dreCategory: string | null;
      dreCategoryName: string | null;
      dreSortOrder: number | null;
      dreGroup: string | null;
      total: string;
      count: number;
    }>>`
      SELECT
        pit."dreCategoryId"   AS "dreCategory",
        dc.name               AS "dreCategoryName",
        dc."sortOrder"        AS "dreSortOrder",
        dc."dreGroup"         AS "dreGroup",
        SUM(pit.amount)::text AS total,
        COUNT(*)::int         AS count
      FROM "PayrollItem" pit
      LEFT JOIN "DRECategory" dc ON dc.id = pit."dreCategoryId"
      WHERE pit."deletedAt" IS NULL
        AND pit.status NOT IN ('CANCELED')
        AND MAKE_DATE(pit."competenceYear", pit."competenceMonth", 1) >= DATE_TRUNC('month', ${from}::timestamp)
        AND MAKE_DATE(pit."competenceYear", pit."competenceMonth", 1) <= ${to}
      GROUP BY pit."dreCategoryId", dc.name, dc."sortOrder", dc."dreGroup"
    `,
    // ── Gorjeta repassada que está dentro dos itens da folha ──
    // Mesmo filtro da consulta acima. Só salário e rescisão com gorjeta no detalhe; o abatimento
    // evita contar duas vezes o que o DRE já tirou da receita (ver dre-gorjeta.ts).
    prisma.$queryRaw<Array<{ id: string; dreCategoryId: string | null; type: string; amount: string; details: unknown }>>`
      SELECT pit.id, pit."dreCategoryId", pit.type::text AS type, pit.amount::text AS amount, pit.details
      FROM "PayrollItem" pit
      WHERE pit."deletedAt" IS NULL
        AND pit.status NOT IN ('CANCELED')
        AND pit.type IN ('SALARIO', 'RESCISAO')
        AND (pit.details->>'gorjeta' IS NOT NULL OR pit.details->>'gorjetaIntegral' IS NOT NULL OR pit.details->>'gorjetaLiquida' IS NOT NULL)
        AND MAKE_DATE(pit."competenceYear", pit."competenceMonth", 1) >= DATE_TRUNC('month', ${from}::timestamp)
        AND MAKE_DATE(pit."competenceYear", pit."competenceMonth", 1) <= ${to}
    `,
    // ── Extras (diárias) por competência = data do trabalho ──
    // Só diária REALIZADA custa, mesmo antes de paga. Diferença de valor pago
    // (baixa acima/abaixo do título) também entra — ver extras-custo.ts.
    prisma.$queryRaw<Array<{
      dreCategory: string | null;
      dreCategoryName: string | null;
      dreSortOrder: number | null;
      dreGroup: string | null;
      total: string;
      count: number;
    }>>`
      SELECT
        dc.id                        AS "dreCategory",
        COALESCE(dc.name, 'Extras / Diárias') AS "dreCategoryName",
        dc."sortOrder"               AS "dreSortOrder",
        COALESCE(dc."dreGroup", 'PESSOAL') AS "dreGroup",
        SUM(c.valor)::text           AS total,
        COUNT(*) FILTER (WHERE c.diaria)::int AS count
      FROM (${custoExtrasSql}) c
      LEFT JOIN "DRECategory" dc ON dc.name = 'Extras / Diárias'
      WHERE c.dia >= ${diaLocal(from)}::date
        AND c.dia <= ${diaLocal(to)}::date
      GROUP BY dc.id, dc.name, dc."sortOrder", dc."dreGroup"
    `,
  ]);

  // Pessoal sem a gorjeta que a receita já deixou de contar (ver dre-gorjeta.ts).
  const { linhas: payrollExpenseRows, gorjetaAbatida: gorjetaRepassadaNaFolha } = descontarGorjetaDaFolha(
    payrollExpenseRowsBrutas,
    payrollTipItems.map((i) => ({ dreCategoryId: i.dreCategoryId, type: i.type, amount: Number(i.amount), details: i.details })),
  );

  const {
    grossByChannel, totalGross, totalDiscounts, totalPlatformFees, totalNet, totalService, totalTickets, comissaoPlataforma,
  } = agregarReceita(revenueRows);

  const estoqueInicial = Number(snapInitialValue[0]?.totalValue ?? 0);
  const estoqueFinal = Number(snapFinalValue[0]?.totalValue ?? 0);
  const compras = comprasCmv;
  const buildExpenseSummary = (rows: typeof expenseRows) => {
    const allExpenseRows = [...rows, ...taxExpenseRows, ...payrollExpenseRows, ...extrasExpenseRows];
    const expenseByCategory = new Map<string, { dreCategoryId: string | null; dreCategoryName: string; dreGroup: string; sortOrder: number; total: number; count: number }>();
    for (const r of allExpenseRows) {
      const key = r.dreCategory ?? "__none__";
      const existing = expenseByCategory.get(key);
      if (existing) {
        existing.total += Number(r.total);
        existing.count += Number(r.count);
      } else {
        expenseByCategory.set(key, {
          dreCategoryId: r.dreCategory ?? null,
          dreCategoryName: r.dreCategoryName ?? "NÃ£o categorizadas",
          dreGroup: r.dreGroup ?? "DESPESAS_OPERACIONAIS",
          sortOrder: r.dreSortOrder ?? 999,
          total: Number(r.total),
          count: Number(r.count),
        });
      }
    }
    const expenses = Array.from(expenseByCategory.values()).sort((a, b) => a.sortOrder - b.sortOrder || a.dreCategoryName.localeCompare(b.dreCategoryName));
    const expenseGroups = buildExpenseGroups(expenses);
    const totalExpenses = expenses.reduce((s, e) => s + e.total, 0);
    return { expenses, expenseGroups, totalExpenses };
  };
  const buildCmvView = (key: CmvVisionKey, purchaseTotal: number, totalExpenses: number) => {
    const cmvReal = estoqueInicial + purchaseTotal - estoqueFinal;
    const cmvPercent = totalGross > 0 ? (cmvReal / totalGross) * 100 : null;
    const lucroBruto = totalNet - cmvReal;
    const margemBruta = totalGross > 0 ? (lucroBruto / totalGross) * 100 : null;
    const ebitda = lucroBruto - totalExpenses;
    const ebitdaPercent = totalGross > 0 ? (ebitda / totalGross) * 100 : null;
    return {
      key,
      label: key === "accounting" ? "Visão atual" : "Visão gerencial",
      compras: purchaseTotal,
      cmvReal,
      cmvPercent,
      lucroBruto,
      margemBruta,
      ebitda,
      ebitdaPercent,
    };
  };
  const accountingExpenseSummary = buildExpenseSummary(expenseRows);
  const managerialExpenseSummary = buildExpenseSummary(managerialExpenseRows);
  const accountingView = buildCmvView("accounting", compras, accountingExpenseSummary.totalExpenses);
  const managerialView = buildCmvView("managerial", comprasGerenciais, managerialExpenseSummary.totalExpenses);
  const cmvReal = accountingView.cmvReal;
  const cmvPercent = accountingView.cmvPercent;
  const lucroBruto = accountingView.lucroBruto;
  // CMV: indica se ha dados de inventario para calculo real
  const hasInventoryData = estoqueInicial > 0 && estoqueFinal > 0;
  const cmvWarning = hasInventoryData
    ? null
    : "CMV estimado: nao ha inventario inicial e final fechado para este periodo. O valor exibido considera compras do periodo, nao consumo real.";

  return {
    period: { from: from.toISOString(), to: to.toISOString() },
    revenue: {
      byChannel: grossByChannel,
      grossAmount: totalGross,
      // Informativo, nao deduz. O desconto do salao JA vem abatido do vl_total
      // que o Agile manda (conferido: em 243 de 251 dias a soma das formas de
      // pagamento bate com o bruto), entao deduzi-lo aqui abateria duas vezes.
      discounts: totalDiscounts,
      platformFees: totalPlatformFees,
      serviceAmount: totalService,
      platformCommission: comissaoPlataforma,
      // Com isto Bruta - deducoes = Liquida volta a fechar na tela. Antes a linha
      // somava discounts + platformFees, que nao era o que saia do bruto: a taxa
      // de servico, a deducao real, nao aparecia em lugar nenhum e o relatorio
      // errava a propria subtracao em R$ 184 mil no acumulado de 2026.
      deductions: totalService + comissaoPlataforma,
      // Informativo: gorjeta repassada que estava dentro da folha e saiu de Pessoal para não
      // pesar duas vezes (ela já fica fora da receita líquida, pelo serviço).
      gorjetaRepassadaNaFolha,
      netAmount: totalNet,
      tickets: totalTickets
    },
    cmv: {
      estoqueInicial,
      compras,
      estoqueFinal,
      cmvReal,
      cmvPercent,
      hasInventoryData,
      warning: cmvWarning,
      views: {
        accounting: accountingView,
        managerial: managerialView
      }
    },
    lucroBruto,
    margemBruta: accountingView.margemBruta,
    expenses: accountingExpenseSummary.expenses,
    expenseGroups: accountingExpenseSummary.expenseGroups,
    totalExpenses: accountingExpenseSummary.totalExpenses,
    ebitda: accountingView.ebitda,
    ebitdaPercent: accountingView.ebitdaPercent
  };
}

// ─────────────────────────────────────────────
// ROUTES
// ─────────────────────────────────────────────

/**
 * Gastos do mês por grupo do DRE e receita bruta, pelo MESMO cálculo da tela DRE Gerencial (visão atual).
 * Usado pelo Planejamento para sugerir os gastos de um cenário a partir do realizado.
 */
export async function calcularDreDoMes(ano: number, mes: number) {
  const dre = await calcDRE(new Date(ano, mes - 1, 1), new Date(ano, mes, 0, 23, 59, 59, 999), { year: ano, month: mes });
  return {
    gastosPorGrupo: Object.fromEntries(dre.expenseGroups.map((g) => [g.key, g.total])) as Record<string, number>,
    receitaBruta: dre.revenue.grossAmount
  };
}

// Meses ou datas do comparativo: o período anterior tem o mesmo tamanho; "ano anterior" é 12 meses antes.
function intervaloComparativo(range: { from: Date; to: Date; competencia: Competencia | null }, meses: number) {
  if (range.competencia) {
    const competencia = deslocarCompetencia(range.competencia, -meses);
    return { ...datasDaCompetencia(competencia), competencia };
  }
  const datas = meses === 12 ? intervaloAnoAnterior(range.from, range.to) : intervaloMesAnterior(range.from, range.to);
  return { ...datas, competencia: null };
}

dreRouter.get("/summary", async (request, response) => {
  const range = parseRange(request.query as Record<string, unknown>);
  if (!range) {
    response.status(400).json({ message: "Informe year+month, year+period ou from+to." });
    return;
  }

  const withComparatives = String(request.query.comparatives ?? "true") !== "false";
  const meses = range.competencia ? totalDeMeses(range.competencia) : 1;
  const anterior = intervaloComparativo(range, meses);
  const anoAnterior = intervaloComparativo(range, 12);

  const [current, prevM, prevY, recorte] = await Promise.all([
    calcDRE(range.from, range.to, range.competencia),
    // No ano, o período anterior É o ano anterior: não repete a coluna.
    withComparatives && meses < 12 ? calcDRE(anterior.from, anterior.to, anterior.competencia) : Promise.resolve(null),
    withComparatives ? calcDRE(anoAnterior.from, anoAnterior.to, anoAnterior.competencia) : Promise.resolve(null),
    withComparatives ? calcularRecorte(range) : Promise.resolve(null)
  ]);

  response.json({ current, prevMonth: prevM, prevYear: prevY, recorte });
});

// Evolução mês a mês de um trimestre, semestre ou ano. Em blocos de 3 para não esgotar o pool de conexões.
dreRouter.get("/evolution", async (request, response) => {
  const range = parseRange(request.query as Record<string, unknown>);
  if (!range?.competencia || totalDeMeses(range.competencia) < 2) {
    response.status(400).json({ message: "Informe year+period (trimestre, semestre ou ano)." });
    return;
  }
  const meses = mesesDaCompetencia(range.competencia);
  const resultado = [];
  for (let i = 0; i < meses.length; i += 3) {
    resultado.push(...await Promise.all(meses.slice(i, i + 3).map(async (m) => {
      const { from, to } = datasDaCompetencia(m);
      const d = await calcDRE(from, to, m);
      return {
        year: m.year,
        month: m.month,
        receitaBruta: d.revenue.grossAmount,
        receitaLiquida: d.revenue.netAmount,
        cmv: d.cmv.cmvReal,
        cmvPercent: d.cmv.cmvPercent,
        lucroBruto: d.lucroBruto,
        despesas: d.totalExpenses,
        lucroOperacional: d.ebitda,
        margem: d.ebitdaPercent,
      };
    })));
  }
  response.json(resultado);
});

// Detalhe das linhas de receita e CMV (as de despesa abrem por /expense-drill).
dreRouter.get("/line-drill", async (request, response) => {
  const range = parseRange(request.query as Record<string, unknown>);
  const linha = String(request.query.linha ?? "") as LinhaDre;
  if (!range || !LINHAS_DRE.includes(linha)) {
    response.status(400).json({ message: "Informe year+month ou from+to e uma linha válida." });
    return;
  }
  const canal = request.query.canal ? String(request.query.canal) : null;
  response.json(await detalharLinhaDre(linha, range, canal));
});

dreRouter.get("/expense-drill", async (request, response) => {
  const range = parseRange(request.query as Record<string, unknown>);
  if (!range) {
    response.status(400).json({ message: "Informe year+month ou from+to." });
    return;
  }

  const dreCategoryId = request.query.dreCategoryId ? String(request.query.dreCategoryId) : null;

  type DrillRow = {
    installmentId: string;
    purchaseId: string;
    purchaseDate: Date;
    supplierName: string;
    invoiceNumber: string | null;
    purchaseNumber: string | null;
    expenseType: string;
    installment: number | null;
    dueDate: Date | null;
    paidDate: Date | null;
    amount: string | null;
    paidAmount: string | null;
    status: string;
    dreCategory: string | null;
    dreCategoryName: string | null;
  };

  let rows: DrillRow[];

  if (dreCategoryId) {
    rows = await prisma.$queryRaw<DrillRow[]>`
      SELECT
        pi.id             AS "installmentId",
        p.id              AS "purchaseId",
        p."purchaseDate",
        s.name            AS "supplierName",
        p."invoiceNumber",
        p."purchaseNumber",
        p."expenseType",
        pi.installment,
        pi."dueDate",
        pi."paidDate",
        pi.amount,
        pi."paidAmount",
        pi.status,
        pi."dreCategory",
        dc.name           AS "dreCategoryName"
      FROM "PaymentInstallment" pi
      JOIN "Purchase" p ON p.id = pi."purchaseId"
      JOIN "Supplier" s ON s.id = p."supplierId"
      LEFT JOIN "DRECategory" dc ON dc.id = pi."dreCategory"
      WHERE p.status = 'ACTIVE'
        AND pi.status NOT IN ('CANCELLED')
        AND ${semTituloDeAgregador}
        AND ${semParcelamentoForaDoDre}
        AND pi."dreCategory" = ${dreCategoryId}
        AND NOT EXISTS (SELECT 1 FROM "PurchaseItem" px WHERE px."purchaseId" = p.id)
        AND ${filtroDespesaSemItens(range.competencia, range.from, range.to)}
      ORDER BY COALESCE(pi."paidDate", pi."dueDate") ASC
      LIMIT 5000
    `;
  } else {
    rows = await prisma.$queryRaw<DrillRow[]>`
      SELECT
        pi.id             AS "installmentId",
        p.id              AS "purchaseId",
        p."purchaseDate",
        s.name            AS "supplierName",
        p."invoiceNumber",
        p."purchaseNumber",
        p."expenseType",
        pi.installment,
        pi."dueDate",
        pi."paidDate",
        pi.amount,
        pi."paidAmount",
        pi.status,
        pi."dreCategory",
        NULL::text        AS "dreCategoryName"
      FROM "PaymentInstallment" pi
      JOIN "Purchase" p ON p.id = pi."purchaseId"
      JOIN "Supplier" s ON s.id = p."supplierId"
      WHERE p.status = 'ACTIVE'
        AND pi.status NOT IN ('CANCELLED')
        AND ${semTituloDeAgregador}
        AND ${semParcelamentoForaDoDre}
        AND pi."dreCategory" IS NULL
        AND NOT EXISTS (SELECT 1 FROM "PurchaseItem" px WHERE px."purchaseId" = p.id)
        AND ${filtroDespesaSemItens(range.competencia, range.from, range.to)}
      ORDER BY COALESCE(pi."paidDate", pi."dueDate") ASC
      LIMIT 5000
    `;
  }

  // Diárias de extras não são parcela de compra: entram no detalhamento da
  // categoria delas, marcadas com a origem (a tela não oferece trocar categoria).
  const extras = dreCategoryId
    ? await prisma.$queryRaw<Array<{ id: string; date: Date; nome: string; code: string | null; paymentDate: Date | null; total: string; categoria: string }>>`
        SELECT s.id, s."date",
               CASE WHEN s."employeeId" IS NOT NULL THEN CONCAT(e."firstName", ' ', e."lastName") ELSE w."fullName" END AS nome,
               ep."code" AS code, ep."paymentDate" AS "paymentDate", s."totalAmount"::text AS total, dc.name AS categoria
        FROM "ExtraShift" s
        JOIN "DRECategory" dc ON dc.id = ${dreCategoryId} AND dc.name = 'Extras / Diárias'
        LEFT JOIN "Employee" e ON e.id = s."employeeId"
        LEFT JOIN "ExtraWorker" w ON w.id = s."extraWorkerId"
        LEFT JOIN "ExtraPayment" ep ON ep.id = s."paymentId" AND ep.status <> 'CANCELED'
        WHERE s."deletedAt" IS NULL AND s.status = 'REALIZADA'
          AND s."date" >= ${diaLocal(range.from)}::date AND s."date" <= ${diaLocal(range.to)}::date
        ORDER BY s."date" ASC
        LIMIT 5000
      `
    : [];
  // Diferença de valor pago num título de extra (mesma regra do DRE).
  const diferencas = dreCategoryId
    ? await prisma.$queryRaw<Array<{ id: string; dia: Date; nome: string; code: string; paymentDate: Date; valor: string; categoria: string }>>`
        SELECT c.ref AS id, c.dia, c.codigo AS code, ep."paymentDate" AS "paymentDate", c.valor::text AS valor, dc.name AS categoria,
               CASE WHEN ep."employeeId" IS NOT NULL THEN CONCAT(e."firstName", ' ', e."lastName") ELSE w."fullName" END AS nome
        FROM (${custoExtrasSql}) c
        JOIN "DRECategory" dc ON dc.id = ${dreCategoryId} AND dc.name = 'Extras / Diárias'
        JOIN "ExtraPayment" ep ON ep.id = c.ref
        LEFT JOIN "Employee" e ON e.id = ep."employeeId"
        LEFT JOIN "ExtraWorker" w ON w.id = ep."extraWorkerId"
        WHERE NOT c.diaria AND c.dia >= ${diaLocal(range.from)}::date AND c.dia <= ${diaLocal(range.to)}::date
      `
    : [];

  // Itens da folha da categoria (mesmo filtro de competência do calcDRE). Cada item sai já sem a gorjeta
  // repassada que o DRE tirou de Pessoal, então a soma do detalhe fecha com o valor da linha.
  const itensFolha = dreCategoryId
    ? await prisma.$queryRaw<Array<{ id: string; nome: string; type: string; periodLabel: string; amount: string; details: unknown; status: string; dueDate: Date | null; paymentDate: Date | null }>>`
        SELECT pit.id, CONCAT(e."firstName", ' ', e."lastName") AS nome, pit.type::text AS type, pit."periodLabel",
               pit.amount::text AS amount, pit.details, pit.status::text AS status, pit."dueDate", pit."paymentDate"
        FROM "PayrollItem" pit
        JOIN "Employee" e ON e.id = pit."employeeId"
        WHERE pit."deletedAt" IS NULL
          AND pit.status NOT IN ('CANCELED')
          AND pit."dreCategoryId" = ${dreCategoryId}
          AND MAKE_DATE(pit."competenceYear", pit."competenceMonth", 1) >= DATE_TRUNC('month', ${range.from}::timestamp)
          AND MAKE_DATE(pit."competenceYear", pit."competenceMonth", 1) <= ${range.to}
        LIMIT 5000
      `
    : [];
  const folha = montarDetalheFolha(itensFolha.map((i) => ({
    id: i.id, nome: i.nome, type: i.type, periodLabel: i.periodLabel, amount: Number(i.amount),
    details: i.details, status: i.status, dueDate: i.dueDate, paymentDate: i.paymentDate,
  })));

  // Parte B do calcDRE: itens de produto fora de CMV cuja categoria vem do produto. Uma linha por item.
  const itensCompra = dreCategoryId
    ? await prisma.$queryRaw<Array<{ id: string; purchaseDate: Date; supplierName: string; invoiceNumber: string | null; produto: string; valor: string }>>`
        SELECT pitem.id, p."purchaseDate", s.name AS "supplierName", p."invoiceNumber", prod.name AS produto, pitem."totalPrice"::text AS valor
        FROM "PurchaseItem" pitem
        JOIN "Purchase" p ON p.id = pitem."purchaseId"
        JOIN "Supplier" s ON s.id = p."supplierId"
        JOIN "Product" prod ON prod.id = pitem."productId"
        LEFT JOIN "DRECategory" dc ON dc.id = prod."dreCategoryId"
        WHERE p.status = 'ACTIVE'
          AND prod."dreCategoryId" = ${dreCategoryId}
          AND ${expensePredicateByMode("accounting")}
          AND ${filtroDespesaComItens(range.competencia, range.from, range.to)}
        ORDER BY p."purchaseDate" ASC
        LIMIT 5000
      `
    : [];

  // Guias de imposto da categoria (mesmo filtro e mesma divisão do DARF do calcDRE).
  const guias = dreCategoryId
    ? await prisma.$queryRaw<Array<{ id: string; documentType: string; description: string | null; dueDate: Date; paymentDate: Date | null; valor: string }>>`
        SELECT tp."taxPaymentId" AS id, t."documentType", t.description, t."dueDate", t."paymentDate", SUM(tp.amount)::text AS valor
        FROM (${taxPaymentDreLinhasSql}) tp
        JOIN "TaxPayment" t ON t.id = tp."taxPaymentId"
        WHERE tp."deletedAt" IS NULL
          AND tp.status NOT IN ('CANCELED')
          AND tp."competenceDate" IS NOT NULL
          AND tp."competenceDate" >= ${range.from}
          AND tp."competenceDate" <= ${range.to}
          AND tp."dreCategoryId" = ${dreCategoryId}
        GROUP BY tp."taxPaymentId", t."documentType", t.description, t."dueDate", t."paymentDate"
        ORDER BY t."dueDate" ASC
        LIMIT 5000
      `
    : [];

  response.json([...folha.map((x) => ({
    installmentId: `folha-${x.id}`,
    purchaseId: null,
    purchaseDate: x.dueDate,
    supplierName: x.nome,
    invoiceNumber: null,
    purchaseNumber: null,
    expenseType: x.tipo,
    installment: null,
    dueDate: x.dueDate,
    paidDate: x.paymentDate,
    amount: x.valorLancado,
    paidAmount: null,
    effectiveAmount: x.valorNoDre,
    status: x.status,
    dreCategoryId,
    dreCategoryName: "Folha",
    origem: "FOLHA",
    tipoFolha: x.tipo,
    periodoFolha: x.periodo,
    gorjetaAbatida: x.gorjetaAbatida,
  })), ...itensCompra.map((x) => ({
    installmentId: `item-${x.id}`,
    purchaseId: null,
    purchaseDate: x.purchaseDate,
    supplierName: x.supplierName,
    invoiceNumber: x.invoiceNumber,
    purchaseNumber: null,
    expenseType: "Item de compra",
    installment: null,
    dueDate: x.purchaseDate,
    paidDate: null,
    amount: Number(x.valor),
    paidAmount: null,
    effectiveAmount: Number(x.valor),
    status: "COMPRA",
    dreCategoryId,
    dreCategoryName: "Item de compra",
    origem: "ITEM",
    produto: x.produto,
  })), ...guias.map((x) => ({
    installmentId: `guia-${x.id}`,
    purchaseId: null,
    purchaseDate: x.dueDate,
    supplierName: x.description?.trim() || x.documentType,
    invoiceNumber: null,
    purchaseNumber: null,
    expenseType: x.documentType,
    installment: null,
    dueDate: x.dueDate,
    paidDate: x.paymentDate,
    amount: Number(x.valor),
    paidAmount: null,
    effectiveAmount: Number(x.valor),
    status: x.paymentDate ? "PAID" : "OPEN",
    dreCategoryId,
    dreCategoryName: "Guia de imposto",
    origem: "GUIA",
    tipoGuia: x.documentType,
  })), ...extras.map((x) => ({
    installmentId: x.id,
    purchaseId: null,
    purchaseDate: x.date,
    supplierName: x.nome,
    invoiceNumber: null,
    purchaseNumber: x.code,
    expenseType: "Diária extra",
    installment: null,
    dueDate: x.date,
    paidDate: x.paymentDate,
    amount: Number(x.total),
    paidAmount: null,
    effectiveAmount: Number(x.total),
    status: x.paymentDate ? "PAID" : "OPEN",
    dreCategoryId,
    dreCategoryName: x.categoria,
    origem: "EXTRA",
  })), ...diferencas.map((x) => ({
    installmentId: `dif-${x.id}`,
    purchaseId: null,
    purchaseDate: x.dia,
    supplierName: `${x.nome} — diferença paga`,
    invoiceNumber: null,
    purchaseNumber: x.code,
    expenseType: "Diferença de pagamento de extra",
    installment: null,
    dueDate: x.dia,
    paidDate: x.paymentDate,
    amount: Number(x.valor),
    paidAmount: null,
    effectiveAmount: Number(x.valor),
    status: "PAID",
    dreCategoryId,
    dreCategoryName: x.categoria,
    origem: "EXTRA",
  })), ...rows.map((r) => ({
    installmentId: r.installmentId,
    purchaseId: r.purchaseId,
    purchaseDate: r.purchaseDate,
    supplierName: r.supplierName,
    invoiceNumber: r.invoiceNumber,
    purchaseNumber: r.purchaseNumber,
    expenseType: r.expenseType,
    installment: r.installment,
    dueDate: r.dueDate,
    paidDate: r.paidDate,
    amount: Number(r.amount ?? 0),
    paidAmount: r.paidAmount != null ? Number(r.paidAmount) : null,
    effectiveAmount: r.paidAmount != null ? Number(r.paidAmount) : Number(r.amount ?? 0),
    status: r.status,
    dreCategoryId: r.dreCategory,
    dreCategoryName: r.dreCategoryName ?? "Não categorizada"
  }))]);
});

// Atribuir dreCategory a uma parcela
// Categoria em titulo de ciclo ou de fatura nao muda nada no DRE (ele fica de
// fora); aceitar daria a impressao de ter classificado uma despesa.
async function recusouTituloDeAgregador(
  installmentIds: string[],
  response: { status: (code: number) => { json: (body: unknown) => void } }
) {
  const [row] = await prisma.$queryRaw<[{ n: number }]>`
    SELECT COUNT(*)::int AS n
    FROM "PaymentInstallment" pi
    JOIN "Purchase" p ON p.id = pi."purchaseId"
    WHERE pi.id = ANY(${installmentIds}::text[])
      AND NOT ${semTituloDeAgregador}
  `;
  const n = Number(row?.n ?? 0);
  if (n === 0) return false;
  response.status(422).json({
    message: `${n} parcela(s) são título de ciclo de fornecedor ou de fatura de cartão. A despesa já entra no DRE pelos itens das compras agrupadas — classifique as compras, não o título.`
  });
  return true;
}

dreRouter.patch("/installment/:id/category", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const { dreCategoryId } = request.body;
  if (await recusouTituloDeAgregador([request.params.id], response)) return;
  await prisma.$executeRaw`
    UPDATE "PaymentInstallment"
    SET "dreCategory" = ${dreCategoryId ?? null}
    WHERE id = ${request.params.id}
  `;

  await auditLog({ userId: user.id, action: "UPDATE", entity: "PaymentInstallment", entityId: request.params.id, newValue: { dreCategory: dreCategoryId } });
  response.json({ ok: true });
});

// ─────────────────────────────────────────────
// CLASSIFICAÇÃO DE DESPESAS
// ─────────────────────────────────────────────

// Listar parcelas não categorizadas (com busca, ordenação, sugestão automática e filtro CMV)
dreRouter.get("/pending", async (request, response) => {
  const range = parseRange(request.query as Record<string, unknown>);
  if (!range) {
    response.status(400).json({ message: "Informe year+month ou from+to." });
    return;
  }

  const search  = request.query.search  ? String(request.query.search).trim()  : "";
  const sort    = request.query.sort    ? String(request.query.sort)            : "amount_desc";
  // type: "operational" = apenas despesas (não CMV); "cmv" = compras de estoque; "all" = todos
  const type    = request.query.type    ? String(request.query.type)            : "operational";
  const page    = Math.max(1, Number(request.query.page ?? 1));
  const perPage = Math.min(500, Math.max(1, Number(request.query.perPage ?? 200)));
  const offset  = (page - 1) * perPage;

  type PendingRow = {
    installmentId: string;
    purchaseId: string;
    purchaseDate: Date;
    supplierName: string;
    paymentMethod: string | null;
    invoiceNumber: string | null;
    purchaseNumber: string | null;
    dueDate: Date | null;
    paidDate: Date | null;
    amount: string | null;
    paidAmount: string | null;
    status: string;
    expenseType: string;
    includedInCmv: boolean;
  };

  type CountRow = { total: number; totalAmount: string };

  const searchPattern = `%${search}%`;

  // Fragmento SQL para filtrar por tipo (CMV vs operacional)
  const cmvFilter = type === "operational"
    ? Prisma.sql`AND NOT EXISTS (
        SELECT 1 FROM "PurchaseItem" pi2
        JOIN "Product" prod ON prod.id = pi2."productId"
        JOIN "DRECategory" dc ON dc.id = prod."dreCategoryId"
        WHERE pi2."purchaseId" = p.id AND dc."dreGroup" = 'CMV_COMPRAS'
      )`
    : type === "cmv"
    ? Prisma.sql`AND EXISTS (
        SELECT 1 FROM "PurchaseItem" pi2
        JOIN "Product" prod ON prod.id = pi2."productId"
        JOIN "DRECategory" dc ON dc.id = prod."dreCategoryId"
        WHERE pi2."purchaseId" = p.id AND dc."dreGroup" = 'CMV_COMPRAS'
      )`
    : Prisma.empty;

  const [rows, countRows] = await Promise.all([
    prisma.$queryRaw<PendingRow[]>`
      SELECT
        pi.id            AS "installmentId",
        p.id             AS "purchaseId",
        p."purchaseDate",
        s.name           AS "supplierName",
        p."paymentMethod",
        p."invoiceNumber",
        p."purchaseNumber",
        pi."dueDate",
        pi."paidDate",
        pi.amount,
        pi."paidAmount",
        pi.status,
        p."expenseType",
        EXISTS (
          SELECT 1 FROM "PurchaseItem" pi2
          JOIN "Product" prod ON prod.id = pi2."productId"
          JOIN "DRECategory" dc ON dc.id = prod."dreCategoryId"
          WHERE pi2."purchaseId" = p.id AND dc."dreGroup" = 'CMV_COMPRAS'
        ) AS "includedInCmv"
      FROM "PaymentInstallment" pi
      JOIN "Purchase" p ON p.id = pi."purchaseId"
      JOIN "Supplier"  s ON s.id = p."supplierId"
      WHERE p.status = 'ACTIVE'
        AND pi.status NOT IN ('CANCELLED')
        AND ${semTituloDeAgregador}
        AND ${semParcelamentoForaDoDre}
        AND pi."dreCategory" IS NULL
        AND (
          (pi."paidDate"  IS NOT NULL AND pi."paidDate"  >= ${range.from} AND pi."paidDate"  <= ${range.to})
          OR (pi."paidDate" IS NULL AND pi."dueDate" IS NOT NULL AND pi."dueDate" >= ${range.from} AND pi."dueDate" <= ${range.to})
        )
        AND (${search} = '' OR s.name ILIKE ${searchPattern})
        ${cmvFilter}
      ORDER BY
        CASE WHEN ${sort} = 'amount_desc' THEN COALESCE(pi."paidAmount", pi.amount, 0) END DESC,
        CASE WHEN ${sort} = 'amount_asc'  THEN COALESCE(pi."paidAmount", pi.amount, 0) END ASC,
        CASE WHEN ${sort} = 'date_desc'   THEN COALESCE(pi."paidDate", pi."dueDate") END DESC,
        CASE WHEN ${sort} = 'date_asc'    THEN COALESCE(pi."paidDate", pi."dueDate") END ASC,
        COALESCE(pi."paidAmount", pi.amount, 0) DESC
      LIMIT ${perPage} OFFSET ${offset}
    `,
    prisma.$queryRaw<CountRow[]>`
      SELECT
        COUNT(*) AS total,
        SUM(COALESCE(pi."paidAmount", pi.amount, 0)) AS "totalAmount"
      FROM "PaymentInstallment" pi
      JOIN "Purchase" p ON p.id = pi."purchaseId"
      JOIN "Supplier"  s ON s.id = p."supplierId"
      WHERE p.status = 'ACTIVE'
        AND pi.status NOT IN ('CANCELLED')
        AND ${semTituloDeAgregador}
        AND ${semParcelamentoForaDoDre}
        AND pi."dreCategory" IS NULL
        AND (
          (pi."paidDate"  IS NOT NULL AND pi."paidDate"  >= ${range.from} AND pi."paidDate"  <= ${range.to})
          OR (pi."paidDate" IS NULL AND pi."dueDate" IS NOT NULL AND pi."dueDate" >= ${range.from} AND pi."dueDate" <= ${range.to})
        )
        AND (${search} = '' OR s.name ILIKE ${searchPattern})
        ${cmvFilter}
    `,
  ]);

  response.json({
    total: Number(countRows[0]?.total ?? 0),
    totalAmount: Number(countRows[0]?.totalAmount ?? 0),
    page,
    perPage,
    rows: rows.map((r) => {
      const includedInCmv = Boolean(r.includedInCmv);
      const origin: "cmv_purchase" | "operational" = includedInCmv ? "cmv_purchase" : "operational";
      const classificationRisk = includedInCmv
        ? "Já entra no CMV. Classificar como despesa operacional causará dupla contagem."
        : null;
      return {
        installmentId: r.installmentId,
        purchaseId: r.purchaseId,
        purchaseDate: r.purchaseDate,
        supplierName: r.supplierName,
        paymentMethod: r.paymentMethod,
        invoiceNumber: r.invoiceNumber,
        purchaseNumber: r.purchaseNumber,
        dueDate: r.dueDate,
        paidDate: r.paidDate,
        amount: Number(r.amount ?? 0),
        effectiveAmount: r.paidAmount != null ? Number(r.paidAmount) : Number(r.amount ?? 0),
        status: r.status,
        expenseType: r.expenseType,
        includedInCmv,
        origin,
        classificationRisk,
        suggestedCategoryName: includedInCmv ? null : suggestCategory(r.supplierName),
      };
    }),
  });
});

// Atribuir dreCategory em lote a múltiplas parcelas
dreRouter.patch("/installments/bulk-category", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const { installmentIds, dreCategoryId, allowCmvItems } = request.body as {
    installmentIds: string[];
    dreCategoryId: string | null;
    allowCmvItems?: boolean;
  };

  if (!Array.isArray(installmentIds) || installmentIds.length === 0) {
    response.status(400).json({ message: "installmentIds deve ser um array não vazio." });
    return;
  }
  if (installmentIds.length > 500) {
    response.status(400).json({ message: "Máximo de 500 parcelas por lote." });
    return;
  }
  if (await recusouTituloDeAgregador(installmentIds, response)) return;

  // Guard: bloquear classificação de compras de estoque (CMV) sem confirmação explícita
  if (!allowCmvItems) {
    const [cmvCheck] = await prisma.$queryRaw<[{ cmvCount: number }]>`
      SELECT COUNT(*) AS "cmvCount"
      FROM "PaymentInstallment" pi
      JOIN "Purchase" p ON p.id = pi."purchaseId"
      WHERE pi.id = ANY(${installmentIds}::text[])
        AND EXISTS (
          SELECT 1 FROM "PurchaseItem" pi2
          JOIN "Product" prod ON prod.id = pi2."productId"
          JOIN "DRECategory" dc ON dc.id = prod."dreCategoryId"
          WHERE pi2."purchaseId" = p.id AND dc."dreGroup" = 'CMV_COMPRAS'
        )
    `;
    const cmvCount = Number(cmvCheck?.cmvCount ?? 0);
    if (cmvCount > 0) {
      response.status(422).json({
        message: `${cmvCount} parcela(s) pertencem a compras de estoque (CMV). Classificá-las como despesa operacional causará dupla contagem no DRE. Confirme enviando allowCmvItems: true.`,
        cmvCount,
        requiresConfirmation: true,
      });
      return;
    }
  }

  await prisma.$executeRaw`
    UPDATE "PaymentInstallment"
    SET "dreCategory" = ${dreCategoryId ?? null}
    WHERE id = ANY(${installmentIds}::text[])
  `;

  await auditLog({
    userId: user.id,
    action: "BULK_UPDATE",
    entity: "PaymentInstallment",
    entityId: null,
    newValue: { dreCategory: dreCategoryId, count: installmentIds.length, ids: installmentIds, allowCmvItems: allowCmvItems ?? false },
  });

  response.json({ ok: true, updated: installmentIds.length });
});

// ─────────────────────────────────────────────
// DRE CATEGORIES CRUD
// ─────────────────────────────────────────────

dreRouter.get("/categories", async (_request, response) => {
  const rows = await prisma.dRECategory.findMany({
    where: { isActive: true },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }]
  });
  response.json(rows);
});

dreRouter.get("/categories/all", async (_request, response) => {
  const rows = await prisma.dRECategory.findMany({
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }]
  });
  response.json(rows);
});

dreRouter.post("/categories", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const name = String(request.body.name ?? "").trim();
  if (!name) {
    response.status(400).json({ message: "Nome é obrigatório." });
    return;
  }

  const existing = await prisma.dRECategory.findFirst({ where: { name } });
  if (existing) {
    response.status(400).json({ message: "Já existe uma categoria com este nome." });
    return;
  }

  const grupoRuim = grupoInvalido(request.body.dreGroup);
  if (grupoRuim) {
    response.status(400).json({
      message: `Grupo de DRE "${grupoRuim}" nao existe. Categoria com grupo desconhecido some do relatorio sem aviso.`,
      gruposAceitos: GRUPOS_VALIDOS
    });
    return;
  }

  const row = await prisma.dRECategory.create({
    data: {
      id: crypto.randomUUID(),
      name,
      dreGroup: String(request.body.dreGroup ?? "DESPESAS_OPERACIONAIS").trim(),
      sortOrder: Number(request.body.sortOrder ?? 0),
      notes: String(request.body.notes ?? "").trim() || null
    }
  });

  await auditLog({ userId: user.id, action: "CREATE", entity: "DRECategory", entityId: row.id, newValue: row });
  response.json(row);
});

const NOMES_USADOS_PELO_SISTEMA = [FOLHA_CATEGORY, VT_CATEGORY, RESCISAO_CATEGORY, FERIAS_CATEGORY, "Extras / Diárias"];

dreRouter.put("/categories/:id", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const name = String(request.body.name ?? "").trim();
  if (!name) {
    response.status(400).json({ message: "Nome é obrigatório." });
    return;
  }

  // Folha e extras acham estas categorias PELO NOME. Renomear jogaria o custo
  // em "Não categorizadas" sem aviso e esvaziaria o detalhamento.
  const atual = await prisma.dRECategory.findUnique({ where: { id: request.params.id }, select: { name: true } });
  if (atual && NOMES_USADOS_PELO_SISTEMA.includes(atual.name) && atual.name !== name) {
    response.status(400).json({ message: `"${atual.name}" é usada pela folha e pelos extras e não pode ser renomeada. Grupo, ordem e observação podem mudar.` });
    return;
  }

  const dup = await prisma.dRECategory.findFirst({ where: { name, NOT: { id: request.params.id } } });
  if (dup) {
    response.status(400).json({ message: "Já existe uma categoria com este nome." });
    return;
  }

  const grupoRuim = grupoInvalido(request.body.dreGroup);
  if (grupoRuim) {
    response.status(400).json({
      message: `Grupo de DRE "${grupoRuim}" nao existe. Categoria com grupo desconhecido some do relatorio sem aviso.`,
      gruposAceitos: GRUPOS_VALIDOS
    });
    return;
  }

  const row = await prisma.dRECategory.update({
    where: { id: request.params.id },
    data: {
      name,
      dreGroup: String(request.body.dreGroup ?? "DESPESAS_OPERACIONAIS").trim(),
      sortOrder: Number(request.body.sortOrder ?? 0),
      notes: String(request.body.notes ?? "").trim() || null,
      isActive: request.body.isActive !== false
    }
  });

  await auditLog({ userId: user.id, action: "UPDATE", entity: "DRECategory", entityId: row.id, newValue: row });
  response.json(row);
});

// Lock para evitar execuções simultâneas do seed (duplo-clique / race condition)
let seedRunning = false;

// Normaliza nome para comparação: remove acentos, minúsculas, trim, espaços múltiplos
function normalizeName(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim().replace(/\s+/g, " ");
}

// Seed: cria categorias padrão baseadas na planilha gerencial (ADMIN)
dreRouter.post("/categories/seed", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN"]);
  if (!user) return;

  if (seedRunning) {
    response.status(409).json({ ok: false, message: "Seed já está em execução." });
    return;
  }
  seedRunning = true;

  try {
    // Busca todos os registros existentes de uma vez (evita N queries)
    const existingMap = new Map(
      (await prisma.dRECategory.findMany({ select: { id: true, name: true, dreGroup: true } }))
        .map(c => [normalizeName(c.name), { id: c.id, dreGroup: c.dreGroup }])
    );

    let created = 0;
    let moved = 0;
    let skipped = 0;
    for (const seed of SEED_CATEGORIES) {
      const key = normalizeName(seed.name);
      const existing = existingMap.get(key);
      if (existing) {
        if (existing.dreGroup !== seed.dreGroup) {
          // Categoria existe mas está no grupo errado — mover para o grupo correto
          await prisma.dRECategory.update({
            where: { id: existing.id },
            data: { dreGroup: seed.dreGroup, sortOrder: seed.sortOrder }
          });
          existingMap.set(key, { id: existing.id, dreGroup: seed.dreGroup });
          moved++;
        } else {
          skipped++;
        }
        continue;
      }
      await prisma.dRECategory.create({
        data: {
          id: crypto.randomUUID(),
          name: seed.name,
          dreGroup: seed.dreGroup,
          sortOrder: seed.sortOrder,
          notes: null
        }
      });
      existingMap.set(key, { id: "new", dreGroup: seed.dreGroup }); // evita duplicar dentro do mesmo loop
      created++;
    }

    await auditLog({ userId: user.id, action: "CREATE", entity: "DRECategory", entityId: "seed", newValue: { created, moved, skipped } });
    response.json({ ok: true, created, moved, skipped });
  } finally {
    seedRunning = false;
  }
});

// ─────────────────────────────────────────────
// PDF EXPORT
// ─────────────────────────────────────────────

dreRouter.get("/export/pdf", async (request, response) => {
  const range = parseRange(request.query as Record<string, unknown>);
  if (!range) {
    response.status(400).json({ message: "Informe year+month ou from+to." });
    return;
  }

  const data = await calcDRE(range.from, range.to, range.competencia);

  // Uncategorized operacional: despesas sem dreCategoryId na nova lógica (Parte A + B sem categoria)
  const uncatLine = data.expenses.find((e) => e.dreCategoryId === null);
  const operationalUncatCount = uncatLine?.count ?? 0;
  const operationalUncatTotal = uncatLine?.total ?? 0;
  const hoje = hojeEmBrasilia();
  const corte = range.competencia && periodoEmAndamento(range.from, range.to, hoje)
    ? await ultimoDiaLancado(range.from, range.to, hoje)
    : null;
  const pdf = createDrePdf(data, { operationalUncatCount, operationalUncatTotal, receitaAte: corte ? chaveDoDia(corte) : undefined });

  const fromISO = range.from.toISOString().slice(0, 7); // YYYY-MM
  const toISO = range.to.toISOString().slice(0, 7);
  const filename = `dre-gerencial-${fromISO}${toISO === fromISO ? "" : `-a-${toISO}`}.pdf`;
  response.set({
    "Content-Type": "application/pdf",
    "Content-Disposition": `attachment; filename="${filename}"`,
    "Content-Length": String(pdf.length),
    "X-Content-Type-Options": "nosniff"
  });
  response.send(pdf);
});
