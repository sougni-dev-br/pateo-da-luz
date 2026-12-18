import { Router } from "express";
import crypto from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../../config/database.js";
import { normalizeText } from "../../shared/utils/normalize-text.js";
import { parseDate } from "../../shared/utils/parse-date.js";
import { createSupplierPositionPdf, type SupplierPositionData } from "./supplier-position-pdf.js";
import { excludeAggregatorsWhere } from "./purchase-aggregators.js";
import { lotesParaPayables, lotesParaPayablesPdf } from "../payroll/folha-lote-payables.js";
import { extrasParaPayables, extrasParaPayablesPdf } from "../payroll/extras-payables.js";
import { LIMITE_POR_ORIGEM } from "./payables-limite.js";
import { decidirParcelasNaEdicao, EdicaoComParcelaPagaError, MENSAGEM_PARCELA_PAGA, type DecisaoParcelas } from "./parcelas-pagas-na-edicao.js";
import {
  formatPaymentMethodWithInstallments,
  getPaymentMethodBaseName,
  paymentMethodAllowsInstallments
} from "../../shared/utils/payment-methods.js";
import { createPayablesFinancialPdf, type PayablesFinancialPdfRow } from "./payables-financial-pdf.js";
import { auditLog, getSessionUser, requestIp, requireAdmin, requireMenuPermission, requireRole, type SessionUser } from "../security/security-utils.js";
import { userHasPermission } from "../security/menu-permissions.js";
import { composicaoParaTela } from "../payroll/salario-combinado-folha.js";
import { assertPeriodWritableForDate } from "../cmv-real/cmv-real.service.js";
import { gravarConversaoDoItemDeCompra, recordPurchaseInventoryEntry } from "../inventory/inventory.routes.js";
import { detectarEmbalagem, normalizarUnidade } from "../../shared/unidades/conversao.js";
import { fatorSugeridoPeloPreco, linhasSuspeitas, pareceEmbalagem, precoDeReferencia, precoNaContagem, precoNormal, validarEmbalagem } from "./revisao-embalagem.js";
import { faturasTravadasDaCompra, mensagemDeFaturaTravada } from "./fatura-travada.js";
import { DeslocamentoDeFaturaError, cancelarLinhasDaCompra, finaisAoEditar, guardarSnapshotDasLinhas, marcaDeEstornoDeCancelamento, reconstruirLinhasDaCompra, removeCardStatementItemsForPurchase, syncCardStatementItemForPurchase, syncCardStatementItemsForPurchase } from "../cards/cards.service.js";
import { addPurchaseToCycle, findOrCreateOpenCycle, updatePurchaseInCycle } from "../suppliers/supplier-billing-cycle.service.js";
import { REIMBURSEMENT_PAYMENT_TYPE, REIMBURSEMENT_SOURCE, ReimbursementError } from "../reimbursements/reimbursement-rules.js";
import { fornecedorDoFuncionario, reabrirReembolsoDoAgregador, retirarCompraCancelada, sincronizarCompraNoReembolso, validarQuemPagou } from "../reimbursements/reimbursement.service.js";
import { vinculoPedidoRouter } from "./purchase-vinculo-pedido.routes.js";
import { recalcularPedidosDaCompra } from "../purchase-orders/vinculo-nota.service.js";
import { mensagemCompraDeParcelamento, parcelamentoDaCompra } from "../parcelamentos/compra-de-parcelamento.js";
import { OFFICIAL_SMALL_EXPENSE_NORMALIZED_TYPES } from "../master-data/small-expense-type-options.js";
import {
  buildReferenceLabel,
  cleanPurchaseReference,
  findPurchaseReferenceMatches,
  normalizePurchaseReference
} from "./purchase-duplicate-utils.js";
import { safeErrorMessage } from "../../shared/http-error.js";

export const purchaseRouter = Router();

// Limite de segurança por origem: ver payables-limite.ts (os extras usam o mesmo).
export { LIMITE_POR_ORIGEM };

type ManualPurchaseItem = {
  productId: string;
  rawProductCode: string | null;
  rawProductName: string;
  unit: string | null;
  unitMeasureId: string | null;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  rawCategory: string | null;
  rawSubcategory: string | null;
};

function localDateOnly(value: Date) {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate());
}

function parseLocalDateInput(value: unknown) {
  return parseDate(value) ?? new Date(String(value ?? ""));
}

function parseDateRange(query: { startDate?: unknown; endDate?: unknown }) {
  const startDate = query.startDate ? parseLocalDateInput(query.startDate) : null;
  const endDate = query.endDate ? parseLocalDateInput(query.endDate) : null;
  if (endDate) endDate.setHours(23, 59, 59, 999);
  return { startDate, endDate };
}

