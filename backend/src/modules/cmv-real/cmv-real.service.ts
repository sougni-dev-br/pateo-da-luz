import crypto from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../../config/database.js";
import { createCmvRealPdf } from "./cmv-real-pdf.js";
import { auditLog } from "../security/security-utils.js";
import {
  type CmvVisionKey,
  getCmvPurchaseByCategoryByPurchaseDateRange,
  getCmvPurchaseBySupplierByPurchaseDateRange,
  getCmvPurchaseTotalsByPurchaseDateRange,
} from "./cmv-purchase-base.service.js";
import { compararTotaisCongelados, mensagemDeDivergencia } from "./divergencia-congelada.js";
import { PeriodLockedError } from "./period-locked-error.js";
import { safeErrorMessage } from "../../shared/http-error.js";

type CmvPeriodStatus = "OPEN" | "CLOSED";

export type CmvPeriodInput = {
  id?: string;
  name: string;
  dataInicial: Date;
  dataFinal: Date;
  estoqueInicialSnapshotId: string;
  estoqueFinalSnapshotId: string;
  estoqueInicialSessionId?: string | null;
  estoqueFinalSessionId?: string | null;
  observacoes?: string | null;
  userId: string;
  userRole?: string;
  continuityOverrideReason?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
};

type SnapshotRow = {
  id: string;
  type: string;
  countDate: Date;
  totalValue: Prisma.Decimal | null;
  originalFileName: string | null;
  status: string;
};

export type CmvSessionOption = {
  sessionId: string;
  code: string;
  type: string;
  source: string;
  referenceDate: string;
  periodMonth: number | null;
  periodYear: number | null;
  isMonthEnd: boolean;
  totalItems: number;
  linkedSnapshotId: string | null;
  snapshotTotalValue: number | null;
  notes: string | null;
};

type SessionRow = {
  sessionId: string;
  code: string;
  type: string;
  source: string;
  referenceDate: Date;
  periodMonth: number | null;
  periodYear: number | null;
  isMonthEnd: boolean;
  totalItems: bigint | number;
  linkedSnapshotId: string | null;
  snapshotTotalValue: Prisma.Decimal | null;
  notes: string | null;
};

type StockCountSessionBaseRow = {
  id: string;
  code: string;
  type: string;
  status: string;
  source: string;
  referenceDate: Date;
  isMonthEnd: boolean;
  periodMonth: number | null;
  periodYear: number | null;
  linkedSnapshotId: string | null;
  generatedInventoryId: string | null;
};

type SessionItemRow = {
  productId: string | null;
  productCodeSnapshot: string | null;
  productNameSnapshot: string;
  sectorSnapshot: string | null;
  categorySnapshot: string | null;
  subcategorySnapshot: string | null;
  unitSnapshot: string | null;
  countedQuantity: Prisma.Decimal | null;
  unitCost: Prisma.Decimal | null;
};

type RevenueRow = {
  grossAmount: Prisma.Decimal | null;
  serviceAmount: Prisma.Decimal | null;
  netAmount: Prisma.Decimal | null;
  daysCount: bigint | number | null;
};

type PurchaseTotalRow = {
  totalAmount: Prisma.Decimal | null;
  purchasesCount: bigint | number | null;
};

type CategoryBreakdownRow = {
  categoryName: string | null;
  totalAmount: Prisma.Decimal | null;
  itemsCount: bigint | number | null;
};

type SupplierBreakdownRow = {
  supplierId: string;
  supplierName: string;
  supplierDocument: string | null;
  totalAmount: Prisma.Decimal | null;
  purchasesCount: bigint | number | null;
};

type ChannelBreakdownRow = {
  channel: string | null;
  grossAmount: Prisma.Decimal | null;
  netAmount: Prisma.Decimal | null;
  count: bigint | number | null;
};

type CmvPeriodRow = {
  id: string;
  code: string | null;
  name: string;
  dataInicial: Date;
  dataFinal: Date;
  estoqueInicialSnapshotId: string | null;
  estoqueFinalSnapshotId: string | null;
  estoqueInicialSessionId: string | null;
  estoqueFinalSessionId: string | null;
  comprasTotal: Prisma.Decimal | null;
  faturamentoTotal: Prisma.Decimal | null;
  estoqueInicialTotal: Prisma.Decimal | null;
  estoqueFinalTotal: Prisma.Decimal | null;
  cmvReal: Prisma.Decimal | null;
  cmvPercentual: Prisma.Decimal | null;
  margemBruta: Prisma.Decimal | null;
  status: CmvPeriodStatus;
  fechadoPor: string | null;
  fechadoEm: Date | null;
  reabertoPor: string | null;
  reabertoEm: Date | null;
  motivoReabertura: string | null;
  observacoes: string | null;
  createdAt: Date;
  updatedAt: Date;
  fechadoPorNome: string | null;
  reabertoPorNome: string | null;
  estoqueInicialSnapshotData: Date | null;
  estoqueFinalSnapshotData: Date | null;
  estoqueInicialSessionCode: string | null;
  estoqueFinalSessionCode: string | null;
};

export type CmvPeriodSummary = {
  id: string;
  code: string | null;
  name: string;
  dataInicial: string;
  dataFinal: string;
  estoqueInicialSnapshotId: string | null;
  estoqueFinalSnapshotId: string | null;
  estoqueInicialSessionId: string | null;
  estoqueFinalSessionId: string | null;
  estoqueInicialSnapshotData: string | null;
  estoqueFinalSnapshotData: string | null;
  estoqueInicialSessionCode: string | null;
  estoqueFinalSessionCode: string | null;
  comprasTotal: number;
  faturamentoTotal: number;
  estoqueInicialTotal: number;
  estoqueFinalTotal: number;
  cmvReal: number;
  cmvPercentual: number | null;
  margemBruta: number | null;
  status: CmvPeriodStatus;
  fechadoPor: string | null;
  fechadoPorNome: string | null;
  fechadoEm: string | null;
  reabertoPor: string | null;
  reabertoPorNome: string | null;
  reabertoEm: string | null;
  motivoReabertura: string | null;
  observacoes: string | null;
  createdAt: string;
  updatedAt: string;
  views: CmvVisionMap;
};

export type CmvCalculationView = {
  key: CmvVisionKey;
  label: string;
  comprasTotal: number;
  purchasesCount: number;
  faturamentoTotal: number;
  estoqueInicialTotal: number;
  estoqueFinalTotal: number;
  cmvReal: number;
  cmvPercentual: number | null;
  margemBruta: number | null;
};

export type CmvVisionMap = {
  accounting: CmvCalculationView;
  managerial: CmvCalculationView;
};

export type CmvPeriodDetail = CmvPeriodSummary & {
  purchasesGrossTotal: number;
  purchasesCount: number;
  revenueGrossTotal: number;
  revenueServiceTotal: number;
  revenueNetTotal: number;
  revenueDaysCount: number;
  purchaseByCategory: Array<{ categoryName: string; totalAmount: number; itemsCount: number }>;
  purchaseBySupplier: Array<{ supplierId: string; supplierName: string; supplierDocument: string | null; totalAmount: number; purchasesCount: number }>;
  revenueByChannel: Array<{ channel: string; grossAmount: number; netAmount: number; count: number }>;
  viewDetails: Record<CmvVisionKey, {
    purchasesGrossTotal: number;
    purchasesCount: number;
    purchaseByCategory: Array<{ categoryName: string; totalAmount: number; itemsCount: number }>;
    purchaseBySupplier: Array<{ supplierId: string; supplierName: string; supplierDocument: string | null; totalAmount: number; purchasesCount: number }>;
  }>;
  warnings: CmvWarning[];
};

type CmvVisionComputation = {
  key: CmvVisionKey;
  label: string;
  comprasTotal: number;
  purchasesCount: number;
  estoqueInicialTotal: number;
  estoqueFinalTotal: number;
  faturamentoTotal: number;
  cmvReal: number;
  cmvPercentual: number | null;
  margemBruta: number | null;
  purchaseByCategory: CmvPeriodDetail["purchaseByCategory"];
  purchaseBySupplier: CmvPeriodDetail["purchaseBySupplier"];
};

export type CmvWarningCode =
  | "PERIOD_CROSSES_MONTHS"
  | "SNAPSHOT_DATE_MISMATCH"
  | "IFOOD_ZERO_WITH_ACTIVE_CREDENTIAL"
  | "NOVENTA_NOVE_ZERO_WITH_ACTIVE_CREDENTIAL"
  | "CLOSED_TOTALS_DIVERGED"
  | "CLOSED_DETAIL_UNAVAILABLE";

export type CmvWarning = {
  code: CmvWarningCode;
  severity: "info" | "warning";
  message: string;
  detail?: Record<string, unknown>;
};

type CmvComputation = {
  accounting: CmvVisionComputation;
  managerial: CmvVisionComputation;
  faturamentoTotal: number;
  revenueGrossTotal: number;
  revenueServiceTotal: number;
  revenueNetTotal: number;
  revenueDaysCount: number;
  revenueByChannel: CmvPeriodDetail["revenueByChannel"];
  warnings: CmvWarning[];
};

const CMV_VIEW_LABELS: Record<CmvVisionKey, string> = {
  accounting: "Visão atual",
  managerial: "Visão gerencial",
};

function toDateKey(value: Date) {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
}

/** Data como quem lê o aviso a escreve: dd/mm/aaaa, não ISO. */
function toBrDate(value: Date) {
  return `${String(value.getDate()).padStart(2, "0")}/${String(value.getMonth() + 1).padStart(2, "0")}/${value.getFullYear()}`;
}

function formatDateKey(value: Date | string | null | undefined) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return toDateKey(date);
}

function toLocalDate(value: Date | string) {
  return value instanceof Date ? value : new Date(value);
}

function toNumber(value: Prisma.Decimal | bigint | number | string | null | undefined) {
  if (value == null) return 0;
  if (typeof value === "bigint") return Number(value);
  return Number(value);
}

function formatBrDate(value: Date) {
  return value.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

function labelPeriod(startDate: Date, endDate: Date) {
  return `CMV ${formatBrDate(startDate)} a ${formatBrDate(endDate)}`;
}

function addDays(value: Date, days: number) {
  const next = new Date(value);
  next.setDate(next.getDate() + days);
  return next;
}

function periodRange(startDate: Date, endDate: Date) {
  const startKey = formatDateKey(startDate) ?? toDateKey(startDate);
  const endKey = formatDateKey(endDate) ?? toDateKey(endDate);
  return {
    start: `${startKey} 00:00:00`,
    end: `${endKey} 23:59:59.999`
  };
}

type ClosedPeriodConflict = {
  id: string;
  code: string | null;
  name: string;
  dataInicial: Date;
  dataFinal: Date;
};

async function findClosedCmvPeriodByDateRange(startDate: Date, endDate: Date) {
  const [period] = await prisma.$queryRaw<Array<ClosedPeriodConflict>>`
    SELECT "id", "code", "name", "dataInicial", "dataFinal"
    FROM "CmvPeriod"
    WHERE "status" = CAST('CLOSED' AS "CmvPeriodStatus")
      AND "dataInicial" <= ${endDate}
      AND "dataFinal" >= ${startDate}
    ORDER BY "dataInicial" DESC
    LIMIT 1
  `;
  return period ?? null;
}

// "Travar mes" (MonthlyCmv.status = CLOSED) passa a bloquear escrita de verdade. Antes era
// selo apenas visual: o painel mostrava o mes travado, mas nenhum modulo consultava esse
// status antes de gravar. Consultado aqui para valer nos mesmos pontos em que o periodo de
// CMV fechado ja vale — as operacoes que mudam os numeros de um mes.
async function findLockedMonthByDateRange(startDate: Date, endDate: Date) {
  const [row] = await prisma.$queryRaw<Array<{ competenceYear: number; competenceMonth: number }>>`
    SELECT "competenceYear", "competenceMonth"
    FROM "MonthlyCmv"
    WHERE "status" = CAST('CLOSED' AS "MonthlyCloseStatus")
      AND make_date("competenceYear", "competenceMonth", 1) <= ${endDate}
      AND (make_date("competenceYear", "competenceMonth", 1) + INTERVAL '1 month') > ${startDate}
    ORDER BY "competenceYear" DESC, "competenceMonth" DESC
    LIMIT 1
  `;
  return row ?? null;
}

export async function assertPeriodWritableForDate(date: Date, context: string) {
  return assertPeriodWritableForRange(date, date, context);
}

export async function assertPeriodWritableForRange(startDate: Date, endDate: Date, context: string) {
  const lockedMonth = await findLockedMonthByDateRange(startDate, endDate);
  if (lockedMonth) {
    const mes = `${String(lockedMonth.competenceMonth).padStart(2, "0")}/${lockedMonth.competenceYear}`;
    throw new PeriodLockedError(
      `${context} bloqueado: o fechamento mensal de ${mes} esta travado. Reabra o mes antes de alterar dados.`
    );
  }

  const period = await findClosedCmvPeriodByDateRange(startDate, endDate);
  if (!period) return;
  const code = period.code?.trim() || period.name;
  throw new PeriodLockedError(
    `${context} bloqueado: existe apuracao de CMV fechada (${code}) cobrindo ${toDateKey(period.dataInicial)} a ${toDateKey(period.dataFinal)}. Reabra o periodo antes de alterar dados.`
  );
}

async function getSnapshotOrThrow(id: string) {
  const [snapshot] = await prisma.$queryRaw<Array<SnapshotRow>>`
    SELECT "id", "type"::text AS "type", "countDate", "totalValue", "originalFileName", "status"
    FROM "InventorySnapshot"
    WHERE "id" = ${id}
    LIMIT 1
  `;
  if (!snapshot) throw new Error("Inventario informado nao encontrado.");
  const allowedStatuses = new Set(["ACTIVE", "APPROVED", "APROVADO", "FECHADO", "CLOSED"]);
  if (!allowedStatuses.has(String(snapshot.status ?? "").toUpperCase())) {
    throw new Error("Para fechar o CMV deste periodo, e necessario usar inventario ativo, aprovado ou fechado.");
  }
  return snapshot;
}

async function ensureSnapshotMatchesDate(snapshotId: string, expectedDate: Date, label: string) {
  const snapshot = await getSnapshotOrThrow(snapshotId);
  if (formatDateKey(snapshot.countDate) !== formatDateKey(expectedDate)) {
    throw new Error(`O inventario ${label} precisa ser da data ${toDateKey(expectedDate)}.`);
  }
  return snapshot;
}

async function assertSnapshotChronology(initialSnapshotId: string, finalSnapshotId: string) {
  const [initialSnapshot, finalSnapshot] = await Promise.all([
    getSnapshotOrThrow(initialSnapshotId),
    getSnapshotOrThrow(finalSnapshotId)
  ]);
  if (initialSnapshot.countDate.getTime() > finalSnapshot.countDate.getTime()) {
    throw new Error(
      `Periodo inconsistente: a data do inventario inicial (${toDateKey(initialSnapshot.countDate)}) ` +
      `esta posterior a data do inventario final (${toDateKey(finalSnapshot.countDate)}). Revise as bases antes de fechar o CMV.`
    );
  }
}

async function purchaseTotals(startDate: Date, endDate: Date, mode: CmvVisionKey) {
  // CMV v2: filtra por purchaseDate (data real da compra), não por competência do mês.
  // Ver docs/arquitetura-cmv-dre-v2.md.
  return getCmvPurchaseTotalsByPurchaseDateRange(addDays(startDate, 1), endDate, mode);
}

async function revenueTotals(startDate: Date, endDate: Date) {
  const { start, end } = periodRange(addDays(startDate, 1), endDate);
  const [row] = await prisma.$queryRaw<Array<RevenueRow>>`
    SELECT COALESCE(SUM("grossAmount"), 0) AS "grossAmount",
           COALESCE(SUM("serviceAmount"), 0) AS "serviceAmount",
           COALESCE(SUM("netAmount"), 0) AS "netAmount",
           COUNT(DISTINCT DATE("date" AT TIME ZONE 'UTC')) AS "daysCount"
    FROM "RevenueEntry"
    WHERE "status" <> 'CANCELLED'
      AND "date" >= CAST(${start} AS timestamp)
      AND "date" <= CAST(${end} AS timestamp)
  `;
  return {
    gross: toNumber(row?.grossAmount),
    service: toNumber(row?.serviceAmount),
    net: toNumber(row?.netAmount),
    daysCount: toNumber(row?.daysCount)
  };
}

async function inventoryTotal(snapshotId: string) {
  const snapshot = await getSnapshotOrThrow(snapshotId);
  return {
    value: toNumber(snapshot.totalValue),
    snapshot
  };
}

async function purchaseByCategory(startDate: Date, endDate: Date, mode: CmvVisionKey) {
  return getCmvPurchaseByCategoryByPurchaseDateRange(addDays(startDate, 1), endDate, mode);
}

async function purchaseBySupplier(startDate: Date, endDate: Date, mode: CmvVisionKey) {
  return getCmvPurchaseBySupplierByPurchaseDateRange(addDays(startDate, 1), endDate, mode);
}

async function revenueByChannel(startDate: Date, endDate: Date) {
  const { start, end } = periodRange(addDays(startDate, 1), endDate);
  const rows = await prisma.$queryRaw<Array<ChannelBreakdownRow>>`
    SELECT
      "channel",
      COALESCE(SUM("grossAmount"), 0) AS "grossAmount",
      COALESCE(SUM("netAmount"), 0) AS "netAmount",
      COUNT(*) AS "count"
    FROM "RevenueEntry"
    WHERE "status" <> 'CANCELLED'
      AND "date" >= CAST(${start} AS timestamp)
      AND "date" <= CAST(${end} AS timestamp)
    GROUP BY "channel"
    ORDER BY COALESCE(SUM("netAmount"), 0) DESC
    LIMIT 20
  `;
  return rows.map((row) => ({
    channel: String(row.channel ?? "Outros"),
    grossAmount: toNumber(row.grossAmount),
    netAmount: toNumber(row.netAmount),
    count: toNumber(row.count)
  }));
}

async function computePeriod(startDate: Date, endDate: Date, initialSnapshotId: string, finalSnapshotId: string): Promise<CmvComputation> {
  const [initialSnapshot, finalSnapshot, revenue, channels, accountingTotals, accountingCategories, accountingSuppliers, managerialTotals, managerialCategories, managerialSuppliers] = await Promise.all([
    inventoryTotal(initialSnapshotId),
    inventoryTotal(finalSnapshotId),
    revenueTotals(startDate, endDate),
    revenueByChannel(startDate, endDate),
    purchaseTotals(startDate, endDate, "accounting"),
    purchaseByCategory(startDate, endDate, "accounting"),
    purchaseBySupplier(startDate, endDate, "accounting"),
    purchaseTotals(startDate, endDate, "managerial"),
    purchaseByCategory(startDate, endDate, "managerial"),
    purchaseBySupplier(startDate, endDate, "managerial"),
  ]);

  function buildVision(mode: CmvVisionKey, purchasesTotal: Awaited<ReturnType<typeof purchaseTotals>>, categories: Awaited<ReturnType<typeof purchaseByCategory>>, suppliers: Awaited<ReturnType<typeof purchaseBySupplier>>): CmvVisionComputation {
    const cmvReal = initialSnapshot.value + purchasesTotal.total - finalSnapshot.value;
    const cmvPercentual = revenue.net > 0 ? cmvReal / revenue.net : null;
    const margemBruta = revenue.net - cmvReal;
    return {
      key: mode,
      label: CMV_VIEW_LABELS[mode],
      comprasTotal: purchasesTotal.total,
      purchasesCount: purchasesTotal.count,
      faturamentoTotal: revenue.net,
      estoqueInicialTotal: initialSnapshot.value,
      estoqueFinalTotal: finalSnapshot.value,
      cmvReal,
      cmvPercentual,
      margemBruta,
      purchaseByCategory: categories,
      purchaseBySupplier: suppliers,
    };
  }

  const accounting = buildVision("accounting", accountingTotals, accountingCategories, accountingSuppliers);
  const managerial = buildVision("managerial", managerialTotals, managerialCategories, managerialSuppliers);

  const warnings = await buildWarnings({
    startDate,
    endDate,
    initialSnapshot: initialSnapshot.snapshot,
    finalSnapshot: finalSnapshot.snapshot,
    channels,
  });

  return {
    accounting,
    managerial,
    faturamentoTotal: revenue.net,
    revenueGrossTotal: revenue.gross,
    revenueServiceTotal: revenue.service,
    revenueNetTotal: revenue.net,
    revenueDaysCount: revenue.daysCount,
    revenueByChannel: channels,
    warnings
  };
}

async function buildWarnings(input: {
  startDate: Date;
  endDate: Date;
  initialSnapshot: { countDate: Date | string };
  finalSnapshot: { countDate: Date | string };
  channels: CmvPeriodDetail["revenueByChannel"];
}): Promise<CmvWarning[]> {
  const warnings: CmvWarning[] = [];
  const { startDate, endDate, initialSnapshot, finalSnapshot, channels } = input;

  // 1. Cruzamento de fronteira de mês
  if (startDate.getFullYear() !== endDate.getFullYear() || startDate.getMonth() !== endDate.getMonth()) {
    const monthLabel = (d: Date) => `${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
    warnings.push({
      code: "PERIOD_CROSSES_MONTHS",
      severity: "info",
      message: `Este ciclo atravessa dois meses (${monthLabel(startDate)} e ${monthLabel(endDate)}). Para o DRE, o CMV será rateado por dias corridos.`,
      detail: { startMonth: monthLabel(startDate), endMonth: monthLabel(endDate) }
    });
  }

  // 2. Snapshot inicial com data anterior ao início declarado do período
  const initialCountDate = initialSnapshot.countDate instanceof Date ? initialSnapshot.countDate : new Date(initialSnapshot.countDate);
  const diffDaysInitial = Math.floor((startDate.getTime() - initialCountDate.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDaysInitial >= 2) {
    warnings.push({
      code: "SNAPSHOT_DATE_MISMATCH",
      severity: "warning",
      message: `O inventário inicial foi contado em ${toBrDate(initialCountDate)}, ${diffDaysInitial} dias antes da data inicial declarada do período (${toBrDate(startDate)}). Compras e faturamento entre essas datas não entram no CMV — pode gerar distorção.`,
      detail: { snapshotDate: toDateKey(initialCountDate), startDate: toDateKey(startDate), gapDays: diffDaysInitial }
    });
  }

  // 3. Canais de delivery zerados com credencial ativa em PRODUCTION
  const [ifoodCred] = await prisma.$queryRaw<Array<{ active: boolean; environment: string }>>`
    SELECT active, environment FROM "IfoodCredential" WHERE active = true LIMIT 1
  `;
  if (ifoodCred && String(ifoodCred.environment).toUpperCase() === "PRODUCTION") {
    const ifoodChannel = channels.find((c) => /ifood/i.test(c.channel));
    if (!ifoodChannel || ifoodChannel.count === 0) {
      warnings.push({
        code: "IFOOD_ZERO_WITH_ACTIVE_CREDENTIAL",
        severity: "warning",
        message: `Credencial iFood ativa em produção, mas nenhuma venda foi registrada neste período. Verifique se a sincronização está funcionando antes de fechar.`,
      });
    }
  }

  const [nnCred] = await prisma.$queryRaw<Array<{ active: boolean; environment: string }>>`
    SELECT active, environment FROM "NoventaNoveCredential" WHERE active = true LIMIT 1
  `;
  if (nnCred && String(nnCred.environment).toUpperCase() === "PRODUCTION") {
    const nnChannel = channels.find((c) => /99|noventa/i.test(c.channel));
    if (!nnChannel || nnChannel.count === 0) {
      warnings.push({
        code: "NOVENTA_NOVE_ZERO_WITH_ACTIVE_CREDENTIAL",
        severity: "warning",
        message: `Credencial 99 Food ativa em produção, mas nenhuma venda foi registrada neste período. Verifique se a sincronização está funcionando antes de fechar.`,
      });
    }
  }

  return warnings;
}

function mapRow(row: CmvPeriodRow): CmvPeriodSummary {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    dataInicial: toDateKey(toLocalDate(row.dataInicial)),
    dataFinal: toDateKey(toLocalDate(row.dataFinal)),
    estoqueInicialSnapshotId: row.estoqueInicialSnapshotId,
    estoqueFinalSnapshotId: row.estoqueFinalSnapshotId,
    estoqueInicialSessionId: row.estoqueInicialSessionId,
    estoqueFinalSessionId: row.estoqueFinalSessionId,
    estoqueInicialSnapshotData: row.estoqueInicialSnapshotData ? toDateKey(toLocalDate(row.estoqueInicialSnapshotData)) : null,
    estoqueFinalSnapshotData: row.estoqueFinalSnapshotData ? toDateKey(toLocalDate(row.estoqueFinalSnapshotData)) : null,
    estoqueInicialSessionCode: row.estoqueInicialSessionCode,
    estoqueFinalSessionCode: row.estoqueFinalSessionCode,
    comprasTotal: toNumber(row.comprasTotal),
    faturamentoTotal: toNumber(row.faturamentoTotal),
    estoqueInicialTotal: toNumber(row.estoqueInicialTotal),
    estoqueFinalTotal: toNumber(row.estoqueFinalTotal),
    cmvReal: toNumber(row.cmvReal),
    cmvPercentual: row.cmvPercentual == null ? null : toNumber(row.cmvPercentual),
    margemBruta: row.margemBruta == null ? null : toNumber(row.margemBruta),
    status: row.status,
    fechadoPor: row.fechadoPor,
    fechadoPorNome: row.fechadoPorNome,
    fechadoEm: row.fechadoEm ? toLocalDate(row.fechadoEm).toISOString() : null,
    reabertoPor: row.reabertoPor,
    reabertoPorNome: row.reabertoPorNome,
    reabertoEm: row.reabertoEm ? toLocalDate(row.reabertoEm).toISOString() : null,
    motivoReabertura: row.motivoReabertura,
    observacoes: row.observacoes,
    createdAt: toLocalDate(row.createdAt).toISOString(),
    updatedAt: toLocalDate(row.updatedAt).toISOString(),
    views: {
      accounting: {
        key: "accounting",
        label: CMV_VIEW_LABELS.accounting,
        comprasTotal: 0,
        purchasesCount: 0,
        faturamentoTotal: 0,
        estoqueInicialTotal: 0,
        estoqueFinalTotal: 0,
        cmvReal: 0,
        cmvPercentual: null,
        margemBruta: null,
      },
      managerial: {
        key: "managerial",
        label: CMV_VIEW_LABELS.managerial,
        comprasTotal: 0,
        purchasesCount: 0,
        faturamentoTotal: 0,
        estoqueInicialTotal: 0,
        estoqueFinalTotal: 0,
        cmvReal: 0,
        cmvPercentual: null,
        margemBruta: null,
      },
    }
  };
}

function applyComputation(period: CmvPeriodSummary, computation: CmvComputation): CmvPeriodSummary {
  return {
    ...period,
    comprasTotal: computation.accounting.comprasTotal,
    faturamentoTotal: computation.faturamentoTotal,
    estoqueInicialTotal: computation.accounting.estoqueInicialTotal,
    estoqueFinalTotal: computation.accounting.estoqueFinalTotal,
    cmvReal: computation.accounting.cmvReal,
    cmvPercentual: computation.accounting.cmvPercentual,
    margemBruta: computation.accounting.margemBruta,
    views: {
      accounting: computation.accounting,
      managerial: computation.managerial,
    }
  };
}

async function loadPeriodRow(id: string) {
  const [row] = await prisma.$queryRaw<Array<CmvPeriodRow>>`
    SELECT
      p.*,
      u1."name" AS "fechadoPorNome",
      u2."name" AS "reabertoPorNome",
      i."countDate" AS "estoqueInicialSnapshotData",
      f."countDate" AS "estoqueFinalSnapshotData",
      si."code" AS "estoqueInicialSessionCode",
      sf."code" AS "estoqueFinalSessionCode"
    FROM "CmvPeriod" p
    LEFT JOIN "User" u1 ON u1."id" = p."fechadoPor"
    LEFT JOIN "User" u2 ON u2."id" = p."reabertoPor"
    LEFT JOIN "InventorySnapshot" i ON i."id" = p."estoqueInicialSnapshotId"
    LEFT JOIN "InventorySnapshot" f ON f."id" = p."estoqueFinalSnapshotId"
    LEFT JOIN "StockCountSession" si ON si."id" = p."estoqueInicialSessionId"
    LEFT JOIN "StockCountSession" sf ON sf."id" = p."estoqueFinalSessionId"
    WHERE p."id" = ${id}
    LIMIT 1
  `;
  if (!row) throw new Error("Apuracao de CMV nao encontrada.");
  return row;
}

async function nextCmvPeriodCode(startDate: Date) {
  const year = startDate.getFullYear();
  const [row] = await prisma.$queryRaw<Array<{ nextSequence: bigint | number | null }>>`
    SELECT COALESCE(MAX(SUBSTRING("code" FROM ${`^CMV-${year}-(\\d+)$`})::int), 0) + 1 AS "nextSequence"
    FROM "CmvPeriod"
    WHERE "code" LIKE ${`CMV-${year}-%`}
  `;
  return `CMV-${year}-${String(Number(row?.nextSequence ?? 1)).padStart(4, "0")}`;
}

async function findPeriodsByDateRange(startDate: Date, endDate: Date, excludeId?: string | null) {
  const startKey = formatDateKey(startDate) ?? toDateKey(startDate);
  const endKey = formatDateKey(endDate) ?? toDateKey(endDate);
  return prisma.$queryRaw<Array<{ id: string; status: CmvPeriodStatus; createdAt: Date }>>`
    SELECT "id", "status"::text AS "status", "createdAt"
    FROM "CmvPeriod"
    WHERE DATE("dataInicial") = CAST(${startKey} AS date)
      AND DATE("dataFinal") = CAST(${endKey} AS date)
      ${excludeId ? Prisma.sql`AND "id" <> ${excludeId}` : Prisma.empty}
    ORDER BY "createdAt" DESC
  `;
}

async function latestPreviousPeriod(startDate: Date, excludeId?: string | null) {
  const startKey = formatDateKey(startDate) ?? toDateKey(startDate);
  const [row] = await prisma.$queryRaw<Array<{
    id: string;
    dataFinal: Date;
    estoqueFinalSnapshotId: string | null;
    estoqueFinalSessionId: string | null;
  }>>`
    SELECT "id", "dataFinal", "estoqueFinalSnapshotId", "estoqueFinalSessionId"
    FROM "CmvPeriod"
    WHERE DATE("dataFinal") <= CAST(${startKey} AS date)
      ${excludeId ? Prisma.sql`AND "id" <> ${excludeId}` : Prisma.empty}
    ORDER BY "dataFinal" DESC, "createdAt" DESC
    LIMIT 1
  `;
  return row ?? null;
}

async function validateNoDuplicatePeriod(input: CmvPeriodInput) {
  const duplicates = await findPeriodsByDateRange(input.dataInicial, input.dataFinal, input.id);
  if (duplicates.length > 1) {
    throw new Error("Existem apuracoes duplicadas para este periodo. Remova a duplicada antes de salvar.");
  }
  if (duplicates.length === 1) {
    if (!input.id && duplicates[0].status === "OPEN") return duplicates[0].id;
    throw new Error("Ja existe apuracao cadastrada para este periodo. Abra a apuracao existente para editar.");
  }
  return input.id ?? null;
}

async function validatePeriodContinuity(input: CmvPeriodInput) {
  const previous = await latestPreviousPeriod(input.dataInicial, input.id);
  if (!previous) return;

  const expectedStart = toDateKey(previous.dataFinal);
  const actualStart = toDateKey(input.dataInicial);

  // Session-aware continuity: prefer session comparison when both sides have sessions.
  // Falls back to snapshot comparison for legacy periods without session IDs.
  let breaksContinuity: boolean;
  if (previous.estoqueFinalSessionId && input.estoqueInicialSessionId) {
    // Both session-based: compare sessions directly
    breaksContinuity = actualStart !== expectedStart || input.estoqueInicialSessionId !== previous.estoqueFinalSessionId;
  } else if (previous.estoqueFinalSessionId && !input.estoqueInicialSessionId && input.estoqueInicialSnapshotId) {
    // Previous has session, new has snapshot: compare the new snapshot against the
    // snapshot that the previous session is linked to
    const [prevSessionSnap] = await prisma.$queryRaw<Array<{ linkedSnapshotId: string | null }>>`
      SELECT "linkedSnapshotId" FROM "StockCountSession" WHERE "id" = ${previous.estoqueFinalSessionId} LIMIT 1
    `;
    const expectedSnap = prevSessionSnap?.linkedSnapshotId ?? previous.estoqueFinalSnapshotId ?? "";
    breaksContinuity = actualStart !== expectedStart || input.estoqueInicialSnapshotId !== expectedSnap;
  } else {
    // Legacy fallback: compare snapshot IDs
    const expectedSnapshot = previous.estoqueFinalSnapshotId ?? "";
    breaksContinuity = actualStart !== expectedStart || input.estoqueInicialSnapshotId !== expectedSnapshot;
  }

  if (!breaksContinuity) return;

  if (input.userRole === "ADMIN") {
    if (!input.continuityOverrideReason?.trim()) {
      throw new Error("Motivo obrigatorio para alterar a continuidade da apuracao.");
    }
    return;
  }

  throw new Error(`A proxima apuracao deve iniciar em ${expectedStart}, mesma data do inventario final da apuracao anterior. Os movimentos considerados ficam entre as contagens, com o inventario inicial herdado automaticamente do fechamento anterior.`);
}

async function persistPeriod(input: CmvPeriodInput, status: CmvPeriodStatus, closedFields?: { fechadoPor?: string | null; fechadoEm?: Date | null }) {
  const computation = await computePeriod(input.dataInicial, input.dataFinal, input.estoqueInicialSnapshotId, input.estoqueFinalSnapshotId);
  const accounting = computation.accounting;
  const id = input.id ?? crypto.randomUUID();
  const current = input.id ? await loadPeriodRow(input.id).catch(() => null) : null;
  const code = current?.code ?? await nextCmvPeriodCode(input.dataInicial);
  const name = input.name.trim() || labelPeriod(input.dataInicial, input.dataFinal);
  const inicialSessionId = input.estoqueInicialSessionId ?? null;
  const finalSessionId = input.estoqueFinalSessionId ?? null;

  await prisma.$executeRaw`
    INSERT INTO "CmvPeriod" (
      "id", "code", "name", "dataInicial", "dataFinal",
      "estoqueInicialSnapshotId", "estoqueFinalSnapshotId",
      "estoqueInicialSessionId", "estoqueFinalSessionId",
      "comprasTotal", "faturamentoTotal", "estoqueInicialTotal", "estoqueFinalTotal", "cmvReal", "cmvPercentual",
      "margemBruta", "status", "fechadoPor", "fechadoEm", "observacoes", "updatedAt"
    )
    VALUES (
      ${id}, ${code}, ${name}, ${input.dataInicial}, ${input.dataFinal},
      ${input.estoqueInicialSnapshotId}, ${input.estoqueFinalSnapshotId},
      ${inicialSessionId}, ${finalSessionId},
      ${accounting.comprasTotal},
      ${computation.faturamentoTotal}, ${accounting.estoqueInicialTotal}, ${accounting.estoqueFinalTotal},
      ${accounting.cmvReal}, ${accounting.cmvPercentual}, ${accounting.margemBruta}, CAST(${status} AS "CmvPeriodStatus"),
      ${closedFields?.fechadoPor ?? null}, ${closedFields?.fechadoEm ?? null}, ${input.observacoes ?? null}, CURRENT_TIMESTAMP
    )
    ON CONFLICT ("id") DO UPDATE SET
      "code" = COALESCE("CmvPeriod"."code", EXCLUDED."code"),
      "name" = EXCLUDED."name",
      "dataInicial" = EXCLUDED."dataInicial",
      "dataFinal" = EXCLUDED."dataFinal",
      "estoqueInicialSnapshotId" = EXCLUDED."estoqueInicialSnapshotId",
      "estoqueFinalSnapshotId" = EXCLUDED."estoqueFinalSnapshotId",
      "estoqueInicialSessionId" = EXCLUDED."estoqueInicialSessionId",
      "estoqueFinalSessionId" = EXCLUDED."estoqueFinalSessionId",
      "comprasTotal" = EXCLUDED."comprasTotal",
      "faturamentoTotal" = EXCLUDED."faturamentoTotal",
      "estoqueInicialTotal" = EXCLUDED."estoqueInicialTotal",
      "estoqueFinalTotal" = EXCLUDED."estoqueFinalTotal",
      "cmvReal" = EXCLUDED."cmvReal",
      "cmvPercentual" = EXCLUDED."cmvPercentual",
      "margemBruta" = EXCLUDED."margemBruta",
      "status" = EXCLUDED."status",
      "fechadoPor" = EXCLUDED."fechadoPor",
      "fechadoEm" = EXCLUDED."fechadoEm",
      "observacoes" = EXCLUDED."observacoes",
      "updatedAt" = CURRENT_TIMESTAMP
  `;
  return loadPeriodRow(id);
}

// ─── Session → Snapshot bridge ────────────────────────────────────────────────

export async function ensureSnapshotForSession(
  sessionId: string,
  snapshotType: "INVENTARIO_INICIAL" | "INVENTARIO_FINAL"
): Promise<string> {
  // 1. Load and validate session
  const [session] = await prisma.$queryRaw<Array<StockCountSessionBaseRow>>`
    SELECT "id", "code", "type", "status", "source", "referenceDate", "isMonthEnd",
           "periodMonth", "periodYear", "linkedSnapshotId", "generatedInventoryId"
    FROM "StockCountSession"
    WHERE "id" = ${sessionId}
    LIMIT 1
  `;
  if (!session) throw new Error(`Contagem nao encontrada: ${sessionId}`);
  if (session.status !== "CONCLUIDA") {
    throw new Error(`Contagem ${session.code} nao esta concluida (status: ${session.status}). Apenas contagens concluidas podem ser usadas como inventario.`);
  }
  if (session.type === "RECONTAGEM") {
    throw new Error(`Contagem ${session.code} e uma recontagem de poucos itens e nao pode ser base do CMV.`);
  }
  if (session.type === "SETORIAL" && session.generatedInventoryId != null) {
    throw new Error(`Contagem ${session.code} e setorial e ja foi consolidada em inventario final unificado. Selecione a contagem consolidada correspondente para apuracao do CMV.`);
  }

  // 2. If already has a valid linked snapshot → reuse (idempotency)
  if (session.linkedSnapshotId) {
    const [existing] = await prisma.$queryRaw<Array<{ id: string; status: string }>>`
      SELECT "id", "status" FROM "InventorySnapshot"
      WHERE "id" = ${session.linkedSnapshotId}
      LIMIT 1
    `;
    if (existing && !["CANCELLED", "CANCELADO"].includes(String(existing.status).toUpperCase())) {
      return existing.id;
    }
  }

  // 3. Validate that session has items
  const [itemCount] = await prisma.$queryRaw<Array<{ cnt: bigint | number }>>`
    SELECT COUNT(*) AS cnt FROM "StockCountSessionItem"
    WHERE "stockCountSessionId" = ${sessionId}
  `;
  if (toNumber(itemCount?.cnt) === 0) {
    throw new Error(`Contagem ${session.code} nao possui itens. Nao e possivel gerar inventario a partir de uma contagem vazia.`);
  }

  // 3b. Para contagens de fechamento (isMonthEnd), exigir cobertura 100% dos produtos controlados.
  // Contagens setoriais avulsas são intencionalmente parciais — não aplicar o bloqueio.
  if (session.isMonthEnd || session.type === "GERAL") {
    const [{ missing }] = await prisma.$queryRaw<Array<{ missing: number }>>`
      SELECT COUNT(*)::int AS "missing"
      FROM "Product"
      WHERE "isActive" = true AND "controlsStock" = true
        AND "id" NOT IN (
          SELECT "productId" FROM "StockCountSessionItem"
          WHERE "stockCountSessionId" = ${sessionId} AND "productId" IS NOT NULL
        )
    `;
    if (missing > 0) {
      throw new Error(
        `Base de estoque incompleta (${session.code}): existem ${missing} produto(s) ativo(s) com controlsStock=true sem informacao de contagem. ` +
        `Corrija o inventario antes de usar como base do CMV Real.`
      );
    }
  }

  // 4. Load items with last-purchase unit cost for each product
  const items = await prisma.$queryRaw<Array<SessionItemRow>>`
    SELECT
      i."productId",
      i."productCodeSnapshot",
      i."productNameSnapshot",
      i."sectorSnapshot",
      i."categorySnapshot",
      i."subcategorySnapshot",
      i."unitSnapshot",
      i."countedQuantity",
      (
        SELECT pi."unitPrice"
        FROM "PurchaseItem" pi
        JOIN "Purchase" p ON p."id" = pi."purchaseId"
        WHERE pi."productId" = i."productId"
          AND p."status" <> 'CANCELLED'
        ORDER BY p."purchaseDate" DESC
        LIMIT 1
      ) AS "unitCost"
    FROM "StockCountSessionItem" i
    WHERE i."stockCountSessionId" = ${sessionId}
    ORDER BY i."productNameSnapshot"
  `;

  // 5. Calculate totalValue (items without pricing contribute 0 — honest about gaps)
  let totalValue = 0;
  for (const item of items) {
    const qty = toNumber(item.countedQuantity);
    const cost = toNumber(item.unitCost);
    totalValue += Math.round(qty * cost * 100) / 100;
  }

  // 6. Determine snapshot source
  const snapshotSource = session.source === "IMPORTACAO_PLANILHA" ? "IMPORTACAO_PLANILHA" : "SISTEMA";
  const competenceYear = session.periodYear ?? new Date(session.referenceDate).getFullYear();
  const competenceMonth = session.periodMonth ?? (new Date(session.referenceDate).getMonth() + 1);

  // 7-9 em UMA transacao. Antes eram tres escritas soltas com prisma.$executeRaw,
  // e duas falhas parciais eram possiveis:
  //
  //   - o laco de itens morre no meio (651 INSERTs sequenciais contra Postgres
  //     remoto): sobra um snapshot cujo cabecalho declara todos os itens e o valor
  //     total, com so parte das linhas gravadas. Pareceria integro e subestimaria
  //     o CMV;
  //   - o passo 9 falha: a sessao nao fica ligada ao snapshot, e como esse link e
  //     a chave de idempotencia, a proxima tentativa criaria um SEGUNDO inventario
  //     para a mesma contagem.
  //
  // Conferido em 09/2026 que nenhuma das duas aconteceu ainda (os 8 snapshots tem
  // totalValue igual a soma dos itens), mas a forma e a que uma hora estoura.
  // timeout de 120s pelo volume: o maior inventario ate agora tem 794 itens.
  const snapshotId = crypto.randomUUID();
  await prisma.$transaction(async (tx) => {
  await tx.$executeRaw`
    INSERT INTO "InventorySnapshot" (
      "id", "competenceYear", "competenceMonth", "type", "countDate",
      "status", "totalItems", "totalValue", "source", "updatedAt"
    )
    VALUES (
      ${snapshotId}, ${competenceYear}, ${competenceMonth},
      CAST(${snapshotType} AS "InventorySnapshotType"),
      ${new Date(session.referenceDate)},
      'ACTIVE', ${items.length}, ${totalValue}, ${snapshotSource}, CURRENT_TIMESTAMP
    )
  `;

  // 8. Create InventorySnapshotItems
  for (const item of items) {
    const qty = toNumber(item.countedQuantity);
    const cost = toNumber(item.unitCost);
    const totalCost = Math.round(qty * cost * 100) / 100;
    const itemId = crypto.randomUUID();
    await tx.$executeRaw`
      INSERT INTO "InventorySnapshotItem" (
        "id", "snapshotId", "productId", "productCode", "productName",
        "sectorName", "categoryName", "subcategoryName", "unit",
        "quantity", "unitCost", "totalCost", "resolutionStatus", "createdAt"
      )
      VALUES (
        ${itemId}, ${snapshotId},
        ${item.productId ?? null},
        ${item.productCodeSnapshot ?? null},
        ${item.productNameSnapshot},
        ${item.sectorSnapshot ?? null},
        ${item.categorySnapshot ?? null},
        ${item.subcategorySnapshot ?? null},
        ${item.unitSnapshot ?? null},
        ${qty},
        ${cost > 0 ? cost : null},
        ${totalCost > 0 ? totalCost : null},
        'MATCHED', CURRENT_TIMESTAMP
      )
    `;
  }

  // 9. Link snapshot back to session (idempotency key for future calls)
  //
  // Este UPDATE condicional tambem e a GUARDA DE CONCORRENCIA. A verificacao de
  // idempotencia la no passo 2 le a sessao e decide; entre ler e gravar existe uma
  // janela em que dois cliques simultaneos passam os dois. Ambos criariam snapshot,
  // e so um conseguiria ligar — o outro ficaria orfao e ACTIVE, entrando no CMV como
  // inventario duplicado. Nao ha indice unico que impeca: (competencia, tipo) aceita
  // varias linhas, distinguidas por status.
  //
  // Se o UPDATE nao afetou linha nenhuma, alguem ligou primeiro: aborta e a transacao
  // inteira (snapshot + itens, do passo 7 ao 9) some junto. Quem perdeu a corrida
  // recebe erro e, ao repetir, cai no reaproveitamento do passo 2.
  const ligou = await tx.$executeRaw`
    UPDATE "StockCountSession"
    SET "linkedSnapshotId" = ${snapshotId}, "updatedAt" = CURRENT_TIMESTAMP
    WHERE "id" = ${sessionId}
      AND ("linkedSnapshotId" IS NULL OR "linkedSnapshotId" = '')
  `;
  if (ligou === 0) {
    throw new Error(
      "Esta contagem ja gerou inventario em outra execucao simultanea. Recarregue a tela: o inventario existente sera reaproveitado."
    );
  }
  }, { maxWait: 15000, timeout: 120000 });

  return snapshotId;
}

export async function listCmvSessions(): Promise<CmvSessionOption[]> {
  const rows = await prisma.$queryRaw<Array<SessionRow>>`
    SELECT
      s."id"                  AS "sessionId",
      s."code",
      s."type",
      s."source",
      s."referenceDate",
      s."periodMonth",
      s."periodYear",
      s."isMonthEnd",
      s."notes",
      s."linkedSnapshotId",
      COUNT(i."id")           AS "totalItems",
      snap."totalValue"       AS "snapshotTotalValue"
    FROM "StockCountSession" s
    LEFT JOIN "StockCountSessionItem" i ON i."stockCountSessionId" = s."id"
    LEFT JOIN "InventorySnapshot" snap
      ON snap."id" = s."linkedSnapshotId"
      AND snap."status" NOT IN ('CANCELLED', 'CANCELADO')
    WHERE s."status" = 'CONCLUIDA'
      AND NOT (s."type" = 'SETORIAL' AND s."generatedInventoryId" IS NOT NULL)
      -- Recontagem cobre poucos itens e volta para o inventario que a pediu.
      AND s."type" <> 'RECONTAGEM'
    GROUP BY s."id", snap."totalValue"
    ORDER BY s."referenceDate" DESC
  `;
  return rows.map((row) => ({
    sessionId: row.sessionId,
    code: row.code,
    type: row.type,
    source: row.source,
    referenceDate: toDateKey(toLocalDate(row.referenceDate)),
    periodMonth: row.periodMonth,
    periodYear: row.periodYear,
    isMonthEnd: row.isMonthEnd,
    totalItems: toNumber(row.totalItems),
    linkedSnapshotId: row.linkedSnapshotId,
    snapshotTotalValue: row.snapshotTotalValue != null ? toNumber(row.snapshotTotalValue) : null,
    notes: row.notes
  }));
}

// ──────────────────────────────────────────────────────────────────────────────

export type StockBase = {
  id: string;
  sourceType: "SESSION" | "SNAPSHOT";
  code: string;
  label: string;
  inventoryType: string;
  totalItems: number;
  origin: "MANUAL" | "SISTEMA" | "PLANILHA";
  date: string;
  snapshotId: string | null;
  status: string;
  competenceYear: number | null;
  competenceMonth: number | null;
  displayLabel: string;
  isMonthEnd: boolean;
  snapshotTotal: number | null;
  originalFileName: string | null;
};

type SnapshotBaseRow = {
  id: string;
  type: string;
  originalFileName: string | null;
  source: string;
  countDate: Date;
  status: string;
  totalItems: bigint | number;
  totalValue: Prisma.Decimal | null;
  competenceYear: number;
  competenceMonth: number;
  linkedSessionId: string | null;
};

export async function listCmvBases(): Promise<StockBase[]> {
  const [sessionRows, snapshotRows] = await Promise.all([
    prisma.$queryRaw<Array<SessionRow>>`
      SELECT
        s."id"                  AS "sessionId",
        s."code",
        s."type",
        s."source",
        s."referenceDate",
        s."periodMonth",
        s."periodYear",
        s."isMonthEnd",
        s."notes",
        s."linkedSnapshotId",
        COUNT(i."id")           AS "totalItems",
        snap."totalValue"       AS "snapshotTotalValue"
      FROM "StockCountSession" s
      LEFT JOIN "StockCountSessionItem" i ON i."stockCountSessionId" = s."id"
      LEFT JOIN "InventorySnapshot" snap
        ON snap."id" = s."linkedSnapshotId"
        AND snap."status" NOT IN ('CANCELLED', 'CANCELADO')
      WHERE s."status" = 'CONCLUIDA'
        AND NOT (s."type" = 'SETORIAL' AND s."generatedInventoryId" IS NOT NULL)
      -- Recontagem cobre poucos itens e volta para o inventario que a pediu.
      AND s."type" <> 'RECONTAGEM'
      GROUP BY s."id", snap."totalValue"
      ORDER BY s."referenceDate" DESC
    `,
    prisma.$queryRaw<Array<SnapshotBaseRow>>`
      SELECT
        snap."id",
        snap."type",
        snap."originalFileName",
        snap."source",
        snap."countDate",
        snap."status",
        snap."totalItems",
        snap."totalValue",
        snap."competenceYear",
        snap."competenceMonth",
        sess."id" AS "linkedSessionId"
      FROM "InventorySnapshot" snap
      LEFT JOIN "StockCountSession" sess ON sess."linkedSnapshotId" = snap."id"
      WHERE snap."type" IN ('INVENTARIO_INICIAL', 'INVENTARIO_FINAL')
        AND snap."status" NOT IN ('CANCELLED', 'CANCELADO')
        AND sess."id" IS NULL
      ORDER BY snap."countDate" DESC
    `
  ]);

  const PT_MONTHS = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
  const shortMonthPt = (month: number, year: number) =>
    `${PT_MONTHS[month - 1] ?? String(month)}/${year}`;

  const sessionBases: StockBase[] = sessionRows.map((row) => {
    const month = row.periodMonth;
    const year = row.periodYear;
    const typeLabel =
      row.type === "GERAL" ? "Contagem geral"
      : row.type === "SETORIAL" ? "Contagem setorial"
      : row.type === "IMPORTACAO_PLANILHA" ? "Planilha importada"
      : row.type === "COMPLETO" ? "Contagem completa"
      : row.type;
    const parts: string[] = [row.code];
    if (month != null && year != null) parts.push(shortMonthPt(month, year));
    parts.push(typeLabel);
    parts.push(`${toNumber(row.totalItems)} itens`);
    const origin: "MANUAL" | "SISTEMA" | "PLANILHA" =
      row.source === "SISTEMA" ? "SISTEMA" : row.source === "PLANILHA" ? "PLANILHA" : "MANUAL";
    return {
      id: row.sessionId,
      sourceType: "SESSION",
      code: row.code,
      label: row.code,
      inventoryType: row.type,
      totalItems: toNumber(row.totalItems),
      origin,
      date: toDateKey(toLocalDate(row.referenceDate)),
      snapshotId: row.linkedSnapshotId,
      status: "CONCLUIDA",
      competenceYear: row.periodYear,
      competenceMonth: row.periodMonth,
      displayLabel: parts.join(" — "),
      isMonthEnd: row.isMonthEnd,
      snapshotTotal: row.snapshotTotalValue != null ? toNumber(row.snapshotTotalValue) : null,
      originalFileName: null,
    };
  });

  const snapshotBases: StockBase[] = snapshotRows.map((row) => {
    const typeLabel = row.type === "INVENTARIO_FINAL" ? "Inventário final" : "Inventário inicial";
    const origin: "MANUAL" | "SISTEMA" | "PLANILHA" =
      row.source === "SISTEMA" ? "SISTEMA" : row.source === "PLANILHA" ? "PLANILHA" : "MANUAL";
    const originLabel = origin === "SISTEMA" ? "Sistema" : origin === "PLANILHA" ? "Planilha" : "Manual";
    const monthLabel = shortMonthPt(row.competenceMonth, row.competenceYear);
    const name = row.originalFileName ?? row.id.slice(0, 8);
    const parts = [monthLabel, typeLabel, `${toNumber(row.totalItems)} itens`, originLabel];
    return {
      id: row.id,
      sourceType: "SNAPSHOT",
      code: name,
      label: name,
      inventoryType: row.type,
      totalItems: toNumber(row.totalItems),
      origin,
      date: toDateKey(toLocalDate(row.countDate)),
      snapshotId: row.id,
      status: row.status,
      competenceYear: row.competenceYear,
      competenceMonth: row.competenceMonth,
      displayLabel: parts.join(" — "),
      isMonthEnd: false,
      snapshotTotal: row.totalValue != null ? toNumber(row.totalValue) : null,
      originalFileName: row.originalFileName ?? null,
    };
  });

  return [...sessionBases, ...snapshotBases];
}

// ──────────────────────────────────────────────────────────────────────────────

export async function getCmvRealSuggestions() {
  const [lastPeriodRows, latestPeriodRows] = await Promise.all([
    prisma.$queryRaw<Array<{
      id: string;
      dataFinal: Date;
      estoqueFinalSnapshotId: string | null;
      estoqueFinalSessionId: string | null;
    }>>`
      SELECT "id", "dataFinal", "estoqueFinalSnapshotId", "estoqueFinalSessionId"
      FROM "CmvPeriod"
      ORDER BY "dataFinal" DESC, "createdAt" DESC
      LIMIT 1
    `,
    prisma.$queryRaw<Array<{
      id: string;
      dataInicial: Date;
      dataFinal: Date;
      status: CmvPeriodStatus;
      estoqueFinalSnapshotId: string | null;
      estoqueFinalSessionId: string | null;
    }>>`
      SELECT "id", "dataInicial", "dataFinal", "status", "estoqueFinalSnapshotId", "estoqueFinalSessionId"
      FROM "CmvPeriod"
      ORDER BY "dataFinal" DESC, "createdAt" DESC
      LIMIT 1
    `
  ]);

  const lastPeriod = lastPeriodRows[0] ?? null;
  const latestPeriod = latestPeriodRows[0] ?? null;

  const suggestedStartDate = lastPeriod?.dataFinal
    ? toDateKey(lastPeriod.dataFinal)
    : toDateKey(new Date());

  // Find the session that was the final of the last period (for suggestions)
  let suggestedInitialSessionId: string | null = null;
  if (lastPeriod?.estoqueFinalSessionId) {
    suggestedInitialSessionId = lastPeriod.estoqueFinalSessionId;
  } else if (lastPeriod?.estoqueFinalSnapshotId) {
    // Legacy: try to find a session linked to the final snapshot
    const [sessionRow] = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "StockCountSession"
      WHERE "linkedSnapshotId" = ${lastPeriod.estoqueFinalSnapshotId}
      ORDER BY "createdAt" DESC
      LIMIT 1
    `;
    suggestedInitialSessionId = sessionRow?.id ?? null;
  }

  return {
    suggestedStartDate,
    suggestedInitialSnapshotId: lastPeriod?.estoqueFinalSnapshotId ?? null,
    suggestedInitialSessionId,
    continuityLocked: Boolean(lastPeriod),
    latestPeriod: latestPeriod
      ? {
          id: latestPeriod.id,
          dataInicial: toDateKey(latestPeriod.dataInicial),
          dataFinal: toDateKey(latestPeriod.dataFinal),
          status: latestPeriod.status,
          estoqueFinalSnapshotId: latestPeriod.estoqueFinalSnapshotId ?? null,
          estoqueFinalSessionId: latestPeriod.estoqueFinalSessionId ?? null
        }
      : null
  };
}

export async function listCmvPeriods() {
  const rows = await prisma.$queryRaw<Array<CmvPeriodRow>>`
    SELECT
      p.*,
      u1."name" AS "fechadoPorNome",
      u2."name" AS "reabertoPorNome",
      i."countDate" AS "estoqueInicialSnapshotData",
      f."countDate" AS "estoqueFinalSnapshotData",
      si."code" AS "estoqueInicialSessionCode",
      sf."code" AS "estoqueFinalSessionCode"
    FROM "CmvPeriod" p
    LEFT JOIN "User" u1 ON u1."id" = p."fechadoPor"
    LEFT JOIN "User" u2 ON u2."id" = p."reabertoPor"
    LEFT JOIN "InventorySnapshot" i ON i."id" = p."estoqueInicialSnapshotId"
    LEFT JOIN "InventorySnapshot" f ON f."id" = p."estoqueFinalSnapshotId"
    LEFT JOIN "StockCountSession" si ON si."id" = p."estoqueInicialSessionId"
    LEFT JOIN "StockCountSession" sf ON sf."id" = p."estoqueFinalSessionId"
    ORDER BY p."dataFinal" DESC, p."createdAt" DESC
  `;
  return Promise.all(rows.map(async (row) => {
    const period = mapRow(row);
    if (row.status === "CLOSED") return period;
    return applyComputation(
      period,
      await computePeriod(row.dataInicial, row.dataFinal, row.estoqueInicialSnapshotId ?? "", row.estoqueFinalSnapshotId ?? "")
    );
  }));
}

/**
 * O detalhe de um periodo FECHADO.
 *
 * Ate 09/2026 este caminho devolvia literais vazios: purchasesCount 0,
 * revenueDaysCount 0 e as tres composicoes como []. Congelar os TOTAIS no
 * fechamento e' correto; zerar a COMPOSICAO nao, porque composicao nao e'
 * totalizador — e' a explicacao do total. O efeito pratico era a tela (e o PDF,
 * que le este mesmo endpoint) mostrarem "Compras consideradas: 0" e "Sem dados."
 * ao lado de R$ 171 mil em compras.
 *
 * A regra agora: os cinco numeros da equacao continuam sendo os congelados, a
 * composicao vem da base de hoje, e um aviso diz quando os dois nao batem mais.
 */
async function closedPeriodDetail(row: CmvPeriodRow, period: CmvPeriodSummary): Promise<CmvPeriodDetail> {
  let computation: CmvComputation;
  try {
    computation = await computePeriod(
      row.dataInicial,
      row.dataFinal,
      row.estoqueInicialSnapshotId ?? "",
      row.estoqueFinalSnapshotId ?? ""
    );
  } catch (error) {
    // Inventario apagado, cancelado ou trocado de status derruba computePeriod.
    // Num periodo fechado isso nao pode virar 500: o operador ainda precisa ver
    // os totais congelados. Volta ao detalhe vazio de antes — mas agora dizendo
    // por que esta vazio, em vez de fingir que o periodo nao teve movimento.
    const motivo = safeErrorMessage(error, String(error));
    return {
      ...period,
      purchasesGrossTotal: period.comprasTotal,
      purchasesCount: 0,
      revenueGrossTotal: period.faturamentoTotal,
      revenueServiceTotal: 0,
      revenueNetTotal: period.faturamentoTotal,
      revenueDaysCount: 0,
      purchaseByCategory: [],
      purchaseBySupplier: [],
      revenueByChannel: [],
      viewDetails: {
        accounting: { purchasesGrossTotal: period.comprasTotal, purchasesCount: 0, purchaseByCategory: [], purchaseBySupplier: [] },
        managerial: { purchasesGrossTotal: period.comprasTotal, purchasesCount: 0, purchaseByCategory: [], purchaseBySupplier: [] },
      },
      warnings: [{
        code: "CLOSED_DETAIL_UNAVAILABLE",
        severity: "warning",
        message: `Os totais abaixo sao os congelados no fechamento, mas nao foi possivel recalcular a composicao do periodo: ${motivo}`,
        detail: { motivo }
      }]
    } satisfies CmvPeriodDetail;
  }

  const divergentes = compararTotaisCongelados(
    {
      estoqueInicialTotal: period.estoqueInicialTotal,
      comprasTotal: period.comprasTotal,
      estoqueFinalTotal: period.estoqueFinalTotal,
      cmvReal: period.cmvReal,
      faturamentoTotal: period.faturamentoTotal,
    },
    {
      estoqueInicialTotal: computation.accounting.estoqueInicialTotal,
      comprasTotal: computation.accounting.comprasTotal,
      estoqueFinalTotal: computation.accounting.estoqueFinalTotal,
      cmvReal: computation.accounting.cmvReal,
      faturamentoTotal: computation.faturamentoTotal,
    }
  );

  const warnings = [...computation.warnings];
  const divergencia = mensagemDeDivergencia(divergentes, row.fechadoEm);
  if (divergencia) {
    // Na frente dos demais: saber que os numeros sao de epocas diferentes muda
    // como se le todo o resto da tela.
    warnings.unshift({
      code: "CLOSED_TOTALS_DIVERGED",
      severity: "warning",
      message: divergencia,
      detail: { campos: divergentes }
    });
  }

  return {
    // Os totais do topo continuam sendo os do fechamento — nada de applyComputation aqui.
    ...period,
    purchasesGrossTotal: computation.accounting.comprasTotal,
    purchasesCount: computation.accounting.purchasesCount,
    revenueGrossTotal: computation.revenueGrossTotal,
    revenueServiceTotal: computation.revenueServiceTotal,
    revenueNetTotal: computation.revenueNetTotal,
    revenueDaysCount: computation.revenueDaysCount,
    purchaseByCategory: computation.accounting.purchaseByCategory,
    purchaseBySupplier: computation.accounting.purchaseBySupplier,
    revenueByChannel: computation.revenueByChannel,
    // As duas visoes vem recalculadas, e nao uma congelada contra a outra viva:
    // os cartoes existem para mostrar a diferenca de CRITERIO entre contabil e
    // gerencial. Misturar epocas ali faria a diferenca de base (R$ 7,9 mil em
    // abril/2026) se passar por diferenca de criterio (R$ 18,16).
    views: {
      accounting: computation.accounting,
      managerial: computation.managerial,
    },
    viewDetails: {
      accounting: {
        purchasesGrossTotal: computation.accounting.comprasTotal,
        purchasesCount: computation.accounting.purchasesCount,
        purchaseByCategory: computation.accounting.purchaseByCategory,
        purchaseBySupplier: computation.accounting.purchaseBySupplier,
      },
      managerial: {
        purchasesGrossTotal: computation.managerial.comprasTotal,
        purchasesCount: computation.managerial.purchasesCount,
        purchaseByCategory: computation.managerial.purchaseByCategory,
        purchaseBySupplier: computation.managerial.purchaseBySupplier,
      },
    },
    warnings
  } satisfies CmvPeriodDetail;
}

export async function getCmvPeriod(id: string) {
  const row = await loadPeriodRow(id);
  const period = mapRow(row);
  if (row.status === "CLOSED") return closedPeriodDetail(row, period);
  const computation = await computePeriod(row.dataInicial, row.dataFinal, row.estoqueInicialSnapshotId ?? "", row.estoqueFinalSnapshotId ?? "");
  return {
    ...applyComputation(period, computation),
    purchasesGrossTotal: computation.accounting.comprasTotal,
    purchasesCount: computation.accounting.purchasesCount,
    revenueGrossTotal: computation.revenueGrossTotal,
    revenueServiceTotal: computation.revenueServiceTotal,
    revenueNetTotal: computation.revenueNetTotal,
    revenueDaysCount: computation.revenueDaysCount,
    purchaseByCategory: computation.accounting.purchaseByCategory,
    purchaseBySupplier: computation.accounting.purchaseBySupplier,
    revenueByChannel: computation.revenueByChannel,
    viewDetails: {
      accounting: {
        purchasesGrossTotal: computation.accounting.comprasTotal,
        purchasesCount: computation.accounting.purchasesCount,
        purchaseByCategory: computation.accounting.purchaseByCategory,
        purchaseBySupplier: computation.accounting.purchaseBySupplier,
      },
      managerial: {
        purchasesGrossTotal: computation.managerial.comprasTotal,
        purchasesCount: computation.managerial.purchasesCount,
        purchaseByCategory: computation.managerial.purchaseByCategory,
        purchaseBySupplier: computation.managerial.purchaseBySupplier,
      },
    },
    warnings: computation.warnings
  } satisfies CmvPeriodDetail;
}

export async function saveCmvPeriod(input: CmvPeriodInput) {
  // If session IDs provided but snapshot IDs are empty → generate snapshots idempotently.
  // Determine snapshotType from isMonthEnd on the session (inicial → never month-end by convention).
  let resolvedInput = { ...input };
  if (input.estoqueInicialSessionId && !input.estoqueInicialSnapshotId) {
    resolvedInput.estoqueInicialSnapshotId = await ensureSnapshotForSession(
      input.estoqueInicialSessionId,
      "INVENTARIO_INICIAL"
    );
  }
  if (input.estoqueFinalSessionId && !input.estoqueFinalSnapshotId) {
    resolvedInput.estoqueFinalSnapshotId = await ensureSnapshotForSession(
      input.estoqueFinalSessionId,
      "INVENTARIO_FINAL"
    );
  }

  const resolvedId = await validateNoDuplicatePeriod(resolvedInput);
  const nextInput = { ...resolvedInput, id: resolvedId ?? resolvedInput.id };
  await validatePeriodContinuity(nextInput);
  if (nextInput.id) {
    const current = await loadPeriodRow(nextInput.id);
    if (current.status === "CLOSED") throw new Error("Apuracao fechada. Reabra antes de alterar dados.");
  }
  const row = await persistPeriod(nextInput, "OPEN");
  await auditLog({
    userId: nextInput.userId,
    action: nextInput.id ? "UPDATE_CMV_PERIOD" : "CREATE_CMV_PERIOD",
    entity: "CmvPeriod",
    entityId: row.id,
    newValue: {
      code: row.code,
      name: row.name,
      dataInicial: nextInput.dataInicial,
      dataFinal: nextInput.dataFinal,
      estoqueInicialSnapshotId: nextInput.estoqueInicialSnapshotId,
      estoqueFinalSnapshotId: nextInput.estoqueFinalSnapshotId,
      estoqueInicialSessionId: nextInput.estoqueInicialSessionId ?? null,
      estoqueFinalSessionId: nextInput.estoqueFinalSessionId ?? null,
      observacoes: nextInput.observacoes,
      continuityOverrideReason: nextInput.continuityOverrideReason ?? null
    },
    ipAddress: nextInput.ipAddress ?? null,
    userAgent: nextInput.userAgent ?? null
  });
  return getCmvPeriod(row.id);
}

export async function recalculateCmvPeriod(id: string, input: { userId: string; ipAddress?: string | null; userAgent?: string | null }) {
  const current = await loadPeriodRow(id);
  if (current.status === "CLOSED") throw new Error("Apuracao fechada. Reabra antes de recalcular.");
  const updated = await persistPeriod({
    id,
    name: current.name,
    dataInicial: current.dataInicial,
    dataFinal: current.dataFinal,
    estoqueInicialSnapshotId: current.estoqueInicialSnapshotId ?? "",
    estoqueFinalSnapshotId: current.estoqueFinalSnapshotId ?? "",
    observacoes: current.observacoes,
    userId: input.userId,
    ipAddress: input.ipAddress ?? null,
    userAgent: input.userAgent ?? null
  }, "OPEN");
  await auditLog({
    userId: input.userId,
    action: "CALCULATE_CMV_PERIOD",
    entity: "CmvPeriod",
    entityId: updated.id,
    newValue: { id: updated.id, code: updated.code },
    ipAddress: input.ipAddress ?? null,
    userAgent: input.userAgent ?? null
  });
  return getCmvPeriod(updated.id);
}

export async function closeCmvPeriod(id: string, input: { userId: string; ipAddress?: string | null; userAgent?: string | null }) {
  const current = await loadPeriodRow(id);
  await assertSnapshotChronology(current.estoqueInicialSnapshotId ?? "", current.estoqueFinalSnapshotId ?? "");
  const updated = await persistPeriod({
    id,
    name: current.name,
    dataInicial: current.dataInicial,
    dataFinal: current.dataFinal,
    estoqueInicialSnapshotId: current.estoqueInicialSnapshotId ?? "",
    estoqueFinalSnapshotId: current.estoqueFinalSnapshotId ?? "",
    observacoes: current.observacoes,
    userId: input.userId,
    ipAddress: input.ipAddress ?? null,
    userAgent: input.userAgent ?? null
  }, "CLOSED", { fechadoPor: input.userId, fechadoEm: new Date() });
  await auditLog({
    userId: input.userId,
    action: "CLOSE_CMV_PERIOD",
    entity: "CmvPeriod",
    entityId: updated.id,
    newValue: { id: updated.id, code: updated.code },
    ipAddress: input.ipAddress ?? null,
    userAgent: input.userAgent ?? null
  });
  return getCmvPeriod(updated.id);
}

export async function reopenCmvPeriod(id: string, input: { userId: string; reason: string; ipAddress?: string | null; userAgent?: string | null }) {
  const current = await loadPeriodRow(id);
  if (!input.reason.trim()) throw new Error("Motivo obrigatorio.");
  await prisma.$executeRaw`
    UPDATE "CmvPeriod"
    SET "status" = 'OPEN',
        "reabertoPor" = ${input.userId},
        "reabertoEm" = CURRENT_TIMESTAMP,
        "motivoReabertura" = ${input.reason},
        "updatedAt" = CURRENT_TIMESTAMP
    WHERE "id" = ${id}
  `;
  await auditLog({
    userId: input.userId,
    action: "REOPEN_CMV_PERIOD",
    entity: "CmvPeriod",
    entityId: id,
    previousValue: { status: current.status },
    newValue: { reason: input.reason },
    ipAddress: input.ipAddress ?? null,
    userAgent: input.userAgent ?? null
  });
  return getCmvPeriod(id);
}

export async function deleteCmvPeriod(id: string, input: { userId: string; reason?: string | null; ipAddress?: string | null; userAgent?: string | null }) {
  const current = await loadPeriodRow(id);
  if (current.status === "CLOSED" && !input.reason?.trim()) {
    throw new Error("Motivo obrigatorio para excluir apuracao fechada.");
  }
  const linkedNext = await prisma.$queryRaw<Array<{ id: string; dataInicial: Date; dataFinal: Date }>>`
    SELECT "id", "dataInicial", "dataFinal"
    FROM "CmvPeriod"
    WHERE "estoqueInicialSnapshotId" = ${current.estoqueFinalSnapshotId ?? ""}
      AND "id" <> ${id}
    ORDER BY "dataInicial"
  `;
  await prisma.$executeRaw`
    DELETE FROM "CmvPeriod"
    WHERE "id" = ${id}
  `;
  await auditLog({
    userId: input.userId,
    action: "DELETE_CMV_PERIOD",
    entity: "CmvPeriod",
    entityId: id,
    previousValue: {
      id: current.id,
      code: current.code,
      name: current.name,
      dataInicial: current.dataInicial,
      dataFinal: current.dataFinal,
      status: current.status,
      comprasTotal: toNumber(current.comprasTotal),
      faturamentoTotal: toNumber(current.faturamentoTotal),
      estoqueInicialTotal: toNumber(current.estoqueInicialTotal),
      estoqueFinalTotal: toNumber(current.estoqueFinalTotal),
      cmvReal: toNumber(current.cmvReal),
      cmvPercentual: current.cmvPercentual == null ? null : toNumber(current.cmvPercentual),
      margemBruta: current.margemBruta == null ? null : toNumber(current.margemBruta),
      linkedNextPeriods: linkedNext.map((period) => ({
        id: period.id,
        dataInicial: toDateKey(period.dataInicial),
        dataFinal: toDateKey(period.dataFinal)
      }))
    },
    newValue: {
      reason: input.reason ?? null,
      code: current.code,
      period: `${toDateKey(current.dataInicial)} a ${toDateKey(current.dataFinal)}`,
      status: current.status
    },
    ipAddress: input.ipAddress ?? null,
    userAgent: input.userAgent ?? null
  });
  return { id, status: "DELETED", linkedNextPeriods: linkedNext.length };
}

export async function getCmvPeriodPdf(id: string) {
  const detail = await getCmvPeriod(id);
  return createCmvRealPdf({
    code: detail.code ?? "-",
    dataInicial: new Date(detail.dataInicial),
    dataFinal: new Date(detail.dataFinal),
    estoqueInicialTotal: Number(detail.estoqueInicialTotal),
    comprasTotal: Number(detail.comprasTotal),
    estoqueFinalTotal: Number(detail.estoqueFinalTotal),
    cmvReal: Number(detail.cmvReal),
    faturamentoTotal: Number(detail.faturamentoTotal),
    cmvPercentual: detail.cmvPercentual == null ? null : Number(detail.cmvPercentual),
    margemBruta: detail.margemBruta == null ? null : Number(detail.margemBruta),
    status: detail.status,
    generatedAt: new Date(),
    purchaseByCategory: detail.purchaseByCategory.map((row) => ({
      categoryName: row.categoryName,
      itemsCount: Number(row.itemsCount),
      totalAmount: Number(row.totalAmount),
    })),
    purchaseBySupplier: detail.purchaseBySupplier.map((row) => ({
      supplierName: row.supplierName,
      supplierDocument: row.supplierDocument ?? null,
      purchasesCount: Number(row.purchasesCount),
      totalAmount: Number(row.totalAmount),
    })),
    revenueByChannel: detail.revenueByChannel.map((row) => ({
      channel: row.channel,
      count: Number(row.count),
      grossAmount: Number(row.grossAmount),
      netAmount: Number(row.netAmount),
    })),
  });
}

export async function getCmvPeriodByDateRange(startDate: Date, endDate: Date) {
  const [period] = await prisma.$queryRaw<Array<{ id: string; dataInicial: Date; dataFinal: Date }>>`
    SELECT "id", "dataInicial", "dataFinal"
    FROM "CmvPeriod"
    WHERE "dataInicial" = ${startDate}
      AND "dataFinal" = ${endDate}
    LIMIT 1
  `;
  return period ?? null;
}