function formatCurrency(value: unknown) {
  return Number(value ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function formatDateValue(value: unknown) {
  if (!value) return "-";
  return new Date(String(value)).toLocaleDateString("pt-BR");
}

function asNullableText(value: unknown) {
  const text = String(value ?? "").trim();
  return text || null;
}

function getManualPaymentMethodDisplayName(
  paymentMethodName: string | null | undefined,
  installments: number | null | undefined
) {
  return formatPaymentMethodWithInstallments(paymentMethodName, installments ?? 1);
}

async function getPurchaseDetail(id: string) {
  const [purchase] = await prisma.$queryRaw<Array<Record<string, unknown>>>`
    SELECT
      p.*,
      s."name" AS "supplierName",
      s."document" AS "supplierDocument",
      pm."name" AS "paymentMethodName",
      cc."name" AS "creditCardName",
      cc."bankName" AS "creditCardBankName",
      cc."last4Digits" AS "creditCardLast4Digits",
      rp."name" AS "reimbursementPayeeName"
    FROM "Purchase" p
    JOIN "Supplier" s ON s."id" = p."supplierId"
    LEFT JOIN "Supplier" rp ON rp."id" = p."reimbursementPayeeId"
    LEFT JOIN "PaymentMethod" pm ON pm."id" = p."paymentMethodId"
    LEFT JOIN "CreditCard" cc ON cc."id" = p."creditCardId"
    WHERE p."id" = ${id}
  `;
  if (!purchase) return null;

  const [items, installments, audits, cardStatementItems] = await Promise.all([
    prisma.$queryRaw<Array<Record<string, unknown>>>`
      SELECT
        i.*,
        i."quantity"::text AS "quantity",
        i."unitPrice"::text AS "unitPrice",
        i."totalPrice"::text AS "totalPrice",
        p."externalCode" AS "productCode",
        p."name" AS "productName",
        p."controlsStock" AS "controlsStock",
        c."name" AS "categoryName",
        sc."name" AS "subcategoryName"
      FROM "PurchaseItem" i
      JOIN "Product" p ON p."id" = i."productId"
      LEFT JOIN "Category" c ON c."id" = p."categoryId"
      LEFT JOIN "Subcategory" sc ON sc."id" = p."subcategoryId"
      WHERE i."purchaseId" = ${id}
      ORDER BY i."createdAt", i."rawProductName"
    `,
    prisma.$queryRaw<Array<Record<string, unknown>>>`
      SELECT
        pi.*,
        pi."amount"::text AS "amount",
        pi."paidAmount"::text AS "paidAmount",
        COUNT(*) OVER (PARTITION BY pi."purchaseId")::int AS "totalInstallments",
        COALESCE(pi."paymentMethodName", pm."name") AS "paymentMethodName",
        COALESCE(pi."paidPaymentMethodName", ppm."name") AS "paidPaymentMethodName"
      FROM "PaymentInstallment" pi
      LEFT JOIN "PaymentMethod" pm ON pm."id" = pi."paymentMethodId"
      LEFT JOIN "PaymentMethod" ppm ON ppm."id" = pi."paidPaymentMethodId"
      WHERE pi."purchaseId" = ${id}
      ORDER BY pi."installment", pi."dueDate"
    `,
    prisma.$queryRaw<Array<Record<string, unknown>>>`
      SELECT a.*, u."name" AS "userName"
      FROM "AuditLog" a
      LEFT JOIN "User" u ON u."id" = a."userId"
      WHERE (a."entity" = 'Purchase' AND a."entityId" = ${id})
         OR (a."entity" IN ('PurchaseItem', 'PaymentInstallment') AND a."newValue"::text ILIKE ${`%${id}%`})
      ORDER BY a."createdAt" DESC
      LIMIT 30
    `,
    prisma.$queryRaw<Array<Record<string, unknown>>>`
      SELECT
        ccsi."id",
        ccsi."value"::text AS "value",
        ccsi."installment",
        ccsi."totalInstallments",
        ccsi."itemDate",
        ccsi."description",
        ccs."id" AS "statementId",
        ccs."name" AS "statementName",
        ccs."competenceMonth",
        ccs."competenceYear",
        ccs."dueDate" AS "statementDueDate",
        ccs."status" AS "statementStatus",
        cc."name" AS "creditCardName",
        cc."last4Digits" AS "creditCardLast4Digits"
      FROM "CreditCardStatementItem" ccsi
      JOIN "CreditCardStatement" ccs ON ccs."id" = ccsi."statementId"
      JOIN "CreditCard" cc ON cc."id" = ccs."creditCardId"
      WHERE ccsi."purchaseId" = ${id}
      ORDER BY ccsi."installment" NULLS FIRST
    `
  ]);

  const formattedInstallments = installments.map((installment) => ({
    ...installment,
    paymentMethodName: getManualPaymentMethodDisplayName(
      String(installment.paymentMethodName ?? purchase.paymentMethodName ?? purchase.paymentMethod ?? ""),
      Number(installment.totalInstallments ?? installments.length ?? 1)
    )
  }));

  return {
    ...purchase,
    paymentMethodName: purchase.paymentMethodName
      ? getManualPaymentMethodDisplayName(String(purchase.paymentMethodName), formattedInstallments.length || 1)
      : purchase.paymentMethodName,
    paymentMethod: purchase.paymentMethod
      ? getManualPaymentMethodDisplayName(String(purchase.paymentMethod), formattedInstallments.length || 1)
      : purchase.paymentMethod,
    items,
    installments: formattedInstallments,
    audits,
    cardStatementItems
  };
}

async function rejectManualPurchase(
  response: { status: (code: number) => { json: (body: unknown) => void } },
  input: {
    status: number;
    message: string;
    userId?: string | null;
    body: unknown;
    action?: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }
) {
  await auditLog({
    userId: input.userId,
    action: input.action ?? "MANUAL_PURCHASE_NOT_SAVED",
    entity: "Purchase",
    newValue: { message: input.message, body: input.body },
    ipAddress: input.ipAddress,
    userAgent: input.userAgent
  }).catch(() => undefined);
  response.status(input.status).json({ message: input.message });
}

function duplicatePurchaseResponse(match: {
  id: string;
  supplierName: string;
  purchaseDate: Date;
  totalAmount: string;
  invoiceNumber: string | null;
  purchaseOrderNumber: string | null;
  purchaseNumber: string | null;
  matchType: "INVOICE" | "ORDER";
}) {
  return {
    id: match.id,
    supplierName: match.supplierName,
    purchaseDate: match.purchaseDate,
    totalAmount: match.totalAmount,
    invoiceNumber: match.invoiceNumber,
    purchaseOrderNumber: match.purchaseOrderNumber,
    purchaseNumber: match.purchaseNumber,
    matchType: match.matchType,
    referenceLabel: buildReferenceLabel({
      invoiceNumber: match.invoiceNumber,
      purchaseOrderNumber: match.purchaseOrderNumber
    })
  };
}

function isPurchaseReferenceUniqueError(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") return false;
  const target = Array.isArray(error.meta?.target)
    ? error.meta.target.join(",")
    : String(error.meta?.target ?? "");
  return target.includes("Purchase_active_supplier_invoice_unique_idx")
    || target.includes("Purchase_active_supplier_order_unique_idx")
    || target.includes("normalizedInvoiceNumber")
    || target.includes("normalizedPurchaseOrderNumber");
}

async function getNextPurchaseNumber(tx: Prisma.TransactionClient, year: number) {
  await tx.$executeRaw`
    INSERT INTO "PurchaseSequence" ("year", "currentValue", "updatedAt")
    VALUES (${year}, 0, CURRENT_TIMESTAMP)
    ON CONFLICT ("year") DO NOTHING
  `;
  const [row] = await tx.$queryRaw<Array<{ currentValue: number }>>`
    UPDATE "PurchaseSequence"
    SET "currentValue" = "currentValue" + 1,
        "updatedAt" = CURRENT_TIMESTAMP
    WHERE "year" = ${year}
    RETURNING "currentValue"
  `;
  return `CMP-${year}-${String(row.currentValue).padStart(6, "0")}`;
}

// Divide um total em N parcelas sem perder centavo. A versao anterior fazia
// Decimal.div e dava o MESMO valor a todas: R$ 100 em 3x virava 33,33 tres vezes
// e a soma fechava em 99,99, porque a coluna e Decimal(12,2). O resto ficava sem
// dono. Aqui o calculo e em centavos inteiros e o resto vai para a primeira
// parcela — mesmo criterio que o modulo de Cartoes ja usava (cards.service.ts).
function splitAmountInCents(totalAmount: number, count: number): Prisma.Decimal[] {
  if (count <= 0) return [];
  const totalCents = Math.round(totalAmount * 100);
  const baseCents = Math.floor(totalCents / count);
  const extraCents = totalCents - baseCents * count;
  return Array.from({ length: count }, (_, index) =>
    new Prisma.Decimal((baseCents + (index === 0 ? extraCents : 0)) / 100)
  );
}

function parseManualInstallments(rawValue: unknown, totalAmount: number) {
  const parts = String(rawValue ?? "")
    .split(/[\n;,|]+/)
    .map((part) => part.trim())
    .filter(Boolean);

  if (!parts.length) return [];

  const amounts = splitAmountInCents(totalAmount, parts.length);
  return parts.map((part, index) => ({
    dueDate: parseDate(part),
    rawValue: part,
    installment: index + 1,
    amount: amounts[index],
    status: "OPEN"
  }));
}

function cents(value: number) {
  return Math.round(value * 100);
}

function payableStatusSql(startToday: Date) {
  return Prisma.sql`
    CASE
      WHEN p."status" = 'CANCELLED' THEN 'CANCELLED'
      WHEN pi."status" = 'CANCELLED' THEN 'CANCELLED'
      WHEN pi."status" = 'PAID_LATE' THEN 'PAID_LATE'
      WHEN pi."status" = 'PAID' THEN 'PAID'
      WHEN pi."paidDate" IS NOT NULL AND pi."dueDate" IS NOT NULL AND DATE(pi."paidDate") > DATE(pi."dueDate") THEN 'PAID_LATE'
      WHEN pi."paidDate" IS NOT NULL THEN 'PAID'
      WHEN pi."dueDate" IS NOT NULL AND pi."dueDate" < ${startToday} THEN 'OVERDUE'
      ELSE COALESCE(pi."status", 'OPEN')
    END
  `;
}

function installmentStatusForPayment(dueDate: unknown, paidDate: Date) {
  if (!dueDate) return "PAID";
  return localDateOnly(paidDate).getTime() > localDateOnly(new Date(String(dueDate))).getTime() ? "PAID_LATE" : "PAID";
}

type ManualInstallmentPayload = {
  dueDate: Date | null;
  rawValue: string;
  installment: number;
  amount: Prisma.Decimal;
  paymentMethodId: string | null;
  paymentMethodName: string | null;
  status: string;
  paidDate?: Date | null;
  paidAmount?: Prisma.Decimal | null;
};

function parseManualInstallmentPayload(rawValue: unknown, totalAmount: number): ManualInstallmentPayload[] {
  if (Array.isArray(rawValue)) {
    return rawValue
      .map((part, index) => ({
        dueDate: parseDate(part?.dueDate),
        rawValue: String(part?.dueDate ?? ""),
        installment: Number(part?.installment ?? index + 1),
        amount: new Prisma.Decimal(Number(part?.amount ?? 0)),
        paymentMethodId: part?.paymentMethodId ? String(part.paymentMethodId) : null,
        paymentMethodName: part?.paymentMethodName ? String(part.paymentMethodName) : null,
        status: String(part?.status ?? "OPEN").toUpperCase(),
        paidDate: parseDate(part?.paidDate),
        paidAmount: part?.paidAmount == null ? null : new Prisma.Decimal(Number(part.paidAmount))
      }))
      .filter((part) => Number(part.amount) >= 0);
  }

  return parseManualInstallments(rawValue, totalAmount).map((part) => ({
    ...part,
    paymentMethodId: null,
    paymentMethodName: null,
    paidDate: null,
    paidAmount: null
  }));
}

purchaseRouter.get("/", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA", "VISUALIZACAO"]);
  if (!user) return;

  const year = request.query.year ? Number(request.query.year) : undefined;
  const month = request.query.month ? Number(request.query.month) : undefined;
  const supplierId = request.query.supplierId ? String(request.query.supplierId) : undefined;
  const category = request.query.category ? String(request.query.category) : undefined;
  const productId = request.query.productId ? String(request.query.productId) : undefined;
  const paymentMethod = request.query.paymentMethod ? String(request.query.paymentMethod) : undefined;
  const search = request.query.search ? normalizeText(String(request.query.search)) : undefined;
  const showCancelled = String(request.query.showCancelled ?? "") === "true";
  const { startDate, endDate } = parseDateRange(request.query);

  const where: Prisma.PurchaseWhereInput = {
    // A fatura de cartao ja saia daqui; o ciclo de fornecedor tinha ficado de
    // fora do mesmo tratamento e aparecia como se fosse mais uma compra, somando
    // de novo o que as notas do ciclo — que estao logo abaixo na lista — ja
    // somam. Os dois sao veiculo de pagamento: o lugar deles e Contas a Pagar e
    // a tela do proprio ciclo/fatura.
    ...excludeAggregatorsWhere,
    // Canceladas saem na consulta: filtrar depois do corte fazia elas ocuparem vagas.
    ...(showCancelled ? {} : { status: { not: "CANCELLED" } }),
    ...(year ? { competenceYear: year } : {}),
    ...(month ? { competenceMonth: month } : {}),
    ...((startDate || endDate)
      ? {
          purchaseDate: {
            ...(startDate ? { gte: startDate } : {}),
            ...(endDate ? { lte: endDate } : {})
          }
        }
      : {}),
    ...(supplierId ? { supplierId } : {}),
    ...(paymentMethod ? { paymentMethod } : {}),
    ...((category || productId || search)
      ? {
          items: {
            some: {
              ...(category ? { rawCategory: category } : {}),
              ...(productId ? { productId } : {}),
              ...(search
                ? {
                    OR: [
                      { rawProductName: { contains: search, mode: "insensitive" } },
                      { product: { normalizedName: { contains: search, mode: "insensitive" } } }
                    ]
                  }
                : {})
            }
          }
        }
      : {})
  };

  // Sem paginação: a tela soma os cartões de resumo sobre a lista inteira do período.
  // O limite é só de segurança (+1 para saber se estourou) e é avisado por cabeçalho.
  const fetched = await prisma.purchase.findMany({
    where,
    include: { supplier: true, items: { include: { product: true } }, installments: true },
    orderBy: { purchaseDate: "desc" },
    take: LIMITE_POR_ORIGEM + 1
  });
  const truncado = fetched.length > LIMITE_POR_ORIGEM;
  const purchases = truncado ? fetched.slice(0, LIMITE_POR_ORIGEM) : fetched;
  if (truncado) response.setHeader("X-Purchases-Truncado", "1");

  const statusRows = purchases.length
    ? await prisma.$queryRaw<Array<{ id: string; status: string; cancelledAt: Date | null; cancellationReason: string | null; purchaseNumber: string | null; workflowStatus: string | null; cycleStatus: string | null }>>`
        SELECT p."id", p."status", p."cancelledAt", p."cancellationReason", p."purchaseNumber", p."workflowStatus",
          (SELECT sbc."status"
           FROM "SupplierBillingCycleItem" sbi
           JOIN "SupplierBillingCycle" sbc ON sbc."id" = sbi."cycleId"
           WHERE sbi."purchaseId" = p."id" LIMIT 1) AS "cycleStatus"
        FROM "Purchase" p
        WHERE p."id" = ANY(${purchases.map((purchase) => purchase.id)}::text[])
      `
    : [];
  const statusById = new Map(statusRows.map((row) => [row.id, row]));
  const visiblePurchases = showCancelled
    ? purchases
    : purchases.filter((purchase) => (statusById.get(purchase.id)?.status ?? "ACTIVE") !== "CANCELLED");

  const itemIds = visiblePurchases.flatMap((purchase) => purchase.items.map((item) => item.id));
  if (itemIds.length === 0) {
    response.json(visiblePurchases.map((purchase) => ({ ...purchase, ...(statusById.get(purchase.id) ?? {}) })));
    return;
  }

  const conversionFields = await prisma.$queryRaw<
    Array<{
      id: string;
      convertedUnit: string | null;
      convertedQuantity: string | null;
      convertedUnitPrice: string | null;
      conversionFactorUsed: string | null;
      conversionMissing: boolean;
    }>
  >`
    SELECT
      "id",
      "convertedUnit",
      "convertedQuantity"::text AS "convertedQuantity",
      "convertedUnitPrice"::text AS "convertedUnitPrice",
      "conversionFactorUsed"::text AS "conversionFactorUsed",
      "conversionMissing"
    FROM "PurchaseItem"
    WHERE "id" = ANY(${itemIds}::text[])
  `;
  const conversionByItemId = new Map(conversionFields.map((item) => [item.id, item]));

  response.json(
    visiblePurchases.map((purchase) => ({
      ...purchase,
      ...(statusById.get(purchase.id) ?? {}),
      items: purchase.items.map((item) => ({
        ...item,
        ...(conversionByItemId.get(item.id) ?? {})
      }))
    }))
  );
});

// Salário de quem tem salário combinado: a composição (líquido do extrato + diferença do
// combinado) só para quem pode ver salários (Funcionários). Os detalhes crus do lançamento
// nunca saem na lista.
async function comComposicaoDoSalario(linhas: Array<Record<string, unknown>>, user: { id: string; role: string }) {
  const comComposicao = linhas.map((l) => composicaoParaTela(l.payrollDetails, Number(l.amount ?? 0)));
  const veSalarios = comComposicao.some(Boolean) && await userHasPermission(user as SessionUser, "employees", "view");
  return linhas.map(({ payrollDetails: _detalhes, ...resto }, i) => ({ ...resto, salarioComposicao: veSalarios ? comComposicao[i] : null }));
}

purchaseRouter.get("/payables", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA", "VISUALIZACAO"]);
  if (!user) return;

  const today = request.query.date ? parseLocalDateInput(request.query.date) : new Date();
  const startToday = localDateOnly(today);
  const tomorrow = new Date(startToday);
  tomorrow.setDate(tomorrow.getDate() + 1);

  const filter = String(request.query.filter ?? "");
  const supplierId = request.query.supplierId ? String(request.query.supplierId) : null;
  const paymentMethodId = request.query.paymentMethodId ? String(request.query.paymentMethodId) : null;
  const status = request.query.status ? String(request.query.status).toUpperCase() : null;
  const noDueDate = request.query.noDueDate === "true";
  // Funcionário: folha, diárias e lotes têm pessoa, não fornecedor.
  const employeeId = request.query.employeeId ? String(request.query.employeeId) : null;
  // "all" | "purchases" | "taxes" | "payroll" (folha, diárias e lotes da folha)
  const origin = String(request.query.origin ?? "all");
  const computedStatus = payableStatusSql(startToday);

  let startDate: Date | null = null;
  let endDate: Date | null = null;
  if (filter === "overdue") {
    endDate = startToday;
  } else if (filter === "today") {
    startDate = startToday;
    endDate = tomorrow;
  } else if (filter === "next7") {
    startDate = startToday;
    endDate = new Date(startToday);
    endDate.setDate(endDate.getDate() + 8);
  } else if (filter === "next30") {
    startDate = startToday;
    endDate = new Date(startToday);
    endDate.setDate(endDate.getDate() + 31);
  }
  const customRange = parseDateRange(request.query);
  if (customRange.startDate || customRange.endDate) {
    startDate = customRange.startDate;
    endDate = customRange.endDate;
  }

  // Só a folha: tipo "Folha" ou um funcionário escolhido (compras e impostos não têm funcionário).
  const soFolha = origin === "payroll" || employeeId !== null;
  const includePurchases = origin !== "taxes" && !soFolha;
  // TaxPayments don't have supplier/paymentMethod — skip when those filters are active
  const includeTaxes = origin !== "purchases" && !soFolha && !supplierId && !paymentMethodId;

  // ── Purchase installments ──────────────────────────────────────────────────
  const purchaseRows = includePurchases
    ? await prisma.$queryRaw<Array<Record<string, unknown>>>`
        SELECT
          pi."id",
          pi."purchaseId",
          pi."dueDate",
          pi."paidDate",
          pi."amount"::text AS "amount",
          pi."paidAmount"::text AS "paidAmount",
          pi."installment",
          COUNT(*) OVER (PARTITION BY pi."purchaseId")::int AS "totalInstallments",
          pi."paymentMethodId",
          COALESCE(pi."paymentMethodName", pm."name", p."paymentMethod") AS "paymentMethodName",
          pi."paidPaymentMethodId",
          COALESCE(pi."paidPaymentMethodName", ppm."name") AS "paidPaymentMethodName",
          pi."paymentNotes",
          COALESCE(pi."sourceType", 'DIRECT') AS "sourceType",
          ${computedStatus} AS "status",
          pi."rawValue",
          s."id" AS "supplierId",
          s."name" AS "supplierName",
          p."purchaseNumber",
          p."invoiceNumber",
          p."purchaseDate",
          -- Empresa em que o título foi lançado (a baixa em lote pode pagar por ela).
          p."companyId",
          p."rawRow"->>'notes' AS "notes",
          -- Parcela de um parcelamento em lote: a tela mostra "Parcelamento 2/12".
          ip."description" AS "planDescription",
          p."planInstallmentNumber" AS "planInstallmentNumber",
          ip."installmentCount" AS "planInstallmentCount",
          NULL::text AS "taxDocumentType",
          NULL::text AS "taxDescription",
          NULL::text AS "taxCompanyName",
          NULL::text AS "taxCnpj",
          NULL::timestamp AS "taxCompetenceDate",
          NULL::text AS "taxDreCategoryName"
        FROM "PaymentInstallment" pi
        JOIN "Purchase" p ON p."id" = pi."purchaseId"
        JOIN "Supplier" s ON s."id" = p."supplierId"
        LEFT JOIN "InstallmentPlan" ip ON ip."id" = p."installmentPlanId"
        LEFT JOIN "PaymentMethod" pm ON pm."id" = pi."paymentMethodId"
        LEFT JOIN "PaymentMethod" ppm ON ppm."id" = pi."paidPaymentMethodId"
        WHERE ${supplierId ? Prisma.sql`s."id" = ${supplierId}` : Prisma.sql`true`}
          AND ${paymentMethodId ? Prisma.sql`
            EXISTS (
              SELECT 1 FROM "PaymentMethod" ref WHERE ref."id" = ${paymentMethodId}
              AND (
                (pm."group" = ref."group" AND pm."type" = ref."type")
                OR (ref."type" = 'CREDIT_CARD' AND pi."sourceType" IN ('CARD_STATEMENT', 'LEGACY_CREDIT_CARD'))
              )
            )
          ` : Prisma.sql`true`}
          AND ${noDueDate ? Prisma.sql`pi."dueDate" IS NULL` : Prisma.sql`true`}
          AND ${!noDueDate && startDate ? Prisma.sql`pi."dueDate" >= ${startDate}` : Prisma.sql`true`}
          AND ${!noDueDate && endDate ? Prisma.sql`pi."dueDate" < ${endDate}` : Prisma.sql`true`}
          AND ${status ? Prisma.sql`${computedStatus} = ${status}` : Prisma.sql`true`}
        ORDER BY pi."dueDate" NULLS LAST, s."name", p."purchaseNumber", pi."installment"
        LIMIT ${LIMITE_POR_ORIGEM}
      `
    : ([] as Array<Record<string, unknown>>);

  // ── Tax payments ───────────────────────────────────────────────────────────
  const taxStatusExpr = Prisma.sql`
    CASE
      WHEN tp."status" = 'CANCELED' THEN 'CANCELLED'
      WHEN tp."paymentDate" IS NOT NULL THEN 'PAID'
      WHEN tp."dueDate" IS NOT NULL AND tp."dueDate" < ${startToday} THEN 'OVERDUE'
      ELSE 'OPEN'
    END
  `;
  const taxStatusFilter = !status
    ? Prisma.sql`true`
    : status === "OPEN"
      ? Prisma.sql`tp."status" <> 'CANCELED' AND tp."paymentDate" IS NULL AND (tp."dueDate" IS NULL OR tp."dueDate" >= ${startToday})`
      : status === "PAID" || status === "PAID_LATE"
        ? Prisma.sql`tp."status" <> 'CANCELED' AND tp."paymentDate" IS NOT NULL`
        : status === "OVERDUE"
          ? Prisma.sql`tp."status" <> 'CANCELED' AND tp."paymentDate" IS NULL AND tp."dueDate" IS NOT NULL AND tp."dueDate" < ${startToday}`
          : status === "CANCELLED"
            ? Prisma.sql`tp."status" = 'CANCELED'`
            : Prisma.sql`false`;

  const taxRows = includeTaxes
    ? await prisma.$queryRaw<Array<Record<string, unknown>>>`
        SELECT
          tp."id",
          NULL::text AS "purchaseId",
          tp."dueDate",
          tp."paymentDate" AS "paidDate",
          tp."amount"::text AS "amount",
          tp."paidAmount"::text AS "paidAmount",
          NULL::int AS "installment",
          NULL::int AS "totalInstallments",
          NULL::text AS "paymentMethodId",
          NULL::text AS "paymentMethodName",
          NULL::text AS "paidPaymentMethodId",
          NULL::text AS "paidPaymentMethodName",
          tp."comments" AS "paymentNotes",
          'TAX_PAYMENT' AS "sourceType",
          ${taxStatusExpr} AS "status",
          NULL::text AS "rawValue",
          NULL::text AS "supplierId",
          COALESCE(tp."documentType", 'Imposto / Guia') AS "supplierName",
          NULL::text AS "purchaseNumber",
          NULL::text AS "invoiceNumber",
          NULL::timestamp AS "purchaseDate",
          tp."description" AS "notes",
          tp."documentType" AS "taxDocumentType",
          tp."description" AS "taxDescription",
          COALESCE(tp."tradeName", tp."legalName", tp."cnpj") AS "taxCompanyName",
          tp."cnpj" AS "taxCnpj",
          tp."documentNumber" AS "taxDocumentNumber",
          tp."competenceDate" AS "taxCompetenceDate",
          dc."name" AS "taxDreCategoryName"
        FROM "TaxPayment" tp
        LEFT JOIN "DRECategory" dc ON dc."id" = tp."dreCategoryId"
        WHERE tp."deletedAt" IS NULL
          AND ${noDueDate ? Prisma.sql`tp."dueDate" IS NULL` : Prisma.sql`true`}
          AND ${!noDueDate && startDate ? Prisma.sql`tp."dueDate" >= ${startDate}` : Prisma.sql`true`}
          AND ${!noDueDate && endDate ? Prisma.sql`tp."dueDate" < ${endDate}` : Prisma.sql`true`}
          AND ${taxStatusFilter}
        ORDER BY tp."dueDate" NULLS LAST
        LIMIT ${LIMITE_POR_ORIGEM}
      `
    : ([] as Array<Record<string, unknown>>);

  // ── Folha de pagamento ──────────────────────────────────────────────────────
  const payrollStatusExpr = Prisma.sql`
    CASE
      WHEN pit."paymentDate" IS NOT NULL THEN 'PAID'
      WHEN pit."dueDate" IS NOT NULL AND pit."dueDate" < ${startToday} THEN 'OVERDUE'
      ELSE 'OPEN'
    END
  `;
  const payrollStatusFilter = !status
    ? Prisma.sql`true`
    : status === "OPEN"
      ? Prisma.sql`pit."paymentDate" IS NULL AND (pit."dueDate" IS NULL OR pit."dueDate" >= ${startToday})`
      : status === "PAID" || status === "PAID_LATE"
        ? Prisma.sql`pit."paymentDate" IS NOT NULL`
        : status === "OVERDUE"
          ? Prisma.sql`pit."paymentDate" IS NULL AND pit."dueDate" IS NOT NULL AND pit."dueDate" < ${startToday}`
          : status === "CANCELLED"
            ? Prisma.sql`pit."status" = 'CANCELED'`
            : Prisma.sql`false`;
  // Do sem registro: a 1ª quinzena (ADIANTAMENTO marcado) e o acerto da lista de pagamento
  // (SALARIO de origem LISTA_PAGAMENTO) têm rótulo próprio — a coluna e o filtro por sub-tipo.
  const payrollTypeLabel = Prisma.sql`CASE
    WHEN pit."type" = 'ADIANTAMENTO' AND COALESCE((pit."details"->>'primeiraQuinzena')::boolean, false) THEN '1ª quinzena'
    WHEN pit."type" = 'SALARIO' AND pit."details"->>'origem' = 'LISTA_PAGAMENTO' THEN 'Salário (acerto)'
    WHEN pit."type" = 'VALE_TRANSPORTE' THEN 'Vale-transporte' WHEN pit."type" = 'ADIANTAMENTO' THEN 'Adiantamento'
    WHEN pit."type" = 'SALARIO' THEN 'Salário' WHEN pit."type" = 'RESCISAO' THEN 'Rescisão' WHEN pit."type" = 'FERIAS' THEN 'Férias'
    ELSE pit."type"::text END`;
  // Folha não tem fornecedor/método — pula quando esses filtros estão ativos.
  const includePayroll = origin !== "purchases" && origin !== "taxes" && !supplierId && !paymentMethodId;
  const payrollRows = includePayroll
    ? await prisma.$queryRaw<Array<Record<string, unknown>>>`
        SELECT
          pit."id",
          NULL::text AS "purchaseId",
          pit."dueDate",
          pit."paymentDate" AS "paidDate",
          pit."amount"::text AS "amount",
          pit."paidAmount"::text AS "paidAmount",
          NULL::int AS "installment",
          NULL::int AS "totalInstallments",
          NULL::text AS "paymentMethodId",
          NULL::text AS "paymentMethodName",
          pit."paidPaymentMethodId",
          COALESCE(pit."paidPaymentMethodName", ppm."name") AS "paidPaymentMethodName",
          COALESCE(pit."paymentNotes", pit."notes") AS "paymentNotes",
          'PAYROLL' AS "sourceType",
          ${payrollStatusExpr} AS "status",
          NULL::text AS "rawValue",
          NULL::text AS "supplierId",
          CONCAT(e."firstName", ' ', e."lastName") AS "supplierName",
          NULL::text AS "purchaseNumber",
          NULL::text AS "invoiceNumber",
          NULL::timestamp AS "purchaseDate",
          e."companyId",
          CONCAT(${payrollTypeLabel}, ' · ', pit."periodLabel") AS "notes",
          ${payrollTypeLabel} AS "taxDocumentType",
          pit."periodLabel" AS "taxDescription",
          CONCAT(e."firstName", ' ', e."lastName") AS "taxCompanyName",
          NULL::text AS "taxCnpj",
          MAKE_DATE(pit."competenceYear", pit."competenceMonth", 1) AS "taxCompetenceDate",
          dc."name" AS "taxDreCategoryName",
          pit."details" AS "payrollDetails"
        FROM "PayrollItem" pit
        JOIN "Employee" e ON e."id" = pit."employeeId"
        LEFT JOIN "DRECategory" dc ON dc."id" = pit."dreCategoryId"
        LEFT JOIN "PaymentMethod" ppm ON ppm."id" = pit."paidPaymentMethodId"
        WHERE pit."deletedAt" IS NULL
          AND pit."status" != 'CANCELED'
          -- Membro de lote de pagamento da folha: aparece dentro do título do lote.
          AND pit."folhaLoteId" IS NULL
          -- Rescisão quitada (no termo, ou sem valor: líquido zero / saldo perdoado): registro
          -- de RH, não é título a pagar.
          AND COALESCE((pit."details"->>'quitadaNoTermo')::boolean, false) = false
          AND COALESCE((pit."details"->>'quitadaSemValor')::boolean, false) = false
          AND ${employeeId ? Prisma.sql`pit."employeeId" = ${employeeId}` : Prisma.sql`true`}
          AND ${noDueDate ? Prisma.sql`pit."dueDate" IS NULL` : Prisma.sql`true`}
          AND ${!noDueDate && startDate ? Prisma.sql`pit."dueDate" >= ${startDate}` : Prisma.sql`true`}
          AND ${!noDueDate && endDate ? Prisma.sql`pit."dueDate" < ${endDate}` : Prisma.sql`true`}
          AND ${payrollStatusFilter}
        ORDER BY pit."dueDate" NULLS LAST
        LIMIT ${LIMITE_POR_ORIGEM}
      `
    : ([] as Array<Record<string, unknown>>);

  // ── Merge & sort ───────────────────────────────────────────────────────────
  const purchaseMapped = purchaseRows.map((row) => ({
    ...row,
    paymentMethodName: getManualPaymentMethodDisplayName(
      String(row.paymentMethodName ?? ""),
      Number(row.totalInstallments ?? 1)
    )
  }));

  // Pagamentos de extras (diárias): mesma regra de inclusão da folha.
  const extraRows = includePayroll
    ? await extrasParaPayables({ startToday, status, startDate, endDate, noDueDate, employeeId })
    : ([] as Array<Record<string, unknown>>);

  // Títulos do lote de pagamento da folha (um por empresa): mesma regra de inclusão da folha.
  const loteRows = includePayroll
    ? await lotesParaPayables({ startToday, status, startDate, endDate, noDueDate, employeeId })
    : ([] as Array<Record<string, unknown>>);

  const allRows: Array<Record<string, unknown>> = [...purchaseMapped, ...taxRows, ...await comComposicaoDoSalario(payrollRows, user), ...extraRows, ...loteRows];
  allRows.sort((a, b) => {
    const da = a["dueDate"] ? new Date(String(a["dueDate"])).getTime() : Number.MAX_SAFE_INTEGER;
    const db = b["dueDate"] ? new Date(String(b["dueDate"])).getTime() : Number.MAX_SAFE_INTEGER;
    if (da !== db) return da - db;
    return String(a["supplierName"] ?? "").localeCompare(String(b["supplierName"] ?? ""));
  });

  // Sem corte final: cortar escondia em silêncio o que vence depois do 500º título (ex.: rescisões
  // de setembro com "Ano atual"). Se alguma origem bater no limite de segurança, a tela é avisada.
  const truncado = [purchaseMapped, taxRows, payrollRows, extraRows, loteRows].some((l) => l.length >= LIMITE_POR_ORIGEM);
  if (truncado) response.setHeader("X-Payables-Truncado", "1");
  response.json(allRows);
});

// Funcionários com lançamento de folha ou diária: as opções do filtro "Funcionário" da tela.
// Quem tem título na folha não é fornecedor, então não aparece no filtro de fornecedor.
purchaseRouter.get("/payables/pessoas", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA", "VISUALIZACAO"]);
  if (!user) return;

  const pessoas = await prisma.$queryRaw<Array<{ id: string; nome: string }>>`
    SELECT e."id", CONCAT(e."firstName", ' ', e."lastName") AS "nome"
    FROM "Employee" e
    WHERE e."deletedAt" IS NULL
      AND (
        EXISTS (
          SELECT 1 FROM "PayrollItem" pit
          WHERE pit."employeeId" = e."id" AND pit."deletedAt" IS NULL AND pit."status" != 'CANCELED'
        )
        OR EXISTS (
          SELECT 1 FROM "ExtraPayment" ep
          WHERE ep."employeeId" = e."id" AND ep."status" != 'CANCELED'
        )
      )
    ORDER BY e."firstName", e."lastName"
  `;
  response.json(pessoas);
});

purchaseRouter.get("/reports/supplier-position.pdf", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA", "VISUALIZACAO"]);
  if (!user) return;

  const supplierId = request.query.supplierId ? String(request.query.supplierId) : null;
  const { startDate, endDate } = parseDateRange(request.query);

  const purchases = await prisma.purchase.findMany({
    where: {
      status: "ACTIVE",
      ...(supplierId ? { supplierId } : {}),
      ...((startDate || endDate)
        ? {
            purchaseDate: {
              ...(startDate ? { gte: startDate } : {}),
              ...(endDate ? { lte: endDate } : {})
            }
          }
        : {})
    },
    include: {
      supplier: true,
      items: { include: { product: true } },
      installments: true
    },
    orderBy: [{ supplier: { name: "asc" } }, { purchaseDate: "asc" }]
  });

  const totalPurchased = purchases.reduce((sum, purchase) => sum + Number(purchase.totalAmount), 0);
  const installments = purchases.flatMap((purchase) => purchase.installments.map((installment) => ({ purchase, installment })));
  const today = localDateOnly(new Date());
  const openAmount = installments
    .filter(({ installment }) => !installment.paidDate && installment.status !== "CANCELLED")
    .reduce((sum, { installment }) => sum + Number(installment.amount ?? 0), 0);
  const paidAmount = installments
    .filter(({ installment }) => Boolean(installment.paidDate) || ["PAID", "PAID_LATE"].includes(String(installment.status)))
    .reduce((sum, { installment }) => sum + Number((installment as { paidAmount?: unknown }).paidAmount ?? installment.amount ?? 0), 0);
  const overdueAmount = installments
    .filter(({ installment }) => !installment.paidDate && installment.dueDate && localDateOnly(new Date(installment.dueDate)).getTime() < today.getTime())
    .reduce((sum, { installment }) => sum + Number(installment.amount ?? 0), 0);

  const pdfData: SupplierPositionData = {
    period: {
      from: startDate ? startDate.toISOString() : null,
      to:   endDate   ? endDate.toISOString()   : null,
    },
    supplierFilter: supplierId ? (purchases[0]?.supplier.name ?? null) : null,
    summary: {
      totalPurchased,
      paidAmount,
      openAmount,
      overdueAmount,
      purchaseCount: purchases.length,
    },
    purchases: purchases.map((purchase) => ({
      supplierName:       purchase.supplier.name,
      supplierDocument:   purchase.supplier.document ?? null,
      purchaseDate:       purchase.purchaseDate.toISOString(),
      purchaseNumber:     purchase.purchaseNumber ?? null,
      invoiceNumber:      purchase.invoiceNumber  ?? null,
      totalAmount:        Number(purchase.totalAmount),
      paymentMethodLabel: getManualPaymentMethodDisplayName(purchase.paymentMethod, purchase.installments.length || 1),
      items: purchase.items.map((item) => ({
        code:       item.rawProductCode ?? item.product.externalCode ?? null,
        name:       item.rawProductName || item.product.name,
        unit:       item.unit ?? null,
        quantity:   Number(item.quantity),
        totalPrice: Number(item.totalPrice),
      })),
      installments: purchase.installments.map((inst) => {
        const isPaid = Boolean(inst.paidDate) || ["PAID", "PAID_LATE"].includes(String(inst.status));
        const isOverdue = !isPaid && Boolean(inst.dueDate) &&
          localDateOnly(new Date(String(inst.dueDate))).getTime() < today.getTime();
        return {
          installmentNum: inst.installment ?? null,
          dueDate:        inst.dueDate ? new Date(String(inst.dueDate)).toISOString() : null,
          amount:         Number(inst.amount ?? 0),
          isPaid,
          isOverdue,
        };
      }),
    })),
  };

  const pdf = createSupplierPositionPdf(pdfData);

  await auditLog({
    userId: user.id,
    action: "GENERATE_SUPPLIER_POSITION_PDF",
    entity: "Report",
    newValue: { supplierId, startDate, endDate, purchases: purchases.length },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });

  response.setHeader("Content-Type", "application/pdf");
  response.setHeader("Content-Disposition", "attachment; filename=posicao-fornecedor.pdf");
  response.send(pdf);
});

purchaseRouter.get("/payables/report.pdf", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA", "VISUALIZACAO"]);
  if (!user) return;

  const today = request.query.date ? parseLocalDateInput(request.query.date) : new Date();
  const startToday = localDateOnly(today);
  const computedStatus = payableStatusSql(startToday);
  const supplierId = request.query.supplierId ? String(request.query.supplierId) : null;
  const paymentMethodId = request.query.paymentMethodId ? String(request.query.paymentMethodId) : null;
  const status = request.query.status ? String(request.query.status).toUpperCase() : null;
  const noDueDatePdf = request.query.noDueDate === "true";
  const { startDate, endDate } = parseDateRange(request.query);

  const rows = await prisma.$queryRaw<Array<Record<string, unknown>>>`
    SELECT
      pi."id",
      pi."purchaseId",
      pi."dueDate",
      pi."paidDate",
      pi."amount"::text AS "amount",
      pi."paidAmount"::text AS "paidAmount",
      pi."installment",
      COUNT(*) OVER (PARTITION BY pi."purchaseId")::int AS "totalInstallments",
      COALESCE(pi."paymentMethodName", pm."name", p."paymentMethod") AS "paymentMethodName",
      pi."paymentNotes",
      ${computedStatus} AS "status",
      s."name" AS "supplierName",
      p."purchaseNumber",
      p."invoiceNumber",
      p."purchaseDate",
      p."rawRow"->>'notes' AS "notes"
    FROM "PaymentInstallment" pi
    JOIN "Purchase" p ON p."id" = pi."purchaseId"
    JOIN "Supplier" s ON s."id" = p."supplierId"
    LEFT JOIN "PaymentMethod" pm ON pm."id" = pi."paymentMethodId"
    WHERE ${supplierId ? Prisma.sql`s."id" = ${supplierId}` : Prisma.sql`true`}
      AND ${paymentMethodId ? Prisma.sql`
        EXISTS (
          SELECT 1 FROM "PaymentMethod" ref WHERE ref."id" = ${paymentMethodId}
          AND (
            (pm."group" = ref."group" AND pm."type" = ref."type")
            OR (ref."type" = 'CREDIT_CARD' AND pi."sourceType" IN ('CARD_STATEMENT', 'LEGACY_CREDIT_CARD'))
          )
        )
      ` : Prisma.sql`true`}
      AND ${noDueDatePdf ? Prisma.sql`pi."dueDate" IS NULL` : Prisma.sql`true`}
      AND ${!noDueDatePdf && startDate ? Prisma.sql`pi."dueDate" >= ${startDate}` : Prisma.sql`true`}
      AND ${!noDueDatePdf && endDate ? Prisma.sql`pi."dueDate" <= ${endDate}` : Prisma.sql`true`}
      AND ${status ? Prisma.sql`${computedStatus} = ${status}` : Prisma.sql`true`}
    ORDER BY pi."dueDate" NULLS LAST, s."name", p."purchaseNumber", pi."installment"
    LIMIT ${LIMITE_POR_ORIGEM}
  `;

  // O PDF lia SO parcela de compra, enquanto a tela (/payables) une tres fontes.
  // Mesmo relatorio, duas renderizacoes, totais diferentes: em 09/2026 faltavam
  // 34 lancamentos de folha, R$ [valor], no documento impresso — e qualquer
  // imposto vencido tambem ficaria de fora.
  //
  // Mesma regra da tela: imposto e folha entram quando nao ha filtro de fornecedor
  // nem de forma de pagamento, porque eles nao tem nenhum dos dois.
  const incluirOutrasFontes = !supplierId && !paymentMethodId;

  // Status calculado igual ao da tela (/payables), para o PDF nao classificar
  // diferente do que a tela mostra.
  const taxStatusExpr = Prisma.sql`
    CASE
      WHEN tp."status" = 'CANCELED' THEN 'CANCELLED'
      WHEN tp."paymentDate" IS NOT NULL THEN 'PAID'
      WHEN tp."dueDate" IS NOT NULL AND tp."dueDate" < ${startToday} THEN 'OVERDUE'
      ELSE 'OPEN'
    END
  `;
  const taxStatusFilter = !status
    ? Prisma.sql`true`
    : status === "OPEN"
      ? Prisma.sql`tp."status" <> 'CANCELED' AND tp."paymentDate" IS NULL AND (tp."dueDate" IS NULL OR tp."dueDate" >= ${startToday})`
      : status === "PAID" || status === "PAID_LATE"
        ? Prisma.sql`tp."status" <> 'CANCELED' AND tp."paymentDate" IS NOT NULL`
        : status === "OVERDUE"
          ? Prisma.sql`tp."status" <> 'CANCELED' AND tp."paymentDate" IS NULL AND tp."dueDate" IS NOT NULL AND tp."dueDate" < ${startToday}`
          : status === "CANCELLED"
            ? Prisma.sql`tp."status" = 'CANCELED'`
            : Prisma.sql`false`;

  const payrollStatusExpr = Prisma.sql`
    CASE
      WHEN pit."paymentDate" IS NOT NULL THEN 'PAID'
      WHEN pit."dueDate" IS NOT NULL AND pit."dueDate" < ${startToday} THEN 'OVERDUE'
      ELSE 'OPEN'
    END
  `;
  const payrollStatusFilter = !status
    ? Prisma.sql`true`
    : status === "OPEN"
      ? Prisma.sql`pit."paymentDate" IS NULL AND (pit."dueDate" IS NULL OR pit."dueDate" >= ${startToday})`
      : status === "PAID" || status === "PAID_LATE"
        ? Prisma.sql`pit."paymentDate" IS NOT NULL`
        : status === "OVERDUE"
          ? Prisma.sql`pit."paymentDate" IS NULL AND pit."dueDate" IS NOT NULL AND pit."dueDate" < ${startToday}`
          : status === "CANCELLED"
            ? Prisma.sql`pit."status" = 'CANCELED'`
            : Prisma.sql`false`;

  const taxRowsPdf = incluirOutrasFontes
    ? await prisma.$queryRaw<Array<Record<string, unknown>>>`
        SELECT
          tp."dueDate",
          tp."paymentDate" AS "paidDate",
          tp."amount"::text AS "amount",
          tp."paidAmount"::text AS "paidAmount",
          NULL::int AS "installment",
          NULL::int AS "totalInstallments",
          NULL::text AS "paymentMethodName",
          tp."comments" AS "paymentNotes",
          ${taxStatusExpr} AS "status",
          COALESCE(tp."documentType", 'Imposto / Guia') AS "supplierName",
          NULL::text AS "purchaseNumber",
          NULL::text AS "invoiceNumber",
          NULL::timestamp AS "purchaseDate",
          tp."description" AS "notes"
        FROM "TaxPayment" tp
        WHERE tp."deletedAt" IS NULL
          AND ${noDueDatePdf ? Prisma.sql`tp."dueDate" IS NULL` : Prisma.sql`true`}
          AND ${!noDueDatePdf && startDate ? Prisma.sql`tp."dueDate" >= ${startDate}` : Prisma.sql`true`}
          AND ${!noDueDatePdf && endDate ? Prisma.sql`tp."dueDate" <= ${endDate}` : Prisma.sql`true`}
          AND ${taxStatusFilter}
        ORDER BY tp."dueDate" NULLS LAST, tp."id"
        LIMIT ${LIMITE_POR_ORIGEM}
      `
    : ([] as Array<Record<string, unknown>>);

  const payrollRowsPdf = incluirOutrasFontes
    ? await prisma.$queryRaw<Array<Record<string, unknown>>>`
        SELECT
          pit."dueDate",
          pit."paymentDate" AS "paidDate",
          pit."amount"::text AS "amount",
          pit."paidAmount"::text AS "paidAmount",
          NULL::int AS "installment",
          NULL::int AS "totalInstallments",
          COALESCE(pit."paidPaymentMethodName", ppm."name") AS "paymentMethodName",
          COALESCE(pit."paymentNotes", pit."notes") AS "paymentNotes",
          ${payrollStatusExpr} AS "status",
          CONCAT('Folha — ', e."firstName", ' ', e."lastName") AS "supplierName",
          NULL::text AS "purchaseNumber",
          NULL::text AS "invoiceNumber",
          NULL::timestamp AS "purchaseDate",
          pit."notes"
        FROM "PayrollItem" pit
        JOIN "Employee" e ON e."id" = pit."employeeId"
        LEFT JOIN "PaymentMethod" ppm ON ppm."id" = pit."paidPaymentMethodId"
        WHERE pit."deletedAt" IS NULL
          AND pit."folhaLoteId" IS NULL
          AND COALESCE((pit."details"->>'quitadaNoTermo')::boolean, false) = false
          AND COALESCE((pit."details"->>'quitadaSemValor')::boolean, false) = false
          AND ${noDueDatePdf ? Prisma.sql`pit."dueDate" IS NULL` : Prisma.sql`true`}
          AND ${!noDueDatePdf && startDate ? Prisma.sql`pit."dueDate" >= ${startDate}` : Prisma.sql`true`}
          AND ${!noDueDatePdf && endDate ? Prisma.sql`pit."dueDate" <= ${endDate}` : Prisma.sql`true`}
          AND ${payrollStatusFilter}
        ORDER BY pit."dueDate" NULLS LAST, pit."id"
        LIMIT ${LIMITE_POR_ORIGEM}
      `
    : ([] as Array<Record<string, unknown>>);

  const extraRowsPdf = incluirOutrasFontes
    ? await extrasParaPayablesPdf({ startToday, status, startDate, endDate, noDueDate: noDueDatePdf })
    : ([] as Array<Record<string, unknown>>);

  const loteRowsPdf = incluirOutrasFontes
    ? await lotesParaPayablesPdf({ startToday, status, startDate, endDate, noDueDate: noDueDatePdf, fimInclusivo: true })
    : ([] as Array<Record<string, unknown>>);

  const rowsCompletas = [...rows, ...taxRowsPdf, ...payrollRowsPdf, ...extraRowsPdf, ...loteRowsPdf].sort((a, b) => {
    const da = a.dueDate ? new Date(String(a.dueDate)).getTime() : Number.POSITIVE_INFINITY;
    const db = b.dueDate ? new Date(String(b.dueDate)).getTime() : Number.POSITIVE_INFINITY;
    if (da !== db) return da - db;
    return String(a.supplierName ?? "").localeCompare(String(b.supplierName ?? ""), "pt-BR");
  });

  const formattedRows = rowsCompletas.map((row) => ({
    ...row,
    paymentMethodName: getManualPaymentMethodDisplayName(
      String(row.paymentMethodName ?? ""),
      Number(row.totalInstallments ?? 1)
    )
  }));

  const pdf = createPayablesFinancialPdf({
    generatedAt: new Date(),
    today: startToday,
    periodStart: startDate,
    periodEnd: endDate,
    periodLabel: `${startDate ? formatDateValue(startDate) : "Inicio"} ate ${endDate ? formatDateValue(endDate) : "Hoje"}`,
    supplierLabel: supplierId ? String(rows[0]?.supplierName ?? supplierId) : "Todos",
    paymentMethodLabel: paymentMethodId ? String(formattedRows.find((row) => row.paymentMethodName)?.paymentMethodName ?? paymentMethodId) : "Todas",
    statusLabel: status ?? "Todos",
    rows: formattedRows as PayablesFinancialPdfRow[]
  });

  await auditLog({
    userId: user.id,
    action: "GENERATE_PAYABLES_FINANCIAL_PDF",
    entity: "Report",
    newValue: { supplierId, paymentMethodId, status, startDate, endDate, rows: formattedRows.length },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });

  response.setHeader("Content-Type", "application/pdf");
  response.setHeader("Content-Disposition", "attachment; filename=financeiro-contas-a-pagar.pdf");
  response.send(pdf);
});

purchaseRouter.get("/payables/:id/history", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA", "VISUALIZACAO"]);
  if (!user) return;

  const rows = await prisma.$queryRaw<Array<Record<string, unknown>>>`
    SELECT a.*, u."name" AS "userName", u."email" AS "userEmail"
    FROM "AuditLog" a
    LEFT JOIN "User" u ON u."id" = a."userId"
    WHERE (a."entity" = 'PaymentInstallment' AND a."entityId" = ${request.params.id})
       OR (a."entity" = 'PaymentInstallment' AND a."newValue"::text ILIKE ${`%${request.params.id}%`})
       OR (a."entity" = 'PayrollItem' AND a."entityId" = ${request.params.id})
       OR (a."entity" = 'ExtraPayment' AND a."entityId" = ${request.params.id})
       OR (a."entity" = 'FolhaLote' AND a."entityId" = ${request.params.id})
    ORDER BY a."createdAt" DESC
    LIMIT 80
  `;
  response.json(rows);
});

class BaixaRecusada extends Error {}

purchaseRouter.patch("/payables/:id/pay", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const paidDate = parseLocalDateInput(request.body.paidDate);
  const paidAmount = Number(request.body.paidAmount ?? request.body.amount ?? 0);
  const paidPaymentMethodId = asNullableText(request.body.paidPaymentMethodId);
  const paidPaymentMethodNameInput = asNullableText(request.body.paidPaymentMethodName);
  const differenceReason = asNullableText(request.body.differenceReason ?? request.body.justificativaDiferenca);
  const paymentNotes = asNullableText(request.body.paymentNotes ?? request.body.notes);
  const payingCompanyId = asNullableText(request.body.payingCompanyId);
  const companyBankAccountId = asNullableText(request.body.companyBankAccountId);

  // Number.isFinite, nao so "<= 0". Number("1.234,56") e NaN, e NaN <= 0 e FALSO:
  // o valor passava a guarda e seguia como NaN. Mesmo defeito que o F-33 corrigiu
  // na baixa de imposto (tax-payment.routes.ts), onde o comentario ja explicava
  // isso — a rota irma aqui ficou com a guarda antiga.
  if (Number.isNaN(paidDate.getTime()) || !Number.isFinite(paidAmount) || paidAmount <= 0 || (!paidPaymentMethodId && !paidPaymentMethodNameInput)) {
    response.status(400).json({ message: "Data do pagamento, valor pago e forma efetiva sao obrigatorios." });
    return;
  }

  const [previous] = await prisma.$queryRaw<Array<Record<string, unknown>>>`
    SELECT pi.*, pi."amount"::text AS "amount", p."status" AS "purchaseStatus"
    FROM "PaymentInstallment" pi
    JOIN "Purchase" p ON p."id" = pi."purchaseId"
    WHERE pi."id" = ${request.params.id}
    LIMIT 1
  `;
  if (!previous) {
    response.status(404).json({ message: "Conta a pagar nao encontrada." });
    return;
  }
  if (previous.purchaseStatus === "CANCELLED" || previous.status === "CANCELLED") {
    response.status(400).json({ message: "Conta cancelada nao pode ser paga." });
    return;
  }
  // Rebaixar um titulo ja pago sobrescreveria paidDate/paidAmount e limparia a trilha de
  // estorno. Como o DRE posiciona a despesa pelo paidDate, isso moveria a despesa de mes
  // sem exigir motivo. O caminho correto e estornar (que pede justificativa) e rebaixar.
  if (previous.paidDate || previous.status === "PAID" || previous.status === "PAID_LATE") {
    response.status(400).json({ message: "Titulo ja baixado. Estorne o pagamento antes de lancar uma nova baixa." });
    return;
  }

  // Baixa registra pagamento ocorrido: data futura e erro de digitacao e ainda tiraria o
  // titulo da lista de aberto, escondendo uma conta que continua por pagar.
  if (localDateOnly(paidDate).getTime() > localDateOnly(new Date()).getTime()) {
    response.status(400).json({ message: "Data do pagamento nao pode ser futura." });
    return;
  }
  const originalAmount = Number(previous.amount ?? 0);
  const difference = Number((paidAmount - originalAmount).toFixed(2));
  const discountAmount = difference < 0 ? Math.abs(difference) : 0;
  const surchargeAmount = difference > 0 ? difference : 0;
  if (Math.abs(difference) > 0.009 && !differenceReason) {
    response.status(400).json({ message: "Justificativa obrigatoria quando o valor pago difere do valor original da parcela." });
    return;
  }

  // Guarda de sanidade contra erro de digitacao (casa decimal, tecla repetida). Nao limita
  // juros/multa reais: so dispara acima de 10x a parcela E de R$ 10.000 de diferenca, faixa
  // em que nenhum acrescimo legitimo do restaurante cai.
  const MAX_PAYMENT_MULTIPLIER = 10;
  const MIN_ABSURD_SURCHARGE = 10_000;
  if (originalAmount > 0 && paidAmount > originalAmount * MAX_PAYMENT_MULTIPLIER && surchargeAmount > MIN_ABSURD_SURCHARGE) {
    response.status(400).json({
      message: `Valor pago (${paidAmount.toFixed(2)}) e mais de ${MAX_PAYMENT_MULTIPLIER}x a parcela (${originalAmount.toFixed(2)}). Confira antes de baixar.`
    });
    return;
  }

  // O DRE posiciona a despesa pelo paidDate. Toda outra mutacao de compra ja checa periodo
  // de CMV fechado (cadastro, edicao, cancelamento, restauracao) — a baixa faltava, e era a
  // unica que muda o mes do lancamento diretamente.
  try {
    await assertPeriodWritableForDate(paidDate, "Baixa de conta a pagar");
  } catch (error) {
    response.status(400).json({ message: safeErrorMessage(error, "Periodo fechado.") });
    return;
  }

  if (payingCompanyId && companyBankAccountId) {
    const [owned] = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "CompanyBankAccount"
      WHERE id = ${companyBankAccountId} AND "companyId" = ${payingCompanyId} AND "isActive" = true
      LIMIT 1
    `;
    if (!owned) {
      response.status(400).json({ message: "Conta bancária não pertence à empresa selecionada ou está inativa." });
      return;
    }
  }

  const [method] = paidPaymentMethodId
    ? await prisma.$queryRaw<Array<{ name: string }>>`SELECT "name" FROM "PaymentMethod" WHERE "id" = ${paidPaymentMethodId} LIMIT 1`
    : [];
  const paidPaymentMethodName = method?.name ?? paidPaymentMethodNameInput;
  const nextStatus = installmentStatusForPayment(previous.dueDate, paidDate);

  // A parcela e a fatura de cartao mudam juntas ou nao mudam: sem isto, falhar
  // entre as duas deixava o titulo baixado com a fatura ainda em aberto.
  try {
  await prisma.$transaction(async (tx) => {
  const baixou = await tx.$executeRaw`
    UPDATE "PaymentInstallment"
    SET "paidDate" = ${paidDate},
        "paidAmount" = ${paidAmount},
        "discountAmount" = ${discountAmount},
        "surchargeAmount" = ${surchargeAmount},
        "differenceReason" = ${differenceReason},
        "paidPaymentMethodId" = ${paidPaymentMethodId},
        "paidPaymentMethodName" = ${paidPaymentMethodName},
        "paymentNotes" = ${paymentNotes},
        "paidByUserId" = ${user.id},
        "reversedAt" = NULL,
        "reversedByUserId" = NULL,
        "payingCompanyId" = ${payingCompanyId},
        "companyBankAccountId" = ${companyBankAccountId},
        "status" = ${nextStatus}
    WHERE "id" = ${request.params.id}
      AND "status" NOT IN ('CANCELLED', 'PAID', 'PAID_LATE')
      AND "paidDate" IS NULL
      AND EXISTS (SELECT 1 FROM "Purchase" p WHERE p."id" = "PaymentInstallment"."purchaseId" AND p."status" <> 'CANCELLED')
  `;
  // A checagem la em cima le o titulo sem trava. Se ele foi cancelado (ex.: reembolso
  // reaberto) ou baixado por outra pessoa nesse meio-tempo, nada e gravado aqui —
  // senao o dinheiro sairia contra um titulo morto e o reembolso seria pago duas vezes.
  if (baixou === 0) throw new BaixaRecusada();

  if (String(previous.sourceType ?? "DIRECT") === "CARD_STATEMENT") {
    await tx.$executeRaw`
      UPDATE "CreditCardStatement"
      SET "status" = 'PAID'
      WHERE "generatedPurchaseId" = ${previous.purchaseId}
        AND "status" IN ('CLOSED', 'PAID')
    `;
  }
  if (String(previous.sourceType ?? "DIRECT") === REIMBURSEMENT_SOURCE) {
    await tx.$executeRaw`
      UPDATE "ReimbursementReport"
      SET "status" = 'PAID', "updatedAt" = CURRENT_TIMESTAMP
      WHERE "generatedPurchaseId" = ${previous.purchaseId}
        AND "status" IN ('CLOSED', 'PAID')
    `;
  }
  }, { timeout: 60_000, maxWait: 15_000 });
  } catch (error) {
    if (error instanceof BaixaRecusada) {
      response.status(409).json({ message: "Este titulo foi cancelado ou baixado por outra pessoa agora ha pouco. Nada foi baixado; recarregue a tela." });
      return;
    }
    throw error;
  }

  await auditLog({
    userId: user.id,
    action: "PAY_INSTALLMENT",
    entity: "PaymentInstallment",
    entityId: request.params.id,
    previousValue: previous,
    newValue: { id: request.params.id, originalAmount, paidDate, paidAmount, discountAmount, surchargeAmount, differenceReason, paidPaymentMethodId, paidPaymentMethodName, paymentNotes, payingCompanyId, companyBankAccountId, status: nextStatus },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });

  response.json({ id: request.params.id, status: nextStatus });
});

purchaseRouter.patch("/payables/:id/reverse", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const reason = asNullableText(request.body.reason ?? request.body.paymentNotes);
  if (!reason) {
    response.status(400).json({ message: "Motivo obrigatorio para estornar pagamento." });
    return;
  }

  const [previous] = await prisma.$queryRaw<Array<Record<string, unknown>>>`
    SELECT pi.*, pi."amount"::text AS "amount", p."status" AS "purchaseStatus"
    FROM "PaymentInstallment" pi
    JOIN "Purchase" p ON p."id" = pi."purchaseId"
    WHERE pi."id" = ${request.params.id}
    LIMIT 1
  `;
  if (!previous) {
    response.status(404).json({ message: "Conta a pagar nao encontrada." });
    return;
  }
  if (!previous.paidDate && previous.status !== "PAID" && previous.status !== "PAID_LATE") {
    response.status(400).json({ message: "Conta a pagar ainda nao possui pagamento para estornar." });
    return;
  }

  // Estornar retira a despesa do mes em que o paidDate a colocou. Se esse mes ja teve o CMV
  // fechado, o estorno alteraria um periodo encerrado — mesma regra da baixa.
  if (previous.paidDate) {
    try {
      await assertPeriodWritableForDate(new Date(String(previous.paidDate)), "Estorno de conta a pagar");
    } catch (error) {
      response.status(400).json({ message: safeErrorMessage(error, "Periodo fechado.") });
      return;
    }
  }

  // Mesma regra da baixa: parcela e fatura voltam juntas.
  await prisma.$transaction(async (tx) => {
  await tx.$executeRaw`
    UPDATE "PaymentInstallment"
    SET "paidDate" = NULL,
        "paidAmount" = NULL,
        "discountAmount" = NULL,
        "surchargeAmount" = NULL,
        "differenceReason" = NULL,
        "paidPaymentMethodId" = NULL,
        "paidPaymentMethodName" = NULL,
        "paymentNotes" = ${reason},
        "paidByUserId" = NULL,
        "reversedAt" = CURRENT_TIMESTAMP,
        "reversedByUserId" = ${user.id},
        "payingCompanyId" = NULL,
        "companyBankAccountId" = NULL,
        "status" = 'OPEN'
    WHERE "id" = ${request.params.id}
  `;

  if (String(previous.sourceType ?? "DIRECT") === "CARD_STATEMENT") {
    await tx.$executeRaw`
      UPDATE "CreditCardStatement"
      SET "status" = 'CLOSED'
      WHERE "generatedPurchaseId" = ${previous.purchaseId}
        AND "status" = 'PAID'
    `;
  }
  if (String(previous.sourceType ?? "DIRECT") === REIMBURSEMENT_SOURCE) {
    await tx.$executeRaw`
      UPDATE "ReimbursementReport"
      SET "status" = 'CLOSED', "updatedAt" = CURRENT_TIMESTAMP
      WHERE "generatedPurchaseId" = ${previous.purchaseId}
        AND "status" = 'PAID'
    `;
  }
  }, { timeout: 60_000, maxWait: 15_000 });

  await auditLog({
    userId: user.id,
    action: "REVERSE_INSTALLMENT_PAYMENT",
    entity: "PaymentInstallment",
    entityId: request.params.id,
    previousValue: previous,
    newValue: { id: request.params.id, reason, status: "OPEN" },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });

  response.json({ id: request.params.id, status: "OPEN" });
});

async function podeCriarFornecedorDeFuncionario(user: SessionUser) {
  const [criaFornecedor, veFuncionarios] = await Promise.all([
    userHasPermission(user, "suppliers", "create"),
    userHasPermission(user, "employees", "view")
  ]);
  return criaFornecedor && veFuncionarios;
}

async function fornecedorDoFuncionarioComPermissao(user: SessionUser, employeeId: string) {
  if (!(await podeCriarFornecedorDeFuncionario(user))) {
    throw new ReimbursementError("Esta pessoa ainda nao tem cadastro de fornecedor. Peca a quem pode criar Fornecedores e ver Funcionarios para lancar a primeira compra dela (ou cadastrar em Fornecedores > A partir de funcionario).", 403);
  }
  return fornecedorDoFuncionario(employeeId);
}

// "Quem pagou" na compra paga do bolso de um funcionario: todos os funcionarios ativos
// e os fornecedores da categoria Funcionario que nao sao de nenhum deles. So id e nome:
// CPF e PIX ficam no cadastro. O acesso e o de Compras (middleware).
//
// id = o fornecedor da pessoa quando ja existe (achado pelo CPF); senao "emp:<id do
// funcionario>", e o fornecedor nasce na primeira compra (fornecedorDoFuncionario).
purchaseRouter.get("/reimbursement-payees", async (request, response) => {
  const user = await getSessionUser(request);
  if (!user) {
    response.status(401).json({ message: "Sessao obrigatoria." });
    return;
  }
  // Funcionario ainda sem fornecedor so aparece para quem pode criar esse fornecedor
  // (ver Funcionarios + criar Fornecedores, a regra de "A partir de funcionario"): e o
  // cadastro que recebe CPF e PIX. Os demais veem quem ja tem cadastro.
  const podeCriar = await podeCriarFornecedorDeFuncionario(user as SessionUser);
  const funcionarios = await prisma.$queryRaw<Array<{ employeeId: string; name: string; supplierId: string | null }>>`
    SELECT e."id" AS "employeeId",
           trim(regexp_replace(e."firstName" || ' ' || e."lastName", '[[:space:]]+', ' ', 'g')) AS "name",
           (SELECT s."id" FROM "Supplier" s
             WHERE s."isActive"
               AND length(regexp_replace(e."cpf", '[^0-9]', '', 'g')) = 11
               AND regexp_replace(COALESCE(s."document", ''), '[^0-9]', '', 'g') = regexp_replace(e."cpf", '[^0-9]', '', 'g')
             ORDER BY s."createdAt" ASC LIMIT 1) AS "supplierId"
    FROM "Employee" e
    WHERE e."isActive" AND e."deletedAt" IS NULL
  `;
  // Qualquer fornecedor ativo pode receber reembolso (socio, prestador, terceiro...).
  const fornecedores = await prisma.$queryRaw<Array<{ id: string; name: string }>>`
    SELECT "id", "name" FROM "Supplier" WHERE "isActive" = true
  `;
  const jaListados = new Set(funcionarios.map((f) => f.supplierId).filter(Boolean));
  const lista = [
    ...funcionarios
      .filter((f) => f.supplierId || podeCriar)
      .map((f) => ({ id: f.supplierId ?? `emp:${f.employeeId}`, name: f.name, group: "FUNCIONARIO" as const })),
    ...fornecedores
      .filter((f) => !jaListados.has(f.id))
      .map(({ id, name }) => ({ id, name, group: "FORNECEDOR" as const }))
  ].sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  response.json(lista);
});

purchaseRouter.get("/duplicate-check", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA", "VISUALIZACAO"]);
  if (!user) return;

  const supplierId = String(request.query.supplierId ?? "").trim();
  const invoiceNumber = cleanPurchaseReference(request.query.invoiceNumber);
  const purchaseOrderNumber = cleanPurchaseReference(request.query.purchaseOrderNumber);
  const excludePurchaseId = cleanPurchaseReference(request.query.excludePurchaseId);

  if (!supplierId) {
    response.status(400).json({ message: "Fornecedor obrigatorio para validar duplicidade." });
    return;
  }

  const result = await findPurchaseReferenceMatches(prisma, {
    supplierId,
    invoiceNumber,
    purchaseOrderNumber,
    excludePurchaseId
  });

  response.json({
    normalizedInvoiceNumber: result.normalizedInvoiceNumber,
    normalizedPurchaseOrderNumber: result.normalizedPurchaseOrderNumber,
    hasActiveDuplicate: Boolean(result.activeDuplicate),
    hasCancelledDuplicate: Boolean(result.cancelledDuplicate),
    existingPurchase: result.activeDuplicate ? duplicatePurchaseResponse(result.activeDuplicate) : null,
    cancelledPurchase: result.cancelledDuplicate ? duplicatePurchaseResponse(result.cancelledDuplicate) : null
  });
});

// Antes de "/:id": "pedidos-em-aberto" nao pode ser lido como id de compra.
purchaseRouter.use(vinculoPedidoRouter);

purchaseRouter.get("/:id", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA", "VISUALIZACAO"]);
  if (!user) return;

  const detail = await getPurchaseDetail(request.params.id);
  if (!detail) {
    response.status(404).json({ message: "Compra nao encontrada." });
    return;
  }
  response.json(detail);
});

// Data de compra absurdamente no futuro e erro de digitacao, e caro: o CMV Real usa
// purchaseDate (nao a competencia) para casar compra com consumo entre duas contagens.
// Uma nota com ano errado sai do CMV para sempre, sem aparecer em lugar nenhum.
//
// Achado em producao: um fornecedor, R$ [valor], purchaseDate 28/07/2029,
// competencia 07/2026, criada em 29/07/2026 — tres anos a frente por um digito.
//
// O limite e 12 meses e nao "nada no futuro" de proposito: ha uso legitimo de nota
// futura no sistema — assinaturas lancadas como uma nota por mes, ate 12 meses a
// frente (um fornecedor de sistema, parcela 12/12 em 01/2027). Proibir o futuro inteiro quebraria
// esse fluxo; 12 meses pega o erro de ano sem tocar no que funciona.
const LIMITE_DATA_FUTURA_MESES = 12;

function dataDeCompraAbsurda(data: Date): boolean {
  if (Number.isNaN(data.getTime())) return false;
  const limite = new Date();
  limite.setMonth(limite.getMonth() + LIMITE_DATA_FUTURA_MESES);
  return data.getTime() > limite.getTime();
}

purchaseRouter.post("/", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  let supplierId = "";
  let invoiceNumber: string | null = null;
  let purchaseOrderNumber: string | null = null;

  try {

  supplierId = String(request.body.supplierId ?? "").trim();
  const purchaseDate = parseLocalDateInput(request.body.purchaseDate);
  const receivedAt = request.body.receivedAt ? parseLocalDateInput(request.body.receivedAt) : null;
  const competenceDate = (receivedAt && !isNaN(receivedAt.getTime())) ? receivedAt : purchaseDate;
  const cardChargeDate = lerDataDaCobrancaNoCartao(request.body.cardChargeDate);
  const dataNoCartao = cardChargeDate ?? purchaseDate;
  await assertPeriodWritableForDate(competenceDate, "Cadastro de compra");
  invoiceNumber = cleanPurchaseReference(request.body.invoiceNumber);
  purchaseOrderNumber = cleanPurchaseReference(request.body.purchaseOrderNumber);
  const normalizedInvoiceNumber = normalizePurchaseReference(invoiceNumber) || null;
  const normalizedPurchaseOrderNumber = normalizePurchaseReference(purchaseOrderNumber) || null;
  const noInvoiceReason = String(request.body.noInvoiceReason ?? "").trim();
  const items: Record<string, unknown>[] = Array.isArray(request.body.items) ? request.body.items : [];
  const totalAmount = Number(request.body.totalAmount ?? items.reduce((sum: number, item: Record<string, unknown>) => sum + Number(item.totalPrice ?? 0), 0));
  // Sem esta guarda, um total nao numerico virava NaN e seguia para a Purchase. O
  // valor negativo tambem passava: nao existe compra de valor negativo, e ela
  // entraria no CMV subtraindo.
  if (!Number.isFinite(totalAmount) || totalAmount < 0) {
    response.status(400).json({ message: "Valor total da compra invalido." });
    return;
  }
  const paymentMethodId = request.body.paymentMethodId ? String(request.body.paymentMethodId) : null;
  const paymentMethodName = request.body.paymentMethod ? String(request.body.paymentMethod) : null;
  const isSmallExpense = Boolean(request.body.isSmallExpense);
  const smallExpenseTypeId = request.body.smallExpenseTypeId ? String(request.body.smallExpenseTypeId) : null;
  const smallExpenseResponsibleName = asNullableText(request.body.smallExpenseResponsibleName);
  const smallExpenseAuthorizedBy = asNullableText(request.body.smallExpenseAuthorizedBy);
  const smallExpenseMoneyOrigin = asNullableText(request.body.smallExpenseMoneyOrigin);
  const smallExpenseNotes = asNullableText(request.body.smallExpenseNotes ?? request.body.notes);
  const creditCardId = request.body.creditCardId ? String(request.body.creditCardId) : null;
  const reimbursementPayeeInput = asNullableText(request.body.reimbursementPayeeId);
  const reimbursementEmployeeId = asNullableText(request.body.reimbursementEmployeeId);
  // Rotulo de origem, so descritivo. Cortado em 200 caracteres porque vai para
  // uma coluna de texto e nao deve virar campo livre para payload grande.
  const sourceFile = asNullableText(request.body.sourceFile)?.slice(0, 200) ?? null;
  const numberOfInstallments = Math.max(1, Math.floor(Number(request.body.numberOfInstallments ?? 1)));
  const requestMeta = {
    userId: user.id,
    body: request.body,
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  };

  const validItems: ManualPurchaseItem[] = items
    .map((item: Record<string, unknown>) => ({
      productId: String(item.productId ?? "").trim(),
      rawProductCode: item.rawProductCode ? String(item.rawProductCode) : null,
      rawProductName: String(item.rawProductName ?? item.productName ?? "Produto").trim(),
      unit: item.unit ? String(item.unit).trim().toUpperCase() : null,
      unitMeasureId: item.unitMeasureId ? String(item.unitMeasureId) : null,
      quantity: Number(item.quantity ?? 0),
      unitPrice: Number(item.unitPrice ?? 0),
      totalPrice: Number(item.totalPrice ?? 0),
      rawCategory: item.rawCategory ? String(item.rawCategory) : null,
      rawSubcategory: item.rawSubcategory ? String(item.rawSubcategory) : null
    }))
    .filter((item) => item.productId || item.rawProductName || item.quantity || item.totalPrice);

  if (dataDeCompraAbsurda(purchaseDate)) {
    response.status(400).json({
      message: `Data da compra (${purchaseDate.toISOString().slice(0, 10)}) esta mais de ${LIMITE_DATA_FUTURA_MESES} meses no futuro. Confira o ano.`
    });
    return;
  }
  if (!supplierId || Number.isNaN(purchaseDate.getTime())) {
    await rejectManualPurchase(response, { ...requestMeta, status: 400, message: "Fornecedor e data sao obrigatorios." });
    return;
  }

  const companyId = request.body.companyId ? String(request.body.companyId) : null;
  if (!companyId) {
    await rejectManualPurchase(response, { ...requestMeta, status: 400, message: "Informe a empresa em que a nota foi faturada." });
    return;
  }
  const billedCompany = await prisma.company.findFirst({ where: { id: companyId, isActive: true } });
  if (!billedCompany) {
    await rejectManualPurchase(response, { ...requestMeta, status: 400, message: "Empresa nao encontrada ou inativa." });
    return;
  }

  if (!invoiceNumber && !noInvoiceReason && !isSmallExpense) {
    await rejectManualPurchase(response, { ...requestMeta, status: 400, message: "Informe a NF ou o motivo para compra sem NF." });
    return;
  }

  if (isSmallExpense && !smallExpenseTypeId) {
    await rejectManualPurchase(response, { ...requestMeta, status: 400, message: "Informe o tipo de pequeno gasto." });
    return;
  }
  if (isSmallExpense && smallExpenseTypeId) {
    const type = await prisma.smallExpenseType.findFirst({
      where: {
        id: smallExpenseTypeId,
        isActive: true,
        normalizedName: { in: OFFICIAL_SMALL_EXPENSE_NORMALIZED_TYPES }
      }
    });
    if (!type) {
      await rejectManualPurchase(response, { ...requestMeta, status: 400, message: "Tipo de pequeno gasto invalido." });
      return;
    }
  }

  if (isSmallExpense && smallExpenseMoneyOrigin && normalizeText(smallExpenseMoneyOrigin).includes("cartao de credito") && !creditCardId) {
    await rejectManualPurchase(response, { ...requestMeta, status: 400, message: "Selecione o cartao para pequeno gasto no cartao de credito da loja." });
    return;
  }

  if (isSmallExpense && creditCardId) {
    const [openStatement] = await prisma.$queryRaw<Array<{ id: string; status: string }>>`
      SELECT "id", "status"
      FROM "CreditCardStatement"
      WHERE "creditCardId" = ${creditCardId}
        AND "status" IN ('OPEN', 'CHECKED')
        AND ${purchaseDate} >= "closingDate" - INTERVAL '45 days'
        AND ${purchaseDate} <= "dueDate"
      ORDER BY "closingDate" DESC
      LIMIT 1
    `;
    if (!openStatement) {
      await rejectManualPurchase(response, { ...requestMeta, status: 400, message: "Nao ha fatura aberta para este cartao/periodo. Abra a fatura antes de salvar." });
      return;
    }
  }

  let paymentMethodType: string | null = null;
  if (paymentMethodId) {
    const [pmRow] = await prisma.$queryRaw<Array<{ type: string }>>`
      SELECT "type" FROM "PaymentMethod" WHERE "id" = ${paymentMethodId} LIMIT 1
    `;
    paymentMethodType = pmRow?.type ?? null;
  }
  const isNormalCreditCard = !isSmallExpense && paymentMethodType === "CREDIT_CARD";
  // Pago do bolso de um funcionario: a compra fica com a loja e a data dela e vai
  // para o reembolso da pessoa, que gera o titulo ao ser fechado. Sem parcela aqui.
  const isReimbursement = paymentMethodType === REIMBURSEMENT_PAYMENT_TYPE;
  // Funcionario que ainda nao tem cadastro de fornecedor: cria agora, pelo CPF.
  const reimbursementPayeeId = !isReimbursement ? null
    : reimbursementPayeeInput ?? (reimbursementEmployeeId ? await fornecedorDoFuncionarioComPermissao(user as SessionUser, reimbursementEmployeeId) : null);
  if (isReimbursement && !reimbursementPayeeId) {
    await rejectManualPurchase(response, { ...requestMeta, status: 400, message: "Informe quem pagou a compra (reembolso)." });
    return;
  }
  if (isReimbursement && creditCardId) {
    await rejectManualPurchase(response, { ...requestMeta, status: 400, message: "Compra de reembolso nao vai para fatura de cartao." });
    return;
  }
  if (reimbursementPayeeId) await validarQuemPagou(prisma, reimbursementPayeeId, supplierId);

  const [supplierBillingRow] = await prisma.$queryRaw<Array<{ billingMode: string }>>`
    SELECT "billingMode" FROM "Supplier" WHERE "id" = ${supplierId} LIMIT 1
  `;
  const isCycleSupplier = !isSmallExpense && !isNormalCreditCard && !isReimbursement && supplierBillingRow?.billingMode === "CYCLE";

  if (isNormalCreditCard && !creditCardId) {
    await rejectManualPurchase(response, { ...requestMeta, status: 400, message: "Selecione o cartao para compras no cartao de credito." });
    return;
  }

  if (validItems.length === 0) {
    await rejectManualPurchase(response, { ...requestMeta, status: 400, message: "Informe ao menos um item." });
    return;
  }

  const invalidItem = validItems.find((item) => !item.productId || !item.unit || item.quantity <= 0 || item.unitPrice < 0);
  if (invalidItem) {
    await rejectManualPurchase(response, { ...requestMeta, status: 400, message: "Produto, unidade, quantidade maior que zero e valor unitario valido sao obrigatorios." });
    return;
  }

  const itemTotal = validItems.reduce((sum, item) => sum + item.totalPrice, 0);
  if (cents(itemTotal) !== cents(totalAmount)) {
    await rejectManualPurchase(response, { ...requestMeta, status: 400, message: "Total dos itens nao bate com o total da compra.", action: "BLOCK_PURCHASE_TOTAL_DIVERGENCE" });
    return;
  }

  let installments = isReimbursement ? [] : parseManualInstallmentPayload(request.body.installments ?? request.body.dueDates, totalAmount);
  const basePaymentMethodName = getPaymentMethodBaseName(paymentMethodName) ?? paymentMethodName;
  const effectiveSmallExpenseOrigin = smallExpenseMoneyOrigin ?? basePaymentMethodName ?? "Forma de pagamento informada";
  const effectiveSmallExpenseResponsible = smallExpenseResponsibleName ?? user.name;
  const effectiveSmallExpenseAuthorizedBy = smallExpenseAuthorizedBy ?? user.name;
  const effectiveSmallExpenseNotes = smallExpenseNotes ?? "Pequeno gasto lancado de forma simplificada.";
  const originNormalized = normalizeText(effectiveSmallExpenseOrigin);
  const allowsInstallments = paymentMethodAllowsInstallments({ name: basePaymentMethodName });
  const paymentAllowsNoInstallments = isSmallExpense
    ? (creditCardId !== null || [
        "caixa",
        "dinheiro",
        "pix",
        "cartao de debito",
        "cartao debito",
        "cartao de credito da loja",
        "cartao de credito",
        "cartao credito"
      ].includes(originNormalized))
    : false;
  if (!isSmallExpense && !isNormalCreditCard && !isCycleSupplier && !isReimbursement && installments.length === 0) {
    await rejectManualPurchase(response, { ...requestMeta, status: 400, message: "Informe os vencimentos conforme a forma de pagamento." });
    return;
  }
  if (!isSmallExpense && !isNormalCreditCard && !isCycleSupplier && !allowsInstallments && installments.length > 1) {
    await rejectManualPurchase(response, { ...requestMeta, status: 400, message: "A forma de pagamento selecionada nao permite mais de uma parcela." });
    return;
  }

  if ((isSmallExpense && creditCardId) && installments.length > 0) {
    await rejectManualPurchase(response, { ...requestMeta, status: 400, message: "Compra no cartao de credito nao deve gerar parcelas avulsas; os itens vao para a fatura do cartao." });
    return;
  }

  if (isSmallExpense && !isReimbursement && installments.length === 0 && ["caixa", "dinheiro", "pix", "cartao de debito", "cartao debito"].includes(originNormalized)) {
    installments = [
      {
        installment: 1,
        dueDate: purchaseDate,
        rawValue: formatDateValue(purchaseDate),
        amount: new Prisma.Decimal(totalAmount),
        paymentMethodId,
        paymentMethodName: basePaymentMethodName ?? effectiveSmallExpenseOrigin,
        status: "PAID",
        paidDate: purchaseDate,
        paidAmount: new Prisma.Decimal(totalAmount)
      }
    ];
  }

  if (installments.length) {
    const installmentTotal = installments.reduce((sum, installment) => sum + Number(installment.amount ?? 0), 0);
    if (cents(installmentTotal) !== cents(totalAmount)) {
      await rejectManualPurchase(response, { ...requestMeta, status: 400, message: "Total das parcelas deve bater com o total dos itens.", action: "BLOCK_PURCHASE_INSTALLMENT_DIVERGENCE" });
      return;
    }
    if (installments.some((installment) => !installment.dueDate)) {
      await rejectManualPurchase(response, { ...requestMeta, status: 400, message: "Todas as parcelas precisam de vencimento." });
      return;
    }
  }

  const duplicateCheck = await findPurchaseReferenceMatches(prisma, {
    supplierId,
    invoiceNumber,
    purchaseOrderNumber
  });
  const duplicate = duplicateCheck.activeDuplicate;

  if (duplicate) {
    await auditLog({
      userId: user.id,
      action: "BLOCK_DUPLICATE_PURCHASE",
      entity: "Purchase",
      entityId: String(duplicate.id),
      newValue: {
        ...request.body,
        duplicate: duplicatePurchaseResponse(duplicate)
      },
      ipAddress: requestIp(request),
      userAgent: String(request.headers["user-agent"] ?? "")
    });
    response.status(409).json({
      message: "Ja existe uma compra ativa para este fornecedor com esta NF/pedido.",
      existingPurchase: duplicatePurchaseResponse(duplicate),
      cancelledPurchase: duplicateCheck.cancelledDuplicate ? duplicatePurchaseResponse(duplicateCheck.cancelledDuplicate) : null
    });
    return;
  }

  const inventoryEntries: Array<{ productId: string; purchaseItemId: string; quantity: number; unit: string | null; unitMeasureId: string | null; totalCost: number }> = [];
  const result = await prisma.$transaction(async (tx) => {
    const purchaseNumber = await getNextPurchaseNumber(tx, purchaseDate.getFullYear());
    const purchase = await tx.purchase.create({
      data: {
        purchaseDate,
        receivedAt: (receivedAt && !isNaN(receivedAt.getTime())) ? receivedAt : null,
        cardChargeDate,
        competenceMonth: competenceDate.getMonth() + 1,
        competenceYear: competenceDate.getFullYear(),
        supplierId,
        invoiceNumber,
        purchaseOrderNumber,
        normalizedInvoiceNumber,
        normalizedPurchaseOrderNumber,
        noInvoiceReason: noInvoiceReason || null,
        rawSupplierCode: request.body.rawSupplierCode || null,
        paymentMethod: basePaymentMethodName,
        paymentMethodId,
        creditCardId,
        reimbursementPayeeId,
        totalAmount: new Prisma.Decimal(totalAmount),
        isSmallExpense,
        smallExpenseTypeId,
        smallExpenseResponsibleName: isSmallExpense ? effectiveSmallExpenseResponsible : null,
        smallExpenseAuthorizedBy: isSmallExpense ? effectiveSmallExpenseAuthorizedBy : null,
        smallExpenseMoneyOrigin: isSmallExpense ? effectiveSmallExpenseOrigin : null,
        smallExpenseNotes: isSmallExpense ? effectiveSmallExpenseNotes : null,
        rawRow: request.body as Prisma.InputJsonValue,
        // De onde esta compra veio. A importacao de Excel ja usava este campo; a
        // leitura de documentos manda "doc-intake:<arquivos>". Serve para listar
        // — e, se preciso, reverter — tudo que entrou por um caminho especifico.
        sourceFile,
        companyId
      }
    });
    await tx.$executeRaw`
      UPDATE "Purchase"
      SET "purchaseNumber" = ${purchaseNumber},
          "workflowStatus" = ${request.body.workflowStatus || "draft"}
      WHERE "id" = ${purchase.id}
    `;

    for (const item of validItems) {
      const purchaseItem = await tx.purchaseItem.create({
        data: {
          purchaseId: purchase.id,
          productId: item.productId,
          rawProductCode: item.rawProductCode,
          rawProductName: item.rawProductName,
          unit: item.unit,
          unitMeasureId: item.unitMeasureId,
          quantity: new Prisma.Decimal(item.quantity),
          unitPrice: new Prisma.Decimal(item.unitPrice),
          totalPrice: new Prisma.Decimal(item.totalPrice),
          rawCategory: item.rawCategory,
          rawSubcategory: item.rawSubcategory
        }
      });
      inventoryEntries.push({
        productId: item.productId,
        purchaseItemId: purchaseItem.id,
        quantity: item.quantity,
        unit: item.unit,
        unitMeasureId: item.unitMeasureId,
        totalCost: item.totalPrice
      });
      await tx.auditLog.create({
        data: {
          id: crypto.randomUUID(),
          userId: user.id,
          action: "ADD_PURCHASE_ITEM",
          entity: "PurchaseItem",
          entityId: purchaseItem.id,
          newValue: item as Prisma.InputJsonValue
        }
      });
    }

    if (installments.length && !isCycleSupplier) {
      await tx.paymentInstallment.createMany({
        data: installments.map((installment) => ({
          purchaseId: purchase.id,
          dueDate: installment.dueDate,
          amount: installment.amount,
          installment: installment.installment,
          paymentMethodId: installment.paymentMethodId ?? paymentMethodId,
          paymentMethodName: installment.paymentMethodName ?? basePaymentMethodName,
          status: installment.status ?? "OPEN",
          paidDate: installment.paidDate ?? null,
          paidAmount: installment.paidAmount ?? null,
          rawValue: installment.rawValue,
          sourceType: "DIRECT"
        }))
      });
      await tx.auditLog.create({
        data: {
          id: crypto.randomUUID(),
          userId: user.id,
          action: "CREATE_PAYABLE_TITLES",
          entity: "PaymentInstallment",
          entityId: purchase.id,
          newValue: installments.map((installment) => ({
            ...installment,
            amount: String(installment.amount)
          })) as Prisma.InputJsonValue
        }
      });
    }

    if (isCycleSupplier) {
      const cycleId = await findOrCreateOpenCycle(tx, supplierId, user.id, purchaseDate);
      await addPurchaseToCycle(tx, {
        cycleId,
        purchaseId: purchase.id,
        amount: totalAmount,
        purchaseDate,
        invoiceNumber
      });
      await tx.auditLog.create({
        data: {
          id: crypto.randomUUID(),
          userId: user.id,
          action: "ADD_TO_SUPPLIER_CYCLE",
          entity: "SupplierBillingCycle",
          entityId: cycleId,
          newValue: { purchaseId: purchase.id, amount: totalAmount } as Prisma.InputJsonValue
        }
      });
    }

    await sincronizarCompraNoReembolso(tx, { purchaseId: purchase.id, payeeId: reimbursementPayeeId, amount: totalAmount, purchaseDate, userId: user.id });

    if (creditCardId) {
      const [supplierRow] = await tx.$queryRaw<Array<{ name: string }>>`
        SELECT "name" FROM "Supplier" WHERE "id" = ${supplierId} LIMIT 1
      `;
      const supplierName = supplierRow?.name ?? "Fornecedor";
      const firstItem = validItems[0];

      if (isNormalCreditCard) {
        const desc = invoiceNumber
          ? `NF ${invoiceNumber} — ${supplierName}`
          : (firstItem?.rawProductName ? `${firstItem.rawProductName} — ${supplierName}` : supplierName);
        await syncCardStatementItemsForPurchase(tx, {
          purchaseId: purchase.id,
          cardId: creditCardId,
          purchaseDate: dataNoCartao,
          description: desc,
          supplierName,
          totalAmount,
          numberOfInstallments,
          categoryName: firstItem?.rawCategory ?? null,
          notes: paymentMethodName ?? null,
          cardFinalId: request.body.creditCardFinalId ? String(request.body.creditCardFinalId) : null
        });
      } else if (isSmallExpense) {
        await syncCardStatementItemForPurchase(tx, {
          purchaseId: purchase.id,
          cardId: creditCardId,
          purchaseDate: dataNoCartao,
          description: firstItem?.rawProductName || invoiceNumber || purchaseNumber || "Pequeno gasto no cartao",
          supplierName,
          value: totalAmount,
          categoryName: firstItem?.rawCategory ?? null,
          smallExpenseTypeId,
          responsibleName: effectiveSmallExpenseResponsible,
          notes: effectiveSmallExpenseNotes
        });
      }
    }

    return { id: purchase.id, purchaseNumber };
  });

  if (String(request.body.workflowStatus ?? "confirmed") === "confirmed") {
    for (const entry of inventoryEntries) {
      await recordPurchaseInventoryEntry(entry);
    }
  }

  await auditLog({
    userId: user.id,
    action: isSmallExpense ? "CREATE_SMALL_EXPENSE" : "CREATE_MANUAL_PURCHASE",
    entity: "Purchase",
    entityId: result.id,
    newValue: { ...request.body, purchaseNumber: result.purchaseNumber },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });

  if (request.body.paymentDifferenceReason) {
    await auditLog({
      userId: user.id,
      action: "AUTHORIZE_PURCHASE_INSTALLMENT_DIVERGENCE",
      entity: "Purchase",
      entityId: result.id,
      newValue: {
        reason: request.body.paymentDifferenceReason,
        totalAmount,
        installmentTotal: installments.reduce((sum, installment) => sum + Number(installment.amount ?? 0), 0)
      },
      ipAddress: requestIp(request),
      userAgent: String(request.headers["user-agent"] ?? "")
    });
  }

  response.status(201).json(result);
  } catch (error) {
    if (error instanceof ReimbursementError) {
      response.status(error.status).json({ message: error.message });
      return;
    }
    if (isPurchaseReferenceUniqueError(error)) {
      const duplicateCheck = await findPurchaseReferenceMatches(prisma, { supplierId, invoiceNumber, purchaseOrderNumber });
      const duplicate = duplicateCheck.activeDuplicate ?? duplicateCheck.cancelledDuplicate;
      await auditLog({
        userId: user.id,
        action: "BLOCK_DUPLICATE_PURCHASE",
        entity: "Purchase",
        entityId: duplicate?.id ? String(duplicate.id) : undefined,
        newValue: { body: request.body, reason: "unique_index_conflict" },
        ipAddress: requestIp(request),
        userAgent: String(request.headers["user-agent"] ?? "")
      }).catch(() => undefined);
      response.status(409).json({
        message: "Ja existe uma compra ativa para este fornecedor com esta NF/pedido.",
        existingPurchase: duplicateCheck.activeDuplicate ? duplicatePurchaseResponse(duplicateCheck.activeDuplicate) : null,
        cancelledPurchase: duplicateCheck.cancelledDuplicate ? duplicatePurchaseResponse(duplicateCheck.cancelledDuplicate) : null
      });
      return;
    }

    const message = safeErrorMessage(error, "Erro inesperado ao salvar compra.");
    await auditLog({
      userId: user.id,
      action: "MANUAL_PURCHASE_NOT_SAVED",
      entity: "Purchase",
      newValue: { message, body: request.body },
      ipAddress: requestIp(request),
      userAgent: String(request.headers["user-agent"] ?? "")
    }).catch(() => undefined);
    response.status(500).json({ message });
  }
});

// ─── Revisao de embalagens ──────────────────────────────────────────────────
// Linhas de compra em que o "UN" da nota e na verdade um pacote/caixa: o preco
// por unidade destoa 10x ou mais da compra mais barata do mesmo produto. Quem
// revisa escolhe, linha a linha, a embalagem (PCT com 50 UN...) ou confirma que
// era avulso. O total da nota nunca muda: a conversao so redistribui a mesma
// despesa por outra quantidade.
purchaseRouter.get("/embalagens/revisao", async (request, response) => {
  const user = await requireMenuPermission(request, response);
  if (!user) return;
  try {
    const linhas = await prisma.$queryRaw<Array<{
      itemId: string; productId: string; produto: string; unidadeDeContagem: string | null;
      data: Date; fornecedor: string | null; notaFiscal: string | null; purchaseId: string;
      quantidade: Prisma.Decimal; unidade: string | null; total: Prisma.Decimal;
      precoUnitario: Prisma.Decimal | null; fator: Prisma.Decimal | null; revisada: boolean;
    }>>`
      SELECT pi."id" AS "itemId", pr."id" AS "productId", pr."name" AS produto,
             COALESCE(pr."stockUnit", pr."unit") AS "unidadeDeContagem",
             COALESCE(p."receivedAt", p."purchaseDate") AS data, s."name" AS fornecedor,
             p."invoiceNumber" AS "notaFiscal", p."id" AS "purchaseId",
             pi."quantity" AS quantidade, pi."unit" AS unidade, pi."totalPrice" AS total,
             COALESCE(pi."convertedUnitPrice", pi."totalPrice" / NULLIF(pi."quantity", 0)) AS "precoUnitario",
             pi."conversionFactorUsed" AS fator,
             (pi."packagingReviewedAt" IS NOT NULL) AS revisada
      FROM "PurchaseItem" pi
      JOIN "Purchase" p ON p."id" = pi."purchaseId"
      JOIN "Product" pr ON pr."id" = pi."productId"
      LEFT JOIN "Supplier" s ON s."id" = p."supplierId"
      WHERE p."status" = 'ACTIVE' AND pr."isActive" = true AND pr."controlsStock" = true
        AND pi."totalPrice" > 0 AND pi."quantity" > 0
    `;
    const conversoes = await prisma.$queryRaw<Array<{ productId: string; fromUnit: string; toUnit: string; factor: Prisma.Decimal }>>`
      SELECT "productId", "fromUnit", "toUnit", "factor" FROM "ProductUnitConversion" WHERE "isActive" = true
    `;
    const porProduto = new Map<string, typeof linhas>();
    for (const linha of linhas) {
      const lista = porProduto.get(linha.productId) ?? [];
      lista.push(linha);
      porProduto.set(linha.productId, lista);
    }
    const produtos = [...porProduto.values()].flatMap((lista) => {
      const doProduto = conversoes
        .filter((c) => c.productId === lista[0].productId)
        .map((c) => ({ fromUnit: c.fromUnit, toUnit: c.toUnit, factor: Number(c.factor) }));
      // Preco por unidade de CONTAGEM: 50 L viram 1 BARRIL antes de comparar com o barril de R$ 675.
      const comPreco = lista.map((l) => {
        const na = precoNaContagem({
          total: Number(l.total), quantidade: Number(l.quantidade), unidadeDaNota: l.unidade,
          unidadeDeContagem: l.unidadeDeContagem, precoGravado: l.precoUnitario == null ? null : Number(l.precoUnitario), conversoes: doProduto
        });
        return { ...l, id: l.itemId, precoUnitario: na.precoUnitario, quantidadeNaContagem: na.quantidadeNaContagem, converteSozinho: na.converteSozinho, revisada: l.revisada };
      });
      const suspeitas = linhasSuspeitas(comPreco);
      if (!suspeitas.length) return [];
      const referencia = precoDeReferencia(comPreco);
      const primeiro = lista[0];
      return [{
        productId: primeiro.productId,
        produto: primeiro.produto,
        unidadeDeContagem: normalizarUnidade(primeiro.unidadeDeContagem) || "UN",
        precoDeReferencia: referencia,
        embalagens: conversoes
          .filter((c) => c.productId === primeiro.productId)
          .map((c) => ({ unidade: c.fromUnit, para: c.toUnit, fator: Number(c.factor) })),
        sugestaoDoNome: detectarEmbalagem(primeiro.produto).slice(0, 2),
        // Valor que a confusao colocaria a mais no estoque: o que a linha
        // suspeita pagou, menos o que valeria pelo preco de referencia.
        excesso: suspeitas.reduce((soma, l) => soma + Number(l.total) - l.quantidadeNaContagem * (referencia ?? 0), 0),
        linhas: comPreco
          .sort((a, b) => b.data.getTime() - a.data.getTime())
          .map((l) => ({
            itemId: l.itemId,
            purchaseId: l.purchaseId,
            data: l.data,
            fornecedor: l.fornecedor,
            notaFiscal: l.notaFiscal,
            quantidade: Number(l.quantidade),
            unidade: l.unidade,
            total: Number(l.total),
            precoUnitario: l.precoUnitario,
            fator: l.fator == null ? null : Number(l.fator),
            revisada: l.revisada,
            suspeita: !l.revisada && !l.converteSozinho && pareceEmbalagem(l.precoUnitario, referencia),
            fatorSugerido: !l.converteSozinho && pareceEmbalagem(l.precoUnitario, referencia) ? fatorSugeridoPeloPreco(l.precoUnitario, referencia) : null
          }))
      }];
    }).sort((a, b) => b.excesso - a.excesso);
    response.json({ produtos });
  } catch (error) {
    response.status(500).json({ message: safeErrorMessage(error, "Erro ao montar a revisao de embalagens.") });
  }
});

// Preco normal por unidade de contagem dos produtos da nota que esta sendo
// lancada: a tela avisa quando a linha custa 10x ou mais (pacote lancado como
// unidade) antes de salvar, em vez de o erro aparecer so no inventario.
purchaseRouter.get("/embalagens/precos-normais", async (request, response) => {
  const user = await requireMenuPermission(request, response);
  if (!user) return;
  const ids = String(request.query.ids ?? "").split(",").map((id) => id.trim()).filter(Boolean).slice(0, 300);
  if (!ids.length) {
    response.json({ precos: {} });
    return;
  }
  try {
    const linhas = await prisma.$queryRaw<Array<{ productId: string; unidadeDeContagem: string | null; preco: Prisma.Decimal | null }>>`
      SELECT pi."productId", COALESCE(pr."stockUnit", pr."unit") AS "unidadeDeContagem",
             COALESCE(pi."convertedUnitPrice", pi."totalPrice" / NULLIF(pi."quantity", 0)) AS preco
      FROM "PurchaseItem" pi
      JOIN "Purchase" p ON p."id" = pi."purchaseId"
      JOIN "Product" pr ON pr."id" = pi."productId"
      WHERE pi."productId" IN (${Prisma.join(ids)})
        AND p."status" = 'ACTIVE' AND pi."totalPrice" > 0 AND pi."quantity" > 0
        AND COALESCE(p."receivedAt", p."purchaseDate") >= CURRENT_DATE - INTERVAL '12 months'
    `;
    const porProduto = new Map<string, { unidade: string; precos: number[] }>();
    for (const linha of linhas) {
      const atual = porProduto.get(linha.productId) ?? { unidade: normalizarUnidade(linha.unidadeDeContagem) || "UN", precos: [] };
      atual.precos.push(Number(linha.preco ?? 0));
      porProduto.set(linha.productId, atual);
    }
    const precos = Object.fromEntries([...porProduto.entries()].map(([productId, { unidade, precos: lista }]) => [
      productId,
      { precoNormal: precoNormal(lista), unidade, compras: lista.length }
    ]));
    response.json({ precos });
  } catch (error) {
    response.status(500).json({ message: safeErrorMessage(error, "Erro ao buscar precos de referencia.") });
  }
});

purchaseRouter.post("/embalagens/aplicar", async (request, response) => {
  const user = await requireMenuPermission(request, response);
  if (!user) return;
  const pedidos = Array.isArray(request.body?.itens) ? request.body.itens as Array<Record<string, unknown>> : [];
  // Registra a chegada do pedido: em 08/10 a aplicacao falhou duas vezes sem
  // deixar rastro nenhum, e sem o motivo nao havia como diagnosticar.
  await auditLog({
    userId: user.id, action: "REVIEW_PURCHASE_ITEM_PACKAGING_REQUESTED", entity: "PurchaseItem", entityId: null,
    newValue: { linhas: pedidos.length, itens: pedidos.slice(0, 50) } as Prisma.InputJsonValue
  });
  if (!pedidos.length) {
    response.status(400).json({ message: "Nenhuma linha para aplicar." });
    return;
  }
  try {
    const resultado: Array<{ itemId: string; quantidade: number | null; unidade: string | null }> = [];
    for (const pedido of pedidos) {
      const itemId = String(pedido.itemId ?? "");
      const [linha] = await prisma.$queryRaw<Array<{
        id: string; productId: string | null; quantity: Prisma.Decimal; unit: string | null; totalPrice: Prisma.Decimal;
        data: Date; unidadeDeContagem: string | null; produto: string | null;
      }>>`
        SELECT pi."id", pi."productId", pi."quantity", pi."unit", pi."totalPrice",
               COALESCE(p."receivedAt", p."purchaseDate") AS data,
               COALESCE(pr."stockUnit", pr."unit") AS "unidadeDeContagem", pr."name" AS produto
        FROM "PurchaseItem" pi
        JOIN "Purchase" p ON p."id" = pi."purchaseId"
        LEFT JOIN "Product" pr ON pr."id" = pi."productId"
        WHERE pi."id" = ${itemId} AND p."status" = 'ACTIVE'
      `;
      if (!linha || !linha.productId) throw new Error("Linha de compra nao encontrada (ou compra cancelada).");
      const contagem = normalizarUnidade(linha.unidadeDeContagem) || "UN";
      const escolha = validarEmbalagem(pedido, contagem);
      if (!escolha.ok) throw new Error(`${linha.produto ?? "Produto"}: ${escolha.erro}`);
      // Muda a quantidade na unidade de contagem do mes da compra (o total nao).
      await assertPeriodWritableForDate(linha.data, "Revisao de embalagem da compra");

      if (escolha.avulso) {
        await prisma.$executeRaw`
          UPDATE "PurchaseItem" SET "packagingReviewedAt" = CURRENT_TIMESTAMP, "packagingReviewedByUserId" = ${user.id}
          WHERE "id" = ${itemId}
        `;
      } else {
        await prisma.$executeRaw`
          INSERT INTO "ProductUnitConversion" ("id", "productId", "fromUnit", "toUnit", "factor", "isActive", "notes", "updatedAt")
          VALUES (${crypto.randomUUID()}, ${linha.productId}, ${escolha.unidade}, ${contagem}, ${escolha.fator}, true, 'Cadastrado na revisao de embalagens.', CURRENT_TIMESTAMP)
          ON CONFLICT ("productId", "fromUnit", "toUnit") DO UPDATE
          SET "factor" = EXCLUDED."factor", "isActive" = true, "updatedAt" = CURRENT_TIMESTAMP
        `;
        await prisma.$executeRaw`
          UPDATE "PurchaseItem"
          SET "unit" = ${escolha.unidade},
              "unitMeasureId" = (SELECT "id" FROM "UnitMeasure" WHERE "code" = ${escolha.unidade} LIMIT 1),
              "packagingReviewedAt" = CURRENT_TIMESTAMP, "packagingReviewedByUserId" = ${user.id}
          WHERE "id" = ${itemId}
        `;
      }
      const gravado = await gravarConversaoDoItemDeCompra({
        productId: linha.productId,
        purchaseItemId: itemId,
        quantity: Number(linha.quantity),
        unit: escolha.avulso ? linha.unit : escolha.unidade,
        totalCost: Number(linha.totalPrice)
      });
      await auditLog({
        userId: user.id, action: "REVIEW_PURCHASE_ITEM_PACKAGING", entity: "PurchaseItem", entityId: itemId,
        previousValue: { unidade: linha.unit, quantidade: Number(linha.quantity) },
        newValue: escolha.avulso
          ? { avulso: true }
          : { unidade: escolha.unidade, fator: escolha.fator, quantidadeNaContagem: gravado?.conversao.convertedQuantity ?? null }
      });
      resultado.push({ itemId, quantidade: gravado?.conversao.convertedQuantity ?? null, unidade: gravado?.conversao.convertedUnit ?? null });
    }
    response.json({ aplicados: resultado });
  } catch (error) {
    const message = safeErrorMessage(error, "Erro ao aplicar a embalagem.");
    await auditLog({
      userId: user.id, action: "REVIEW_PURCHASE_ITEM_PACKAGING_FAILED", entity: "PurchaseItem", entityId: null,
      newValue: { message, itens: pedidos.slice(0, 50) } as Prisma.InputJsonValue
    }).catch(() => undefined);
    response.status(400).json({ message });
  }
});

purchaseRouter.put("/:id", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const previous = await getPurchaseDetail(request.params.id);
  if (!previous) {
    response.status(404).json({ message: "Compra nao encontrada." });
    return;
  }
  const previousRecord = previous as Record<string, unknown> & { items: Array<Record<string, unknown>> };
  if (previousRecord.status === "CANCELLED") {
    response.status(400).json({ message: "Compra cancelada nao pode ser editada." });
    return;
  }

  // Editar apaga e recria as parcelas nas faturas. Em fatura fechada ou paga o titulo do Contas a
  // pagar nao acompanha: recusado, a fatura precisa ser reaberta (com justificativa) antes.
  const recusaEdicao = mensagemDeFaturaTravada(await faturasTravadasDaCompra(request.params.id), "editar");
  if (recusaEdicao) {
    response.status(409).json({ message: recusaEdicao });
    return;
  }
  const doParcelamento = await parcelamentoDaCompra(request.params.id);
  if (doParcelamento) {
    response.status(409).json({ message: mensagemCompraDeParcelamento(doParcelamento, "editar") });
    return;
  }

  const currentSupplierId = String(previousRecord.supplierId);
  const nextSupplierId = asNullableText(request.body.supplierId) ?? currentSupplierId;
  if (nextSupplierId !== currentSupplierId && !asNullableText(request.body.supplierChangeReason)) {
    response.status(400).json({ message: "Motivo obrigatorio para alterar fornecedor." });
    return;
  }

  let invoiceNumber: string | null = null;
  let purchaseOrderNumber: string | null = null;

  try {
  const purchaseDate = parseLocalDateInput(request.body.purchaseDate);
  const receivedAtEdit = request.body.receivedAt ? parseLocalDateInput(request.body.receivedAt) : null;
  const cardChargeDate = lerDataDaCobrancaNoCartao(request.body.cardChargeDate);
  const dataNoCartao = cardChargeDate ?? purchaseDate;
  const competenceDateEdit = (receivedAtEdit && !isNaN(receivedAtEdit.getTime())) ? receivedAtEdit : purchaseDate;
  const previousCompetenceDate = previousRecord.receivedAt
    ? parseDate(previousRecord.receivedAt)
    : parseDate(previousRecord.purchaseDate);
  if (previousCompetenceDate) {
    await assertPeriodWritableForDate(previousCompetenceDate, "Edicao de compra");
  }
  await assertPeriodWritableForDate(competenceDateEdit, "Edicao de compra");
  invoiceNumber = cleanPurchaseReference(request.body.invoiceNumber);
  purchaseOrderNumber = cleanPurchaseReference(request.body.purchaseOrderNumber);
  const normalizedInvoiceNumber = normalizePurchaseReference(invoiceNumber) || null;
  const normalizedPurchaseOrderNumber = normalizePurchaseReference(purchaseOrderNumber) || null;
  const noInvoiceReason = asNullableText(request.body.noInvoiceReason);
  const items: Record<string, unknown>[] = Array.isArray(request.body.items) ? request.body.items : [];
  const paymentMethodId = asNullableText(request.body.paymentMethodId);
  const paymentMethodName = asNullableText(request.body.paymentMethod);
  const isSmallExpense = Boolean(request.body.isSmallExpense);
  const smallExpenseTypeId = asNullableText(request.body.smallExpenseTypeId);
  const smallExpenseResponsibleName = asNullableText(request.body.smallExpenseResponsibleName);
  const smallExpenseAuthorizedBy = asNullableText(request.body.smallExpenseAuthorizedBy);
  const smallExpenseMoneyOrigin = asNullableText(request.body.smallExpenseMoneyOrigin);
  const smallExpenseNotes = asNullableText(request.body.smallExpenseNotes ?? request.body.notes);
  const creditCardId = asNullableText(request.body.creditCardId);
  const reimbursementPayeeInput = asNullableText(request.body.reimbursementPayeeId);
  const reimbursementEmployeeId = asNullableText(request.body.reimbursementEmployeeId);
  const numberOfInstallments = Math.max(1, Math.floor(Number(request.body.numberOfInstallments ?? 1)));
  const validItems = items.map((item) => ({
    productId: String(item.productId ?? "").trim(),
    rawProductCode: asNullableText(item.rawProductCode),
    rawProductName: String(item.rawProductName ?? item.productName ?? "Produto").trim(),
    unit: asNullableText(item.unit)?.toUpperCase() ?? null,
    unitMeasureId: asNullableText(item.unitMeasureId),
    quantity: Number(item.quantity ?? 0),
    unitPrice: Number(item.unitPrice ?? 0),
    totalPrice: Number(item.totalPrice ?? 0),
    rawCategory: asNullableText(item.rawCategory),
    rawSubcategory: asNullableText(item.rawSubcategory)
  }));
  const invalidItem = validItems.find((item) => !item.productId || !item.unit || item.quantity <= 0 || item.unitPrice < 0);
  if (dataDeCompraAbsurda(purchaseDate)) {
    response.status(400).json({
      message: `Data da compra (${purchaseDate.toISOString().slice(0, 10)}) esta mais de ${LIMITE_DATA_FUTURA_MESES} meses no futuro. Confira o ano.`
    });
    return;
  }
  if (Number.isNaN(purchaseDate.getTime()) || validItems.length === 0 || invalidItem) {
    response.status(400).json({ message: "Data, NF e itens validos sao obrigatorios para editar." });
    return;
  }

  const companyIdEdit = request.body.companyId ? String(request.body.companyId) : null;
  if (!companyIdEdit) {
    response.status(400).json({ message: "Informe a empresa em que a nota foi faturada." });
    return;
  }
  const billedCompanyEdit = await prisma.company.findFirst({ where: { id: companyIdEdit, isActive: true } });
  if (!billedCompanyEdit) {
    response.status(400).json({ message: "Empresa nao encontrada ou inativa." });
    return;
  }

  if (!invoiceNumber && !noInvoiceReason && !isSmallExpense) {
    response.status(400).json({ message: "Informe a NF ou o motivo para compra sem NF." });
    return;
  }

  if (isSmallExpense && !smallExpenseTypeId) {
    response.status(400).json({ message: "Informe o tipo de pequeno gasto." });
    return;
  }
  if (isSmallExpense && smallExpenseTypeId) {
    const type = await prisma.smallExpenseType.findFirst({
      where: {
        id: smallExpenseTypeId,
        isActive: true,
        normalizedName: { in: OFFICIAL_SMALL_EXPENSE_NORMALIZED_TYPES }
      }
    });
    if (!type) {
      response.status(400).json({ message: "Tipo de pequeno gasto invalido." });
      return;
    }
  }

  const totalAmount = validItems.reduce((sum, item) => sum + item.totalPrice, 0);
  let installments = parseManualInstallmentPayload(request.body.installments, totalAmount);
  const basePaymentMethodName = getPaymentMethodBaseName(paymentMethodName) ?? paymentMethodName;
  const effectiveSmallExpenseOrigin = smallExpenseMoneyOrigin ?? basePaymentMethodName ?? "Forma de pagamento informada";
  const effectiveSmallExpenseResponsible = smallExpenseResponsibleName ?? user.name;
  const effectiveSmallExpenseAuthorizedBy = smallExpenseAuthorizedBy ?? user.name;
  const effectiveSmallExpenseNotes = smallExpenseNotes ?? "Pequeno gasto lancado de forma simplificada.";
  const originNormalized = normalizeText(effectiveSmallExpenseOrigin);
  const allowsInstallments = paymentMethodAllowsInstallments({ name: basePaymentMethodName });
  const paymentAllowsNoInstallments = isSmallExpense
    ? (creditCardId !== null || [
        "caixa",
        "dinheiro",
        "pix",
        "cartao de debito",
        "cartao debito",
        "cartao de credito da loja",
        "cartao de credito",
        "cartao credito"
      ].includes(originNormalized))
    : false;
  if (!invoiceNumber && !noInvoiceReason && !isSmallExpense) {
    response.status(400).json({ message: "Informe a NF ou o motivo para compra sem NF." });
    return;
  }
  let updatePaymentMethodType: string | null = null;
  if (paymentMethodId) {
    const [pmRow] = await prisma.$queryRaw<Array<{ type: string }>>`
      SELECT "type" FROM "PaymentMethod" WHERE "id" = ${paymentMethodId} LIMIT 1
    `;
    updatePaymentMethodType = pmRow?.type ?? null;
  }
  const isNormalCreditCard = !isSmallExpense && updatePaymentMethodType === "CREDIT_CARD";
  const isReimbursement = updatePaymentMethodType === REIMBURSEMENT_PAYMENT_TYPE;
  const reimbursementPayeeId = !isReimbursement ? null
    : reimbursementPayeeInput ?? (reimbursementEmployeeId ? await fornecedorDoFuncionarioComPermissao(user as SessionUser, reimbursementEmployeeId) : null);
  if (isReimbursement && !reimbursementPayeeId) {
    response.status(400).json({ message: "Informe quem pagou a compra (reembolso)." });
    return;
  }
  if (isReimbursement && creditCardId) {
    response.status(400).json({ message: "Compra de reembolso nao vai para fatura de cartao." });
    return;
  }
  if (isReimbursement) installments = [];
  if (reimbursementPayeeId) await validarQuemPagou(prisma, reimbursementPayeeId, nextSupplierId);
  // Compra que ja esta num ciclo de fornecedor seria cobrada duas vezes: no titulo do
  // ciclo e no do funcionario. Tirar do ciclo primeiro.
  if (isReimbursement) {
    const [noCiclo] = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "SupplierBillingCycleItem" WHERE "purchaseId" = ${request.params.id} LIMIT 1
    `;
    if (noCiclo) {
      response.status(409).json({ message: "Esta compra esta num ciclo de fornecedor. Tire-a do ciclo em Financeiro > Ciclos de fornecedor antes de marcar como reembolso." });
      return;
    }
  }

  const [nextSupplierBillingRow] = await prisma.$queryRaw<Array<{ billingMode: string }>>`
    SELECT "billingMode" FROM "Supplier" WHERE "id" = ${nextSupplierId} LIMIT 1
  `;
  const isCycleSupplier = !isSmallExpense && !isNormalCreditCard && !isReimbursement && nextSupplierBillingRow?.billingMode === "CYCLE";

  if (isNormalCreditCard && !creditCardId) {
    response.status(400).json({ message: "Selecione o cartao para compras no cartao de credito." });
    return;
  }
  if (!isSmallExpense && !isNormalCreditCard && !isCycleSupplier && !isReimbursement && installments.length === 0) {
    response.status(400).json({ message: "Informe os vencimentos conforme a forma de pagamento." });
    return;
  }
  if (!isSmallExpense && !isNormalCreditCard && !isCycleSupplier && !allowsInstallments && installments.length > 1) {
    response.status(400).json({ message: "A forma de pagamento selecionada nao permite mais de uma parcela." });
    return;
  }

  if ((isSmallExpense && creditCardId) && installments.length > 0) {
    response.status(400).json({ message: "Compra no cartao de credito nao deve gerar parcelas avulsas; os itens vao para a fatura do cartao." });
    return;
  }
  if (isSmallExpense && !isReimbursement && installments.length === 0 && ["caixa", "dinheiro", "pix", "cartao de debito", "cartao debito"].includes(originNormalized)) {
    installments = [
      {
        installment: 1,
        dueDate: purchaseDate,
        rawValue: formatDateValue(purchaseDate),
        amount: new Prisma.Decimal(totalAmount),
        paymentMethodId,
        paymentMethodName: basePaymentMethodName ?? effectiveSmallExpenseOrigin,
        status: "PAID",
        paidDate: purchaseDate,
        paidAmount: new Prisma.Decimal(totalAmount)
      }
    ];
  }
  if (installments.length) {
    const installmentTotal = installments.reduce((sum, installment) => sum + Number(installment.amount ?? 0), 0);
    if (cents(installmentTotal) !== cents(totalAmount)) {
      response.status(400).json({ message: "Total das parcelas deve bater com o total dos itens." });
      return;
    }
  }

  if (isCycleSupplier) {
    const [cycleItemRow] = await prisma.$queryRaw<Array<{ cycleId: string }>>`
      SELECT "cycleId" FROM "SupplierBillingCycleItem" WHERE "purchaseId" = ${request.params.id} LIMIT 1
    `;
    if (cycleItemRow) {
      const [cycleRow] = await prisma.$queryRaw<Array<{ status: string }>>`
        SELECT "status" FROM "SupplierBillingCycle" WHERE "id" = ${cycleItemRow.cycleId} LIMIT 1
      `;
      const cs = cycleRow?.status ?? "OPEN";
      if (cs === "CLOSED" || cs === "PAID") {
        response.status(400).json({
          message: `Esta compra pertence a um ciclo de fornecedor ja ${cs === "PAID" ? "pago" : "fechado"} e nao pode ter valores alterados.`
        });
        return;
      }
    }
  }

  const duplicateCheck = await findPurchaseReferenceMatches(prisma, {
    supplierId: nextSupplierId,
    invoiceNumber,
    purchaseOrderNumber,
    excludePurchaseId: request.params.id
  });
  const duplicate = duplicateCheck.activeDuplicate;
  if (duplicate) {
    await auditLog({
      userId: user.id,
      action: "BLOCK_DUPLICATE_PURCHASE",
      entity: "Purchase",
      entityId: String(duplicate.id),
      previousValue: previous,
      newValue: {
        ...request.body,
        duplicate: duplicatePurchaseResponse(duplicate)
      },
      ipAddress: requestIp(request),
      userAgent: String(request.headers["user-agent"] ?? "")
    });
    response.status(409).json({
      message: "Ja existe uma compra ativa para este fornecedor com esta NF/pedido.",
      existingPurchase: duplicatePurchaseResponse(duplicate),
      cancelledPurchase: duplicateCheck.cancelledDuplicate ? duplicatePurchaseResponse(duplicateCheck.cancelledDuplicate) : null
    });
    return;
  }

  // Decidida dentro da transacao, com as parcelas travadas: uma baixa que entrasse entre
  // a leitura e o delete seria apagada do mesmo jeito.
  let decisaoParcelas: DecisaoParcelas = "RECRIAR";
  const cobrancaSemParcelaPropria = isCycleSupplier || isNormalCreditCard || isReimbursement || Boolean(isSmallExpense && creditCardId);

  const previousItems = Array.isArray(previousRecord.items) ? previousRecord.items : [];
  // A edicao recria os itens; a conversao para a unidade de contagem e
  // recalculada depois da transacao (antes ela sumia e a nota editada voltava
  // a quantidade bruta).
  const itensRecriados: Array<{ id: string; productId: string; quantity: number; unit: string | null; totalPrice: number }> = [];
  await prisma.$transaction(async (tx) => {
    const parcelasAtuais = await tx.$queryRaw<Array<{ dueDate: Date | null; amount: string; status: string; paidDate: Date | null }>>`
      SELECT "dueDate", "amount"::text AS "amount", "status", "paidDate"
      FROM "PaymentInstallment"
      WHERE "purchaseId" = ${request.params.id}
      FOR UPDATE
    `;
    decisaoParcelas = decidirParcelasNaEdicao(parcelasAtuais, installments);
    if (decisaoParcelas === "BLOQUEAR" || (decisaoParcelas === "MANTER" && cobrancaSemParcelaPropria)) {
      throw new EdicaoComParcelaPagaError();
    }

    await tx.purchase.update({
      where: { id: request.params.id },
      data: {
        purchaseDate,
        receivedAt: (receivedAtEdit && !isNaN(receivedAtEdit.getTime())) ? receivedAtEdit : null,
        cardChargeDate,
        competenceMonth: competenceDateEdit.getMonth() + 1,
        competenceYear: competenceDateEdit.getFullYear(),
        supplierId: nextSupplierId,
        invoiceNumber,
        purchaseOrderNumber,
        noInvoiceReason: noInvoiceReason || null,
        paymentMethod: basePaymentMethodName,
        paymentMethodId,
        creditCardId,
        reimbursementPayeeId,
        totalAmount: new Prisma.Decimal(totalAmount),
        normalizedInvoiceNumber,
        normalizedPurchaseOrderNumber,
        isSmallExpense,
        smallExpenseTypeId,
        smallExpenseResponsibleName: isSmallExpense ? effectiveSmallExpenseResponsible : null,
        smallExpenseAuthorizedBy: isSmallExpense ? effectiveSmallExpenseAuthorizedBy : null,
        smallExpenseMoneyOrigin: isSmallExpense ? effectiveSmallExpenseOrigin : null,
        smallExpenseNotes: isSmallExpense ? effectiveSmallExpenseNotes : null,
        rawRow: request.body as Prisma.InputJsonValue,
        companyId: companyIdEdit
      }
    });

    await tx.purchaseItem.deleteMany({ where: { purchaseId: request.params.id } });
    // Parcela paga so e preservada (nao apagada) quando a edicao nao mexe na cobranca.
    if (decisaoParcelas === "RECRIAR") {
      await tx.paymentInstallment.deleteMany({ where: { purchaseId: request.params.id } });
    }
    // A linha antiga some aqui; o cartao (fisico/virtual) dela precisa chegar ao sync abaixo.
    const linhaRemovida = await removeCardStatementItemsForPurchase(request.params.id, tx);

    for (const item of validItems) {
      const created = await tx.purchaseItem.create({
        data: {
          purchaseId: request.params.id,
          productId: item.productId,
          rawProductCode: item.rawProductCode,
          rawProductName: item.rawProductName,
          unit: item.unit,
          unitMeasureId: item.unitMeasureId,
          quantity: new Prisma.Decimal(item.quantity),
          unitPrice: new Prisma.Decimal(item.unitPrice),
          totalPrice: new Prisma.Decimal(item.totalPrice),
          rawCategory: item.rawCategory,
          rawSubcategory: item.rawSubcategory
        }
      });
      itensRecriados.push({ id: created.id, productId: item.productId, quantity: item.quantity, unit: item.unit, totalPrice: item.totalPrice });
      await tx.auditLog.create({
        data: {
          id: crypto.randomUUID(),
          userId: user.id,
          action: "UPDATE_PURCHASE_ITEM",
          entity: "PurchaseItem",
          entityId: created.id,
          newValue: item as Prisma.InputJsonValue
        }
      });
    }

    // MANTER nao recria a parcela: a forma de pagamento planejada acompanha a compra
    // (a forma efetivamente paga fica em paidPaymentMethod*, intacta).
    if (decisaoParcelas === "MANTER" && paymentMethodId) {
      await tx.paymentInstallment.updateMany({
        where: { purchaseId: request.params.id, status: { not: "CANCELLED" } },
        data: { paymentMethodId, paymentMethodName: basePaymentMethodName }
      });
    }

    if (decisaoParcelas === "RECRIAR" && installments.length && !isCycleSupplier) {
      await tx.paymentInstallment.createMany({
        data: installments.map((installment) => ({
          purchaseId: request.params.id,
          dueDate: installment.dueDate,
          amount: installment.amount,
          installment: installment.installment,
          paymentMethodId: installment.paymentMethodId ?? paymentMethodId,
          paymentMethodName: installment.paymentMethodName ?? basePaymentMethodName,
          status: installment.status ?? "OPEN",
          paidDate: installment.paidDate ?? null,
          paidAmount: installment.paidAmount ?? null,
          rawValue: installment.rawValue
        }))
      });
      await tx.auditLog.create({
        data: {
          id: crypto.randomUUID(),
          userId: user.id,
          action: "UPDATE_PAYABLE_TITLES",
          entity: "PaymentInstallment",
          entityId: request.params.id,
          newValue: installments.map((installment) => ({
            ...installment,
            amount: String(installment.amount)
          })) as Prisma.InputJsonValue
        }
      });
    }

    if (isCycleSupplier) {
      const [existingCycleItem] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "SupplierBillingCycleItem" WHERE "purchaseId" = ${request.params.id} LIMIT 1
      `;
      if (existingCycleItem) {
        const cycleUpdateResult = await updatePurchaseInCycle(tx, {
          purchaseId: request.params.id,
          amount: totalAmount,
          purchaseDate,
          invoiceNumber
        });
        if (cycleUpdateResult.blocked) {
          throw new Error(
            `Esta compra pertence a um ciclo de fornecedor ja ${cycleUpdateResult.cycleStatus === "PAID" ? "pago" : "fechado"} e nao pode ter valores alterados.`
          );
        }
      } else {
        const cycleId = await findOrCreateOpenCycle(tx, nextSupplierId, user.id, purchaseDate);
        await addPurchaseToCycle(tx, {
          cycleId,
          purchaseId: request.params.id,
          amount: totalAmount,
          purchaseDate,
          invoiceNumber
        });
      }
    }

    await sincronizarCompraNoReembolso(tx, { purchaseId: request.params.id, payeeId: reimbursementPayeeId, amount: totalAmount, purchaseDate, userId: user.id });

    if (creditCardId) {
      const [supplierRow] = await tx.$queryRaw<Array<{ name: string }>>`
        SELECT "name" FROM "Supplier" WHERE "id" = ${nextSupplierId} LIMIT 1
      `;
      const supplierName = supplierRow?.name ?? "Fornecedor";
      const firstItem = validItems[0];

      if (isNormalCreditCard) {
        const desc = invoiceNumber
          ? `NF ${invoiceNumber} — ${supplierName}`
          : (firstItem?.rawProductName ? `${firstItem.rawProductName} — ${supplierName}` : supplierName);
        await syncCardStatementItemsForPurchase(tx, {
          purchaseId: request.params.id,
          cardId: creditCardId,
          purchaseDate: dataNoCartao,
          description: desc,
          supplierName,
          totalAmount,
          numberOfInstallments,
          categoryName: firstItem?.rawCategory ?? null,
          notes: paymentMethodName ?? null,
          // Cartao escolhido na edicao vale para todas as parcelas; senao cada parcela volta para o que tinha.
          cardFinalId: request.body.creditCardFinalId
            ? String(request.body.creditCardFinalId)
            : (Object.keys(linhaRemovida.finaisPorParcela).length > 0 ? null : linhaRemovida.cardFinalId),
          finaisPorParcela: finaisAoEditar(
            linhaRemovida.finaisPorParcela,
            linhaRemovida.cardFinalId,
            Math.max(0, ...Object.keys(linhaRemovida.finaisPorParcela).map(Number)),
            numberOfInstallments
          ),
          recusarDeslocamento: true
        });
      } else if (isSmallExpense) {
        await syncCardStatementItemForPurchase(tx, {
          purchaseId: request.params.id,
          cardId: creditCardId,
          purchaseDate: dataNoCartao,
          description: firstItem?.rawProductName || invoiceNumber || asNullableText(previousRecord.purchaseNumber) || "Pequeno gasto no cartao",
          supplierName,
          value: totalAmount,
          cardFinalId: linhaRemovida.cardFinalId,
          categoryName: firstItem?.rawCategory ?? null,
          smallExpenseTypeId,
          responsibleName: effectiveSmallExpenseResponsible,
          notes: effectiveSmallExpenseNotes
        });
      }
    }

    for (const productId of [...new Set([...previousItems.map((item) => String(item.productId)), ...validItems.map((item) => item.productId)])]) {
      const previousQty = previousItems
        .filter((item) => String(item.productId) === productId)
        .reduce((sum, item) => sum + Number(item.quantity ?? 0), 0);
      const nextQty = validItems.filter((item) => item.productId === productId).reduce((sum, item) => sum + item.quantity, 0);
      const delta = nextQty - previousQty;
      if (delta === 0) continue;
      await tx.$executeRaw`
        INSERT INTO "InventoryMovement" ("id", "productId", "type", "quantity", "unit", "responsibleUserId", "notes")
        VALUES (${crypto.randomUUID()}, ${productId}, 'ADJUSTMENT', ${delta}, ${validItems.find((item) => item.productId === productId)?.unit ?? null}, ${user.id}, 'Ajuste gerado pela edicao de compra.')
      `;
      // INSERT ... ON CONFLICT, nao UPDATE puro. O movimento de ajuste acima e
      // gravado sempre; se o produto ainda nao tem linha em InventoryStock, um
      // UPDATE simples nao afeta nenhuma linha e o ajuste some — o movimento fica
      // registrado e o saldo nao muda, divergencia que so aparece conferindo os
      // dois. Aconteceu com BATATA DE CARINHAS em 06/07/2026: ajuste de +10,5
      // perdido porque aquele foi o primeiro movimento do produto, antes de
      // qualquer entrada criar a linha de estoque.
      await tx.$executeRaw`
        INSERT INTO "InventoryStock" ("id", "productId", "currentQuantity", "updatedAt")
        VALUES (${crypto.randomUUID()}, ${productId}, ${delta}, CURRENT_TIMESTAMP)
        ON CONFLICT ("productId") DO UPDATE
        SET "currentQuantity" = "InventoryStock"."currentQuantity" + ${delta},
            "updatedAt" = CURRENT_TIMESTAMP
      `;
    }

    await tx.auditLog.create({
      data: {
        id: crypto.randomUUID(),
        userId: user.id,
        action: isSmallExpense ? "UPDATE_SMALL_EXPENSE" : "UPDATE_PURCHASE",
        entity: "Purchase",
        entityId: request.params.id,
        previousValue: previous as Prisma.InputJsonValue,
        newValue: request.body as Prisma.InputJsonValue
      }
    });
  });

  for (const item of itensRecriados) {
    if (!item.productId) continue;
    await gravarConversaoDoItemDeCompra({
      productId: item.productId,
      purchaseItemId: item.id,
      quantity: Number(item.quantity),
      unit: item.unit,
      totalCost: Number(item.totalPrice)
    });
  }

  response.json(await getPurchaseDetail(request.params.id));
  } catch (error) {
    if (error instanceof EdicaoComParcelaPagaError) {
      response.status(409).json({ message: MENSAGEM_PARCELA_PAGA });
      return;
    }
    if (error instanceof DeslocamentoDeFaturaError) {
      response.status(409).json({ message: error.message });
      return;
    }
    if (error instanceof ReimbursementError) {
      response.status(error.status).json({ message: error.message });
      return;
    }
    if (isPurchaseReferenceUniqueError(error)) {
      const duplicateCheck = await findPurchaseReferenceMatches(prisma, {
        supplierId: nextSupplierId,
        invoiceNumber,
        purchaseOrderNumber,
        excludePurchaseId: request.params.id
      });
      const duplicate = duplicateCheck.activeDuplicate ?? duplicateCheck.cancelledDuplicate;
      await auditLog({
        userId: user.id,
        action: "BLOCK_DUPLICATE_PURCHASE",
        entity: "Purchase",
        entityId: duplicate?.id ? String(duplicate.id) : request.params.id,
        previousValue: previous,
        newValue: { body: request.body, reason: "unique_index_conflict" },
        ipAddress: requestIp(request),
        userAgent: String(request.headers["user-agent"] ?? "")
      }).catch(() => undefined);
      response.status(409).json({
        message: "Ja existe uma compra ativa para este fornecedor com esta NF/pedido.",
        existingPurchase: duplicateCheck.activeDuplicate ? duplicatePurchaseResponse(duplicateCheck.activeDuplicate) : null,
        cancelledPurchase: duplicateCheck.cancelledDuplicate ? duplicatePurchaseResponse(duplicateCheck.cancelledDuplicate) : null
      });
      return;
    }

    const message = safeErrorMessage(error, "Erro inesperado ao atualizar compra.");
    await auditLog({
      userId: user.id,
      action: "MANUAL_PURCHASE_NOT_SAVED",
      entity: "Purchase",
      entityId: request.params.id,
      previousValue: previous,
      newValue: { message, body: request.body },
      ipAddress: requestIp(request),
      userAgent: String(request.headers["user-agent"] ?? "")
    }).catch(() => undefined);
    response.status(500).json({ message });
  }
});

async function adjustStockForPurchase(purchaseId: string, direction: -1 | 1, client: Prisma.TransactionClient = prisma as unknown as Prisma.TransactionClient) {
  const movements = await client.$queryRaw<Array<{ id: string; productId: string; quantity: Prisma.Decimal }>>`
    SELECT m."id", m."productId", m."quantity"
    FROM "InventoryMovement" m
    JOIN "PurchaseItem" i ON i."id" = m."sourcePurchaseItemId"
    WHERE i."purchaseId" = ${purchaseId}
      AND m."type" = 'PURCHASE_IN'
  `;

  for (const movement of movements) {
    const quantity = Number(movement.quantity) * direction;
    await client.$executeRaw`
      UPDATE "InventoryStock"
      SET "currentQuantity" = "currentQuantity" + ${quantity},
          "updatedAt" = CURRENT_TIMESTAMP
      WHERE "productId" = ${movement.productId}
    `;
  }

  if (!movements.length) return;

  if (direction === -1) {
    await client.$executeRaw`
      UPDATE "InventoryMovement"
      SET "isCancelled" = true,
          "cancelledAt" = CURRENT_TIMESTAMP,
          "cancelledByPurchaseId" = ${purchaseId}
      WHERE "id" IN (${Prisma.join(movements.map((movement) => movement.id))})
    `;
  } else if (movements.length) {
    await client.$executeRaw`
      UPDATE "InventoryMovement"
      SET "isCancelled" = false,
          "restoredAt" = CURRENT_TIMESTAMP
      WHERE "id" IN (${Prisma.join(movements.map((movement) => movement.id))})
    `;
  }
}

// Cancelar mexe em titulos, estoque e ate 12 parcelas em varias faturas: passa dos 5 s padrao do Prisma.
const PRAZO_TRANSACAO_CANCELAR_COMPRA = { maxWait: 15000, timeout: 60000 };

class RestauracaoJaFeitaError extends Error {}

// Data em que o cartao cobrou (ex.: pagamento por link). Quando existe, a fatura e as parcelas seguem essa data.
function lerDataDaCobrancaNoCartao(valor: unknown): Date | null {
  if (!valor) return null;
  const data = parseLocalDateInput(valor);
  return data && !Number.isNaN(data.getTime()) ? data : null;
}

purchaseRouter.patch("/:id/cancel", async (request, response) => {
  const admin = await requireAdmin(request, response);
  if (!admin) return;

  const reason = String(request.body.reason ?? "").trim();
  if (!reason) {
    response.status(400).json({ message: "Motivo obrigatorio para cancelar compra." });
    return;
  }

  const [previous] = await prisma.$queryRaw<Array<Record<string, unknown>>>`
    SELECT p.*, COALESCE(json_agg(i.*) FILTER (WHERE i."id" IS NOT NULL), '[]') AS "items"
    FROM "Purchase" p
    LEFT JOIN "PurchaseItem" i ON i."purchaseId" = p."id"
    WHERE p."id" = ${request.params.id}
    GROUP BY p."id"
  `;
  if (!previous) {
    response.status(404).json({ message: "Compra nao encontrada." });
    return;
  }
  if (previous.status === "CANCELLED") {
    response.status(409).json({ message: "Esta compra ja esta cancelada." });
    return;
  }
  const doParcelamento = await parcelamentoDaCompra(request.params.id);
  if (doParcelamento) {
    response.status(409).json({ message: mensagemCompraDeParcelamento(doParcelamento, "cancelar") });
    return;
  }
  const cancellationCompetenceDate = previous.receivedAt
    ? parseDate(previous.receivedAt)
    : parseDate(previous.purchaseDate);
  if (cancellationCompetenceDate) {
    await assertPeriodWritableForDate(cancellationCompetenceDate, "Cancelamento de compra");
  }

  class CycleBlockedError extends Error {
    constructor(public readonly reason: "PAID" | "CLOSED_WITH_PAID_TITLE") { super("CYCLE_BLOCKED"); }
  }

  let installmentsCancelled = 0;
  let cyclesReopened = 0;
  let reimbursementsReopened = 0;
  let linhasDaFatura = { removidas: 0, estornos: 0 };

  try {
    await prisma.$transaction(async (tx) => {
      const [cycleItem] = await tx.$queryRaw<Array<{ id: string; cycleId: string; amount: string }>>`
        SELECT "id", "cycleId", "amount"::text
        FROM "SupplierBillingCycleItem"
        WHERE "purchaseId" = ${request.params.id}
        LIMIT 1
      `;
      if (cycleItem) {
        const [cycle] = await tx.$queryRaw<Array<{ status: string; generatedPurchaseId: string | null }>>`
          SELECT "status", "generatedPurchaseId"
          FROM "SupplierBillingCycle" WHERE "id" = ${cycleItem.cycleId} LIMIT 1
        `;
        const cs = cycle?.status ?? "OPEN";

        // CASO D — ciclo já pago: bloquear sempre
        if (cs === "PAID") throw new CycleBlockedError("PAID");

        // CASO A — ciclo OPEN ou CHECKED: remove item e recalcula total
        if (cs === "OPEN" || cs === "CHECKED") {
          await tx.$executeRaw`DELETE FROM "SupplierBillingCycleItem" WHERE "id" = ${cycleItem.id}`;
          await tx.$executeRaw`
            UPDATE "SupplierBillingCycle"
            SET "totalAmount" = GREATEST(0, "totalAmount" - ${new Prisma.Decimal(Number(cycleItem.amount))}),
                "updatedAt" = CURRENT_TIMESTAMP
            WHERE "id" = ${cycleItem.cycleId}
          `;
        }

        // CASO B/C — ciclo CLOSED: verificar status dos títulos gerados
        if (cs === "CLOSED" && cycle?.generatedPurchaseId) {
          const titles = await tx.$queryRaw<Array<{ id: string; status: string }>>`
            SELECT "id", "status" FROM "PaymentInstallment"
            WHERE "purchaseId" = ${cycle.generatedPurchaseId}
              AND "sourceType" = 'SUPPLIER_CYCLE'
          `;
          const hasPaid = titles.some((t) => t.status === "PAID" || t.status === "PAID_LATE");
          if (hasPaid) throw new CycleBlockedError("CLOSED_WITH_PAID_TITLE");

          // CASO B — todos os títulos ainda OPEN: cancelamento controlado
          await tx.$executeRaw`
            UPDATE "PaymentInstallment"
            SET "status" = 'CANCELLED'
            WHERE "purchaseId" = ${cycle.generatedPurchaseId}
              AND "sourceType" = 'SUPPLIER_CYCLE'
              AND "status" NOT IN ('PAID', 'PAID_LATE', 'CANCELLED')
          `;
          await tx.$executeRaw`
            UPDATE "Purchase"
            SET "status" = 'CANCELLED',
                "cancelledAt" = CURRENT_TIMESTAMP,
                "cancellationReason" = ${reason},
                "cancelledByUserId" = ${admin.id},
                "updatedAt" = CURRENT_TIMESTAMP
            WHERE "id" = ${cycle.generatedPurchaseId}
          `;
          await tx.$executeRaw`
            UPDATE "SupplierBillingCycle"
            SET "status" = 'CANCELLED', "updatedAt" = CURRENT_TIMESTAMP
            WHERE "id" = ${cycleItem.cycleId}
          `;
          await tx.$executeRaw`DELETE FROM "SupplierBillingCycleItem" WHERE "id" = ${cycleItem.id}`;
        }
      }
      // Compra paga por funcionario sai do reembolso aberto; fechado ou pago bloqueia.
      await retirarCompraCancelada(tx, request.params.id);

      // Compra cancelada não pode seguir cobrável: os títulos dela saem junto.
      // Sem isto as parcelas ficavam OPEN para sempre, aparecendo em Contas a
      // Pagar e no alerta de vencidas sem compra viva por trás.
      // Parcelas já pagas ficam intactas — representam dinheiro que de fato saiu
      // e exigem estorno explícito via /payables/:id/reverse.
      installmentsCancelled = await tx.$executeRaw`
        UPDATE "PaymentInstallment"
        SET "status" = 'CANCELLED'
        WHERE "purchaseId" = ${request.params.id}
          AND "status" NOT IN ('PAID', 'PAID_LATE', 'CANCELLED')
      `;
      await tx.$executeRaw`
        UPDATE "Purchase"
        SET "status" = 'CANCELLED',
            "cancelledAt" = CURRENT_TIMESTAMP,
            "cancellationReason" = ${reason},
            "cancelledByUserId" = ${admin.id},
            "updatedAt" = CURRENT_TIMESTAMP
        WHERE "id" = ${request.params.id}
      `;

      // Caso a compra cancelada SEJA o agregador de um ciclo de fornecedor (e
      // nao um item dentro dele, tratado acima): o ciclo ficava CLOSED apontando
      // para uma compra morta. Sem titulo a pagar e sem caminho de volta, porque
      // /supplier-cycles/:id/close recusa refechar ciclo CLOSED e nao existe rota
      // de reabrir. Ha um caso assim em producao — R$ [valor] da DISTRIBUIDORA
      // FLD, cancelado em 22/07/2026 por "erro de digitacao": a despesa continua
      // no CMV pelas compras individuais e a divida sumiu do contas a pagar.
      // Devolver o ciclo para OPEN e limpar a referencia restaura o caminho: da
      // para fechar de novo, o que gera uma Purchase nova e um titulo vivo.
      // Ciclo PAID nao e tocado — ali o dinheiro ja saiu.
      cyclesReopened = await tx.$executeRaw`
        UPDATE "SupplierBillingCycle"
        SET "status" = 'OPEN',
            "generatedPurchaseId" = NULL,
            "closedAt" = NULL,
            "closedByUserId" = NULL,
            "updatedAt" = CURRENT_TIMESTAMP
        WHERE "generatedPurchaseId" = ${request.params.id}
          AND "status" = 'CLOSED'
      `;

      // O mesmo para o titulo de um reembolso: o reembolso volta a aberto.
      reimbursementsReopened = await reabrirReembolsoDoAgregador(tx, request.params.id);

      // Estoque e linhas da fatura na MESMA transacao: se o estorno falhar, a compra nao fica cancelada pela metade.
      await adjustStockForPurchase(request.params.id, -1, tx);
      // As linhas vao sumir da fatura: guarda antes quantas parcelas eram e em qual cartao, para a restauracao.
      // Parcela em fatura aberta some; a que ja esta em fatura fechada/paga fica e vira credito de estorno.
      await guardarSnapshotDasLinhas(tx, request.params.id);
      linhasDaFatura = await cancelarLinhasDaCompra(tx, request.params.id, admin.id);
    }, PRAZO_TRANSACAO_CANCELAR_COMPRA);
  } catch (err) {
    if (err instanceof ReimbursementError) {
      response.status(err.status).json({ message: err.message });
      return;
    }
    if (err instanceof CycleBlockedError) {
      const message = err.reason === "PAID"
        ? "Esta compra pertence a um ciclo de fornecedor ja pago. Nao e possivel cancelar."
        : "Esta compra pertence a um ciclo com titulo ja pago. Estorne a baixa antes de cancelar.";
      response.status(409).json({ message });
      return;
    }
    throw err;
  }

  // Parcela paga sobrevive ao cancelamento de proposito (ver comentario acima),
  // mas isso deixa um buraco silencioso: o dinheiro saiu do banco e a despesa
  // sumiu do DRE junto com a compra. Quem cancelou precisa saber para decidir
  // se estorna. Ha um caso assim em producao desde 06/2026 (R$ 12,34) que
  // ninguem viu justamente por nao existir este aviso.
  const [pagas] = await prisma.$queryRaw<Array<{ n: number; total: string }>>`
    SELECT COUNT(*)::int AS "n", COALESCE(SUM("amount"), 0)::text AS "total"
    FROM "PaymentInstallment"
    WHERE "purchaseId" = ${request.params.id}
      AND "status" IN ('PAID', 'PAID_LATE')
  `;
  const installmentsPaidKept = Number(pagas?.n ?? 0);
  const paidAmountKept = Number(pagas?.total ?? 0);

  const avisoDeEstorno = linhasDaFatura.estornos > 0
    ? `${linhasDaFatura.estornos} parcela(s) ja tinham sido cobradas na fatura (fechada, paga ou conferida) e continuam la; um credito de estorno foi lancado na proxima fatura aberta do cartao.`
    : undefined;
  const warning = installmentsPaidKept > 0
    ? `A compra foi cancelada, mas ${installmentsPaidKept} titulo(s) ja pago(s) somando R$ ${paidAmountKept.toLocaleString("pt-BR", { minimumFractionDigits: 2 })} continuam lancados. O dinheiro saiu e a despesa nao esta mais no DRE — estorne a baixa em Contas a Pagar se for o caso.`
    : undefined;
  const avisos = [warning, avisoDeEstorno].filter(Boolean).join(" ") || undefined;
  await auditLog({
    userId: admin.id,
    action: Boolean((previous as Record<string, unknown>).isSmallExpense) ? "CANCEL_SMALL_EXPENSE" : "CANCEL_PURCHASE",
    entity: "Purchase",
    entityId: request.params.id,
    previousValue: previous,
    newValue: { status: "CANCELLED", reason, installmentsCancelled, installmentsPaidKept, paidAmountKept, cyclesReopened, reimbursementsReopened, estornosLancados: linhasDaFatura.estornos },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });
  // A nota cancelada deixa de contar como recebido nos pedidos; falha aqui nao desfaz o cancelamento.
  await recalcularPedidosDaCompra(request.params.id).catch((error: unknown) => {
    console.error("[pedido-vinculo] recalculo apos %s falhou", "cancelar", error);
  });
  response.json({ id: request.params.id, status: "CANCELLED", installmentsCancelled, installmentsPaidKept, paidAmountKept, cyclesReopened, reimbursementsReopened, estornosLancados: linhasDaFatura.estornos, warning: avisos });
});

purchaseRouter.patch("/:id/restore", async (request, response) => {
  const admin = await requireAdmin(request, response);
  if (!admin) return;

  const [previous] = await prisma.$queryRaw<Array<Record<string, unknown>>>`
    SELECT * FROM "Purchase" WHERE "id" = ${request.params.id}
  `;
  if (!previous) {
    response.status(404).json({ message: "Compra nao encontrada." });
    return;
  }
  const doParcelamento = await parcelamentoDaCompra(request.params.id);
  if (doParcelamento) {
    response.status(409).json({ message: mensagemCompraDeParcelamento(doParcelamento, "restaurar") });
    return;
  }
  if (previous.status !== "CANCELLED") {
    response.status(409).json({ message: "Esta compra nao esta cancelada." });
    return;
  }
  // Linha que ficou em fatura fechada/paga nao pode ser apagada e recriada em outro mes ao restaurar.
  if ((await faturasTravadasDaCompra(request.params.id)).length > 0) {
    response.status(409).json({ message: "Esta compra tem parcela em fatura fechada ou paga. Reabra a fatura (com justificativa) antes de restaurar a compra." });
    return;
  }
  // Parcelas de fatura fechada/paga ficaram na fatura e ganharam credito de estorno ao cancelar:
  // restaurar recriaria as linhas em duplicidade. Primeiro o estorno precisa sair da fatura.
  const [comEstorno] = await prisma.$queryRaw<Array<{ n: number }>>`
    SELECT COUNT(*)::int AS "n" FROM "CreditCardStatementAdjustment" WHERE "notes" = ${marcaDeEstornoDeCancelamento(request.params.id)}
  `;
  if (Number(comEstorno?.n ?? 0) > 0) {
    response.status(409).json({ message: "Esta compra foi cancelada com parcelas em fatura fechada ou paga e o estorno ja foi lancado na fatura. Para restaurar, exclua o credito de estorno dela na fatura do cartao e tente de novo." });
    return;
  }
  // O titulo de um reembolso cancelado nao revive: o reembolso ja voltou a aberto
  // e, fechado de novo, gera outro titulo. Restaurar este deixaria dois.
  if (previous.workflowStatus === REIMBURSEMENT_SOURCE) {
    response.status(409).json({ message: "Titulo de reembolso nao pode ser restaurado. Feche o reembolso de novo em Financeiro > Reembolsos." });
    return;
  }
  // Quem pagou pode ter sido inativado ou mudado de categoria depois do cancelamento.
  if (previous.reimbursementPayeeId) {
    try {
      await validarQuemPagou(prisma, String(previous.reimbursementPayeeId), String(previous.supplierId));
    } catch (error) {
      if (!(error instanceof ReimbursementError)) throw error;
      response.status(409).json({ message: `Nao da para restaurar: ${error.message}` });
      return;
    }
  }
  const restoreCompetenceDate = previous.receivedAt
    ? parseDate(previous.receivedAt)
    : parseDate(previous.purchaseDate);
  if (restoreCompetenceDate) {
    await assertPeriodWritableForDate(restoreCompetenceDate, "Restauracao de compra");
  }

  // Contrapartida do cancelamento: se os títulos saem junto com a compra, eles
  // precisam voltar junto também. Sem isto a compra reviveria sem nada a pagar.
  // Numa transação para não deixar compra ativa com título cancelado se falhar.
  let installmentsReopened = 0;
  try {
  await prisma.$transaction(async (tx) => {
    // Condicional: duas restauracoes ao mesmo tempo nao duplicam estoque nem linhas.
    const reativadas = await tx.$executeRaw`
      UPDATE "Purchase"
      SET "status" = 'ACTIVE',
          "restoredAt" = CURRENT_TIMESTAMP,
          "restoredByUserId" = ${admin.id},
          "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = ${request.params.id} AND "status" = 'CANCELLED'
    `;
    if (reativadas === 0) throw new RestauracaoJaFeitaError();
    installmentsReopened = await tx.$executeRaw`
      UPDATE "PaymentInstallment"
      SET "status" = 'OPEN'
      WHERE "purchaseId" = ${request.params.id}
        AND "status" = 'CANCELLED'
        AND "paidDate" IS NULL
    `;
    // Compra paga por funcionario volta para o reembolso aberto da pessoa.
    if (previous.reimbursementPayeeId) {
      await sincronizarCompraNoReembolso(tx, {
        purchaseId: request.params.id,
        payeeId: String(previous.reimbursementPayeeId),
        amount: Number(previous.totalAmount),
        purchaseDate: new Date(String(previous.purchaseDate)),
        userId: admin.id
      });
    }

    // Estoque e linhas da fatura na mesma transacao: nada fica restaurado pela metade.
    await adjustStockForPurchase(request.params.id, 1, tx);
  const [restored] = await tx.$queryRaw<Array<{
    id: string;
    purchaseDate: Date;
    creditCardId: string | null;
    smallExpenseMoneyOrigin: string | null;
    smallExpenseResponsibleName: string | null;
    smallExpenseNotes: string | null;
    smallExpenseTypeId: string | null;
    totalAmount: Prisma.Decimal;
    supplierName: string;
    invoiceNumber: string | null;
    purchaseNumber: string | null;
    rawRow: unknown;
  }>>`
    SELECT p."id", COALESCE(p."cardChargeDate", p."purchaseDate") AS "purchaseDate", p."creditCardId", p."smallExpenseMoneyOrigin", p."smallExpenseResponsibleName",
           p."smallExpenseNotes", p."smallExpenseTypeId", p."totalAmount", s."name" AS "supplierName", p."invoiceNumber", p."purchaseNumber",
           p."rawRow"
    FROM "Purchase" p
    JOIN "Supplier" s ON s."id" = p."supplierId"
    WHERE p."id" = ${request.params.id}
    LIMIT 1
  `;
  if (restored?.creditCardId) {
    await reconstruirLinhasDaCompra(tx, restored);
  }
  }, PRAZO_TRANSACAO_CANCELAR_COMPRA);
  } catch (error) {
    if (error instanceof RestauracaoJaFeitaError) {
      response.status(409).json({ message: "Esta compra ja foi restaurada por outra operacao. Recarregue a tela." });
      return;
    }
    throw error;
  }
  await auditLog({
    userId: admin.id,
    action: "RESTORE_PURCHASE",
    entity: "Purchase",
    entityId: request.params.id,
    previousValue: previous,
    newValue: { status: "ACTIVE", installmentsReopened },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });
  // A nota cancelada deixa de contar como recebido nos pedidos; falha aqui nao desfaz o cancelamento.
  await recalcularPedidosDaCompra(request.params.id).catch((error: unknown) => {
    console.error("[pedido-vinculo] recalculo apos %s falhou", "restaurar", error);
  });
  response.json({ id: request.params.id, status: "ACTIVE", installmentsReopened });
});
