import { Router, type Response } from "express";
import crypto from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../../config/database.js";
import { normalizeText } from "../../shared/utils/normalize-text.js";
import { parseDecimalInput } from "../../shared/utils/parse-decimal.js";
import { formatProductCode, normalizeProductCode } from "../../shared/utils/product-code.js";
import { productBulkRouter } from "./product-bulk.routes.js";
import { PENDENCIAS_DA_LISTA, productListOrderBy, productListWhere } from "./product-list-filter.js";
import { resolveProductNameConflict } from "./product-name-conflict.js";
import { NATURE_DEFAULTS, PRODUCT_NATURES, camposObrigatoriosFaltando, palavrasDoNome, rankSimilarNames } from "./product-nature.js";
import { parseBody } from "../../shared/validate-body.js";
import { resolvePagination } from "../../shared/pagination.js";
import { productSchema, productStatusSchema } from "./product.schemas.js";
import { auditLog, requestIp, requireMenuPermission, requireRole } from "../security/security-utils.js";
import { beverageSectorName, normalizeInventorySectorInput } from "../master-data/inventory-sector-utils.js";
import { detectarEmbalagem, normalizarUnidade } from "../../shared/unidades/conversao.js";
import { sqlCompraNaUnidadeDeContagem } from "../../shared/unidades/compra-na-contagem.sql.js";
import { aplicarConversoes, listarPropostasDeConversao } from "./conversao-automatica.service.js";
import { conversoesASairem, prepararConversoesEnviadas, type ConversaoCanonica, type ConversaoEnviada, type ConversaoGravada } from "./product-conversoes.js";
import { compararPrecos } from "./price-comparison.js";
import { safeErrorMessage } from "../../shared/http-error.js";

export const productRouter = Router();

type ProductConversionPayload = {
  id?: string;
  fromUnit?: string | null;
  toUnit?: string | null;
  factor?: string | number | null;
  averagePackageWeight?: string | number | null;
  notes?: string | null;
  isActive?: boolean;
};

function asText(value: unknown): string | null {
  const text = String(value ?? "").trim();
  return text || null;
}

function normalizeUnit(value: unknown): string | null {
  const text = asText(value);
  return text ? text.toUpperCase() : null;
}

async function hydrateProductConversionFields<T extends { id: string; name?: string }>(products: T[]) {
  if (products.length === 0) return [];

  const ids = products.map((product) => product.id);
  const [details, conversions] = await Promise.all([
    prisma.$queryRaw<
      Array<{
        id: string;
        stockUnit: string | null;
        purchaseUnit: string | null;
        baseUnit: string | null;
        conversionFactor: string | null;
        packageWeight: string | null;
        conversionNotes: string | null;
        logisticsNotes: string | null;
        storageLocation: string | null;
        storageCorridor: string | null;
        storageShelf: string | null;
        storagePosition: string | null;
        storageNotes: string | null;
        estoqueMinimo: string | null;
        estoqueIdeal: string | null;
        leadTimeCompraDias: number | null;
        fornecedorPrincipalId: string | null;
      }>
    >`
      SELECT
        "id",
        "stockUnit",
        "purchaseUnit",
        "baseUnit",
        "conversionFactor"::text AS "conversionFactor",
        "packageWeight"::text AS "packageWeight",
        "conversionNotes",
        "logisticsNotes",
        "storageLocation",
        "storageCorridor",
        "storageShelf",
        "storagePosition",
        "storageNotes",
        "estoqueMinimo"::text AS "estoqueMinimo",
        "estoqueIdeal"::text AS "estoqueIdeal",
        "leadTimeCompraDias",
        "fornecedorPrincipalId"
      FROM "Product"
      WHERE "id" IN (${Prisma.join(ids)})
    `,
    prisma.$queryRaw<
      Array<{
        id: string;
        productId: string;
        fromUnit: string;
        toUnit: string;
        factor: string;
        averagePackageWeight: string | null;
        notes: string | null;
        isActive: boolean;
      }>
    >`
      SELECT
        "id",
        "productId",
        "fromUnit",
        "toUnit",
        "factor"::text AS "factor",
        "averagePackageWeight"::text AS "averagePackageWeight",
        "notes",
        "isActive"
      FROM "ProductUnitConversion"
      WHERE "productId" IN (${Prisma.join(ids)})
      ORDER BY "fromUnit" ASC, "toUnit" ASC
    `
  ]);

  const detailById = new Map(details.map((detail) => [detail.id, detail]));
  const conversionsByProduct = new Map<string, typeof conversions>();
  for (const conversion of conversions) {
    const current = conversionsByProduct.get(conversion.productId) ?? [];
    current.push(conversion);
    conversionsByProduct.set(conversion.productId, current);
  }

  return products.map((product) => {
    const unitConversions = conversionsByProduct.get(product.id) ?? [];
    return {
      ...product,
      ...(detailById.get(product.id) ?? {}),
      unitConversions,
      // O nome do produto ja carrega a embalagem por convencao do fornecedor
      // ("C800", "C/24", "PCTE 500G"). Oferecer a leitura poupa digitacao e,
      // mais importante, revela que o cadastro esta faltando. So aparece quando
      // nao ha conversao cadastrada: sugerir por cima do que foi decidido a mao
      // seria discutir com quem ja respondeu.
      embalagemSugerida: unitConversions.length > 0 ? [] : detectarEmbalagem(product.name)
    };
  });
}

async function updateProductConversionDefaults(productId: string, body: Record<string, unknown>) {
  const stockUnit = normalizeUnit(body.stockUnit ?? body.baseUnit);
  const purchaseUnit = normalizeUnit(body.purchaseUnit ?? body.unit);
  const baseUnit = normalizeUnit(body.baseUnit);
  const conversionFactor = parseDecimalInput(body.conversionFactor);
  const packageWeight = parseDecimalInput(body.packageWeight);
  const conversionNotes = asText(body.conversionNotes);
  const logisticsNotes = asText(body.logisticsNotes);
  const storageLocation = asText(body.storageLocation);
  const storageCorridor = asText(body.storageCorridor);
  const storageShelf = asText(body.storageShelf);
  const storagePosition = asText(body.storagePosition);
  const storageNotes = asText(body.storageNotes);

  await prisma.$executeRaw`
    UPDATE "Product"
    SET
      "stockUnit" = ${stockUnit},
      "purchaseUnit" = ${purchaseUnit},
      "baseUnit" = ${baseUnit},
      "conversionFactor" = ${conversionFactor},
      "packageWeight" = ${packageWeight},
      "conversionNotes" = ${conversionNotes},
      "logisticsNotes" = ${logisticsNotes},
      "storageLocation" = ${storageLocation},
      "storageCorridor" = ${storageCorridor},
      "storageShelf" = ${storageShelf},
      "storagePosition" = ${storagePosition},
      "storageNotes" = ${storageNotes}
    WHERE "id" = ${productId}
  `;
}

async function syncProductPurchaseParameters(productId: string, body: Record<string, unknown>) {
  const estoqueMinimo = parseDecimalInput(body.estoqueMinimo);
  const estoqueIdeal = parseDecimalInput(body.estoqueIdeal);
  const leadTimeCompraDias = body.leadTimeCompraDias === "" || body.leadTimeCompraDias == null ? null : Number(body.leadTimeCompraDias);
  const fornecedorPrincipalId = asText(body.fornecedorPrincipalId);

  await prisma.$executeRaw`
    UPDATE "Product"
    SET
      "estoqueMinimo" = ${estoqueMinimo},
      "estoqueIdeal" = ${estoqueIdeal},
      "leadTimeCompraDias" = ${Number.isFinite(leadTimeCompraDias) ? leadTimeCompraDias : null},
      "fornecedorPrincipalId" = ${fornecedorPrincipalId}
    WHERE "id" = ${productId}
  `;

  await prisma.$executeRaw`
    UPDATE "InventoryStock"
    SET "minQuantity" = ${estoqueMinimo}, "updatedAt" = CURRENT_TIMESTAMP
    WHERE "productId" = ${productId}
  `;
}

async function replaceProductUnitConversions(
  productId: string,
  enviadas: ConversaoCanonica[] | null,
  carregadas: Array<{ fromUnit?: string | null; toUnit?: string | null }> | null | undefined
) {
  // Payload sem a lista (outra tela, cliente antigo) nao mexe nas conversoes.
  if (enviadas == null) return;

  await prisma.$transaction(async (tx) => {
    const gravadas = await tx.$queryRaw<ConversaoGravada[]>`
      SELECT "id", "fromUnit", "toUnit" FROM "ProductUnitConversion" WHERE "productId" = ${productId}
    `;
    const saem = conversoesASairem({ gravadas, enviadas, carregadas });
    if (saem.length) {
      await tx.$executeRaw`DELETE FROM "ProductUnitConversion" WHERE "id" IN (${Prisma.join(saem)})`;
    }
    for (const conversao of enviadas) {
      await tx.$executeRaw`
        INSERT INTO "ProductUnitConversion"
          ("id", "productId", "fromUnit", "toUnit", "factor", "averagePackageWeight", "notes", "isActive", "updatedAt")
        VALUES
          (${crypto.randomUUID()}, ${productId}, ${conversao.fromUnit}, ${conversao.toUnit}, ${conversao.factor},
           ${conversao.averagePackageWeight}, ${conversao.notes}, ${conversao.isActive}, CURRENT_TIMESTAMP)
        ON CONFLICT ("productId", "fromUnit", "toUnit") DO UPDATE SET
          "factor" = EXCLUDED."factor",
          "averagePackageWeight" = EXCLUDED."averagePackageWeight",
          "notes" = EXCLUDED."notes",
          "isActive" = EXCLUDED."isActive",
          "updatedAt" = CURRENT_TIMESTAMP
      `;
    }
  });
}

/** Valida as conversoes antes de qualquer gravacao; responde 400 e devolve null quando nao passam. */
function conversoesDoCorpo(body: Record<string, unknown>, response: Response): { enviadas: ConversaoCanonica[] | null } | null {
  if (!Array.isArray(body.unitConversions)) return { enviadas: null };
  const preparadas = prepararConversoesEnviadas(body.unitConversions as ConversaoEnviada[]);
  if (!preparadas.ok) {
    response.status(400).json({ message: preparadas.erro });
    return null;
  }
  return { enviadas: preparadas.conversoes };
}

function conversoesCarregadas(body: Record<string, unknown>) {
  return Array.isArray(body.unitConversionsCarregadas)
    ? (body.unitConversionsCarregadas as Array<{ fromUnit?: string | null; toUnit?: string | null }>)
    : null;
}

/**
 * Busca os dois donos possiveis do nome — produto homonimo e produto que ja
 * usa o nome como apelido — e devolve o veredito.
 */
async function checkProductNameConflict(normalizedName: string, productId: string | null) {
  const [productWithSameName, alias] = await Promise.all([
    prisma.product.findFirst({
      where: { normalizedName },
      select: { id: true, name: true, externalCode: true }
    }),
    prisma.productAlias.findUnique({
      where: { normalizedAlias: normalizedName },
      select: {
        alias: true,
        productId: true,
        product: { select: { name: true, externalCode: true } }
      }
    })
  ]);

  return resolveProductNameConflict({
    productId,
    productWithSameName,
    aliasOwner: alias
      ? {
          productId: alias.productId,
          alias: alias.alias,
          ownerName: alias.product.name,
          ownerExternalCode: alias.product.externalCode
        }
      : null
  });
}

type ClassificacaoResolvida =
  | { erro: string }
  | { categoryId: string | null | undefined; subcategoryId: string | null | undefined };

/**
 * Categoria e subcategoria do corpo, no sentido do prisma: undefined não mexe, null limpa.
 *
 * O id vale mais que o nome; null limpa. Trocar de categoria sem dizer a subcategoria limpa a
 * subcategoria, porque ela pertencia à categoria antiga. A subcategoria precisa ser da categoria final.
 * Nada é criado aqui: criar categoria é do Cadastros base. A rota antes criava por nome, com a permissão
 * de Produtos e sem natureza, e gerava "Limpeza" ao lado de "LIMPEZA".
 */
async function resolverClassificacao(
  body: { categoryId?: string | null; categoryName?: string | null; subcategoryId?: string | null; subcategoryName?: string | null },
  categoriaAnterior: string | null
): Promise<ClassificacaoResolvida> {
  const nomeDaCategoria = String(body.categoryName ?? "").trim();
  const nomeDaSubcategoria = String(body.subcategoryName ?? "").trim();

  let categoryId: string | null | undefined;
  if (typeof body.categoryId === "string" && body.categoryId) {
    const categoria = await prisma.category.findUnique({ where: { id: body.categoryId }, select: { id: true } });
    if (!categoria) return { erro: "Categoria não encontrada." };
    categoryId = categoria.id;
  } else if (nomeDaCategoria) {
    const categoria = await prisma.category.findFirst({
      where: { name: { equals: nomeDaCategoria, mode: "insensitive" } },
      // Se sobrar "Limpeza" ao lado de "LIMPEZA", vale a que já tem natureza.
      orderBy: [{ nature: { sort: "asc", nulls: "last" } }, { name: "asc" }],
      select: { id: true }
    });
    if (!categoria) return { erro: `Categoria "${nomeDaCategoria}" não encontrada. Cadastre em Cadastros base antes.` };
    categoryId = categoria.id;
  }
  // categoryId nulo (o schema converte "" em null) não limpa a categoria: o produto sempre fica em uma.
  const categoriaFinal = categoryId === undefined ? categoriaAnterior : categoryId;

  let subcategoryId: string | null | undefined;
  if (typeof body.subcategoryId === "string" && body.subcategoryId) {
    const sub = await prisma.subcategory.findUnique({ where: { id: body.subcategoryId }, select: { id: true, categoryId: true } });
    if (!sub) return { erro: "Subcategoria não encontrada." };
    if (sub.categoryId !== categoriaFinal) return { erro: "A subcategoria não pertence à categoria escolhida." };
    subcategoryId = sub.id;
  } else if (nomeDaSubcategoria) {
    if (!categoriaFinal) return { erro: "Escolha a categoria antes da subcategoria." };
    const sub = await prisma.subcategory.findFirst({
      where: { categoryId: categoriaFinal, name: { equals: nomeDaSubcategoria, mode: "insensitive" } },
      orderBy: { name: "asc" },
      select: { id: true }
    });
    if (!sub) return { erro: `Subcategoria "${nomeDaSubcategoria}" não encontrada nessa categoria.` };
    subcategoryId = sub.id;
  } else if (body.subcategoryId === null) {
    subcategoryId = null;
  } else if (categoryId !== undefined && categoryId !== categoriaAnterior) {
    subcategoryId = null;
  }

  return { categoryId, subcategoryId };
}

async function findOrCreateSector(name?: string | null) {
  const cleanName = normalizeInventorySectorInput(name);
  if (!cleanName) return null;
  // DO UPDATE so no carimbo: a grafia cadastrada manda. Sobrescrever com
  // EXCLUDED."name" fazia uma planilha em minusculas renomear o setor.
  const [sector] = await prisma.$queryRaw<Array<{ id: string; name: string; normalizedName: string }>>`
    INSERT INTO "InventorySector" ("id", "name", "normalizedName", "updatedAt")
    VALUES (${crypto.randomUUID()}, ${cleanName}, ${normalizeText(cleanName)}, CURRENT_TIMESTAMP)
    ON CONFLICT ("normalizedName") DO UPDATE SET
      "updatedAt" = CURRENT_TIMESTAMP
    RETURNING "id", "name", "normalizedName"
  `;
  return sector;
}

/**
 * Proximo codigo previsto, sem consumir a sequencia. Serve a GET /next-code,
 * que so preenche o formulario — quem reserva de fato e ensureUniqueProductCode.
 */
async function nextProductCode() {
  const [row] = await prisma.$queryRaw<Array<{ currentValue: number | null }>>`
    SELECT "currentValue" FROM "ProductSequence" WHERE "id" = 1
  `;
  return formatProductCode(Number(row?.currentValue ?? 0) + 1);
}

/**
 * Reserva o proximo codigo de forma atomica. O UPDATE ... RETURNING serializa
 * os concorrentes na linha da sequencia — o MAX+1 anterior fazia dois cadastros
 * simultaneos calcularem o mesmo numero. Mesmo padrao de nextSupplierCode().
 *
 * O laco cobre a base legada: a sequencia comeca no maior codigo existente, mas
 * uma planilha pode ter introduzido um codigo acima dela.
 */
async function ensureUniqueProductCode() {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const [row] = await prisma.$queryRaw<Array<{ currentValue: number }>>`
      UPDATE "ProductSequence"
      SET "currentValue" = "currentValue" + 1, "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = 1
      RETURNING "currentValue"
    `;
    if (!row) throw new Error("Sequencia de codigo de produto nao inicializada.");

    const code = formatProductCode(row.currentValue);
    const existing = await prisma.product.findFirst({ where: { externalCode: code }, select: { id: true } });
    if (!existing) return code;
  }
  throw new Error("Nao foi possivel gerar codigo automatico do produto.");
}

async function unitCodeFromId(unitMeasureId?: unknown) {
  const id = asText(unitMeasureId);
  if (!id) return null;
  const unit = await prisma.unitMeasure.findFirst({ where: { id, isActive: true }, select: { id: true, code: true } });
  return unit ? { id: unit.id, code: unit.code.toUpperCase() } : null;
}

const beverageAdegaTerms = [
  "VINHO",
  "ESPUMANTE",
  "SAQUE",
  "LICOR",
  "WHISKY",
  "VODKA",
  "GIN",
  "RUM",
  "CACHACA",
  "TEQUILA",
  "VERMUTE",
  "APEROL",
  "CAMPARI"
];

const beverageBarTerms = [
  "CERVEJA",
  "CHOPP"
];

function productAuditSectorSuggestion(productName: string) {
  const normalizedName = normalizeText(productName);
  if (["taca", "caneca", "copo"].some((term) => normalizedName.includes(term))) return null;
  const tokens = new Set(normalizedName.split(" "));
  const hasTerm = (term: string) => {
    const normalizedTerm = normalizeText(term);
    if (normalizedTerm.includes(" ")) return normalizedName.includes(normalizedTerm);
    return tokens.has(normalizedTerm);
  };
  if (beverageAdegaTerms.some((term) => hasTerm(term))) return "ADEGA";
  if (beverageBarTerms.some((term) => hasTerm(term))) return "BAR";
  return null;
}

productRouter.get("/next-code", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;
  response.json({ code: await nextProductCode() });
});

/**
 * Produtos de nome parecido, para avisar antes de cadastrar em duplicidade.
 * O bloqueio de nome IGUAL continua no POST; aqui entra o quase igual
 * ("Farinha de trigo" x "Farinha trigo tipo 1"), que o POST deixa passar.
 */
productRouter.get("/similar", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA", "ESTOQUISTA", "VISUALIZACAO"]);
  if (!user) return;

  const nome = normalizeText(String(request.query.name ?? ""));
  // Mesmo filtro do ranking: palavra sem peso ("tipo") casaria centenas de itens e empurraria o duplicado real para fora do corte.
  const palavras = palavrasDoNome(nome).slice(0, 6);
  if (palavras.length === 0) {
    response.json({ items: [] });
    return;
  }

  const candidatos = await prisma.product.findMany({
    where: { isActive: true, OR: palavras.map((palavra) => ({ normalizedName: { contains: palavra } })) },
    select: { id: true, name: true, normalizedName: true, externalCode: true, unit: true },
    take: 200
  });
  const items = rankSimilarNames(nome, candidatos).map(({ normalizedName: _normalizedName, ...resto }) => resto);
  response.json({ items });
});

/**
 * Dados de apoio do formulario de produto numa unica chamada.
 *
 * A tela montava isso com cinco requisicoes que atravessavam quatro modulos de
 * permissao (master-data, suppliers, dre, products). Quem tinha acesso so a
 * Produtos levava 403 em quatro delas e a tela abria com os seletores vazios.
 * Ler categoria e unidade para preencher um combo e parte de cadastrar
 * produto, entao a leitura mora aqui, sob a permissao de products. Criar
 * categoria continua sendo acao de master-data.
 */
productRouter.get("/form-options", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA", "ESTOQUISTA", "VISUALIZACAO"]);
  if (!user) return;

  const [categories, subcategories, sectors, units, suppliers, dreCategories] = await Promise.all([
    prisma.category.findMany({
      select: { id: true, name: true, mainGroup: true, nature: true, defaultDreCategoryId: true, isActive: true, notes: true },
      orderBy: { name: "asc" }
    }),
    prisma.subcategory.findMany({
      select: { id: true, name: true, categoryId: true, isActive: true, notes: true },
      orderBy: { name: "asc" }
    }),
    prisma.inventorySector.findMany({
      where: { isActive: true },
      select: { id: true, name: true, normalizedName: true, description: true, countOrder: true, isActive: true, notes: true },
      orderBy: [{ countOrder: "asc" }, { name: "asc" }]
    }),
    prisma.unitMeasure.findMany({
      where: { isActive: true },
      select: { id: true, code: true, name: true, type: true, isActive: true, notes: true },
      orderBy: { code: "asc" }
    }),
    prisma.supplier.findMany({
      where: { isActive: true },
      select: { id: true, name: true, externalCode: true, isActive: true },
      orderBy: { name: "asc" }
    }),
    prisma.dRECategory.findMany({
      select: { id: true, name: true, dreGroup: true, sortOrder: true, isActive: true, notes: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }]
    })
  ]);

  response.json({
    categories,
    subcategories,
    sectors,
    units,
    suppliers,
    dreCategories,
    natures: PRODUCT_NATURES.map((value) => ({ value, ...NATURE_DEFAULTS[value] })),
    nextCode: await nextProductCode()
  });
});

/**
 * Quantos produtos cada opção dos filtros teria, com os OUTROS filtros aplicados: é o número que aparece ao lado
 * de cada categoria, natureza, setor e pendência para o usuário saber o que vai achar antes de escolher.
 */
productRouter.get("/facets", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA", "ESTOQUISTA", "VISUALIZACAO"]);
  if (!user) return;

  const consulta = request.query as Record<string, unknown>;
  const [categorias, naturezas, setores, ...pendencias] = await Promise.all([
    prisma.product.groupBy({ by: ["categoryId"], where: productListWhere(consulta, { omitir: ["category"] }), _count: { _all: true } }),
    prisma.product.groupBy({ by: ["nature"], where: productListWhere(consulta, { omitir: ["nature"] }), _count: { _all: true } }),
    prisma.product.groupBy({ by: ["inventorySectorId"], where: productListWhere(consulta, { omitir: ["sector"] }), _count: { _all: true } }),
    // Cada pendência conta com as OUTRAS já marcadas (valem juntas) e com o seu próprio critério ligado.
    ...PENDENCIAS_DA_LISTA.map(({ chave, where }) => {
      const demais = String(consulta.pendencia ?? "").split(",").map((p) => p.trim()).filter((p) => p && p !== chave).join(",");
      return prisma.product.count({ where: { ...productListWhere({ ...consulta, pendencia: demais }), ...where } });
    })
  ]);

  const [nomesDeCategoria, nomesDeSetor] = await Promise.all([
    prisma.category.findMany({ select: { id: true, name: true } }),
    prisma.inventorySector.findMany({ select: { id: true, name: true } })
  ]);
  const categoriaPorId = new Map(nomesDeCategoria.map((c) => [c.id, c.name]));
  const setorPorId = new Map(nomesDeSetor.map((s) => [s.id, s.name]));

  response.json({
    categorias: categorias
      .filter((linha) => linha.categoryId && categoriaPorId.has(linha.categoryId))
      .map((linha) => ({ nome: categoriaPorId.get(linha.categoryId as string) as string, count: linha._count._all })),
    naturezas: naturezas.filter((linha) => linha.nature).map((linha) => ({ valor: linha.nature as string, count: linha._count._all })),
    setores: setores
      .filter((linha) => linha.inventorySectorId && setorPorId.has(linha.inventorySectorId))
      .map((linha) => ({ nome: setorPorId.get(linha.inventorySectorId as string) as string, count: linha._count._all })),
    pendencias: Object.fromEntries(PENDENCIAS_DA_LISTA.map(({ chave }, indice) => [chave, pendencias[indice]]))
  });
});

/**
 * Totais da listagem, calculados no banco.
 *
 * Os cartoes e graficos da tela somavam a lista carregada. Com pagina, somar o
 * que esta na tela mostraria o total da pagina — entao a conta sobe para o
 * banco e passa a valer para todo o filtro, nao so para a pagina visivel.
 */
productRouter.get("/summary", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA", "ESTOQUISTA", "VISUALIZACAO"]);
  if (!user) return;

  const where = productListWhere(request.query as Record<string, unknown>);
  const [total, ativos, controlamEstoque, semDre, porCategoria, porSetor] = await Promise.all([
    prisma.product.count({ where }),
    prisma.product.count({ where: { ...where, isActive: true } }),
    prisma.product.count({ where: { ...where, controlsStock: true } }),
    prisma.product.count({ where: { ...where, dreCategoryId: null } }),
    prisma.product.groupBy({ by: ["categoryId"], where, _count: { _all: true } }),
    prisma.product.groupBy({ by: ["inventorySectorId"], where, _count: { _all: true } })
  ]);

  const [categorias, setores] = await Promise.all([
    prisma.category.findMany({ select: { id: true, name: true } }),
    prisma.inventorySector.findMany({ select: { id: true, name: true } })
  ]);
  const nomeCategoria = new Map(categorias.map((c) => [c.id, c.name]));
  const nomeSetor = new Map(setores.map((s) => [s.id, s.name]));

  const paraGrafico = (linhas: Array<{ _count: { _all: number } }>, chave: string, nomes: Map<string, string>) =>
    linhas
      .map((linha) => {
        const id = (linha as Record<string, unknown>)[chave] as string | null;
        return { label: (id && nomes.get(id)) || "Sem classificacao", value: linha._count._all };
      })
      .sort((a, b) => b.value - a.value);

  response.json({
    total,
    ativos,
    inativos: total - ativos,
    controlamEstoque,
    semDre,
    porCategoria: paraGrafico(porCategoria, "categoryId", nomeCategoria),
    porSetor: paraGrafico(porSetor, "inventorySectorId", nomeSetor)
  });
});

productRouter.get("/", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA", "ESTOQUISTA", "VISUALIZACAO"]);
  if (!user) return;

  const where = productListWhere(request.query as Record<string, unknown>);
  const { page, pageSize, skip, take } = resolvePagination(request.query);

  const [products, total] = await Promise.all([
    prisma.product.findMany({
      where,
      include: { category: true, subcategory: true, inventorySector: true, aliases: true, dreCategory: true },
      orderBy: productListOrderBy(request.query as Record<string, unknown>),
      skip,
      take
    }),
    prisma.product.count({ where })
  ]);

  response.json({
    items: await hydrateProductConversionFields(products),
    total,
    page,
    pageSize,
    totalPages: pageSize ? Math.max(1, Math.ceil(total / pageSize)) : 1
  });
});

productRouter.get("/audit/inventory-integrity", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const [products, countSessionItems] = await Promise.all([
    prisma.product.findMany({
      include: {
        inventorySector: true,
        category: true,
        subcategory: true
      },
      orderBy: [{ name: "asc" }]
    }),
    prisma.stockCountSessionItem.findMany({
      select: { productId: true }
    })
  ]);

  const countedProductIds = new Set(countSessionItems.map((item) => item.productId).filter(Boolean));
  const activeProducts = products.filter((product) => product.isActive !== false);
  const controlledProducts = products.filter((product) => product.controlsStock === true);
  const activeControlledProducts = products.filter((product) => product.isActive !== false && product.controlsStock === true);
  const productsWithoutSector = products.filter((product) => !product.inventorySector?.name);
  // Setor "invalido" agora significa setor desativado, nao setor fora de uma
  // lista fixa: o catalogo passou a ser o cadastro.
  const productsInInvalidSectors = products.filter(
    (product) => product.inventorySector != null && product.inventorySector.isActive === false
  );
  const activeControlledWithoutCount = activeControlledProducts.filter((product) => !countedProductIds.has(product.id));
  const beverageLikeOutsideAdegaBar = products.filter((product) => {
    const suggestedSector = productAuditSectorSuggestion(product.name);
    const currentSector = normalizeText(product.inventorySector?.name ?? "");
    return Boolean(suggestedSector) && !["adega", "bar"].includes(currentSector);
  });
  const suggestions = products
    .map((product) => {
      const targetSectorName = productAuditSectorSuggestion(product.name);
      if (!targetSectorName) return null;
      const currentSectorName = beverageSectorName(product.inventorySector?.name);
      if (currentSectorName && ["ADEGA", "BAR"].includes(currentSectorName)) return null;
      if (currentSectorName === targetSectorName) return null;
      return {
        productId: product.id,
        externalCode: product.externalCode,
        productName: product.name,
        currentSectorName: product.inventorySector?.name ?? null,
        targetSectorName,
        reason: `Classificacao sugerida por nome do produto (${targetSectorName}).`
      };
    })
    .filter(Boolean);

  response.json({
    generatedAt: new Date().toISOString(),
    totals: {
      realProducts: products.length,
      dashboardProducts: products.length,
      activeProducts: activeProducts.length,
      controlsStockTrue: controlledProducts.length,
      activeControlsStockTrue: activeControlledProducts.length,
      productsAppearingInCounting: countedProductIds.size,
      activeControlledMissingFromCounting: activeControlledWithoutCount.length,
      productsWithoutSector: productsWithoutSector.length,
      productsInInvalidSectors: productsInInvalidSectors.length,
      beverageLikeOutsideAdegaBar: beverageLikeOutsideAdegaBar.length
    },
    sectorsOfActiveControlled: activeControlledProducts.reduce<Array<{ sectorName: string; count: number }>>((rows, product) => {
      const sectorName = product.inventorySector?.name ?? "Sem setor";
      const current = rows.find((entry) => entry.sectorName === sectorName);
      if (current) current.count += 1;
      else rows.push({ sectorName, count: 1 });
      return rows;
    }, []).sort((left, right) => right.count - left.count || left.sectorName.localeCompare(right.sectorName)),
    productsWithoutSector: productsWithoutSector.map((product) => ({
      id: product.id,
      externalCode: product.externalCode,
      name: product.name,
      controlsStock: product.controlsStock,
      isActive: product.isActive
    })),
    productsInInvalidSectors: productsInInvalidSectors.map((product) => ({
      id: product.id,
      externalCode: product.externalCode,
      name: product.name,
      sectorName: product.inventorySector?.name ?? null,
      controlsStock: product.controlsStock,
      isActive: product.isActive
    })),
    activeControlledWithoutCount: activeControlledWithoutCount.map((product) => ({
      id: product.id,
      externalCode: product.externalCode,
      name: product.name,
      sectorName: product.inventorySector?.name ?? null
    })),
    beverageLikeOutsideAdegaBar: beverageLikeOutsideAdegaBar.map((product) => ({
      id: product.id,
      externalCode: product.externalCode,
      name: product.name,
      sectorName: product.inventorySector?.name ?? null,
      suggestedSectorName: productAuditSectorSuggestion(product.name)
    })),
    focusedChecks: {
      vinhoBrancoSecoRandon46L: products
        .filter((product) => normalizeText(product.name).includes(normalizeText("VINHO BRANCO SECO RANDON")))
        .map((product) => ({
          id: product.id,
          externalCode: product.externalCode,
          name: product.name,
          sectorName: product.inventorySector?.name ?? null,
          controlsStock: product.controlsStock,
          isActive: product.isActive
        }))
    },
    suggestions
  });
});

productRouter.post("/audit/inventory-integrity/apply", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const suggestions = Array.isArray(request.body?.suggestions) ? request.body.suggestions : [];
  if (suggestions.length === 0) {
    response.status(400).json({ message: "Informe ao menos uma sugestao para aplicar." });
    return;
  }

  const uniqueTargets = new Map<string, { targetSectorName: string }>();
  for (const suggestion of suggestions) {
    const targetSectorName = beverageSectorName(suggestion?.targetSectorName);
    if (!suggestion?.productId || !targetSectorName) {
      response.status(400).json({ message: "Sugestao invalida. Revise productId e targetSectorName." });
      return;
    }
    uniqueTargets.set(String(suggestion.productId), { targetSectorName });
  }

  const sectorByName = new Map<string, { id: string; name: string }>();
  for (const name of new Set([...uniqueTargets.values()].map((item) => item.targetSectorName))) {
    const sector = await findOrCreateSector(name);
    if (!sector) {
      response.status(400).json({ message: `Setor invalido: ${name}` });
      return;
    }
    sectorByName.set(name, sector);
  }

  const productIds = [...uniqueTargets.keys()];
  const currentProducts = await prisma.product.findMany({
    where: { id: { in: productIds } },
    include: { inventorySector: true }
  });
  const currentById = new Map(currentProducts.map((product) => [product.id, product]));

  const applied = [];
  for (const [productId, suggestion] of uniqueTargets.entries()) {
    const current = currentById.get(productId);
    const sector = sectorByName.get(suggestion.targetSectorName);
    if (!current || !sector) continue;
    if (current.inventorySectorId === sector.id) continue;

    await prisma.product.update({
      where: { id: productId },
      data: { inventorySectorId: sector.id }
    });

    applied.push({
      productId,
      externalCode: current.externalCode,
      productName: current.name,
      previousSectorName: current.inventorySector?.name ?? null,
      targetSectorName: sector.name
    });
  }

  await auditLog({
    userId: user.id,
    action: "APPLY_PRODUCT_INVENTORY_INTEGRITY_SUGGESTIONS",
    entity: "Product",
    entityId: null,
    previousValue: { requestedSuggestions: suggestions.length },
    newValue: { appliedCount: applied.length, applied },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });

  response.json({
    appliedCount: applied.length,
    applied
  });
});

// Lote de organização (categoria, subcategoria, setor, natureza, estoque, situação).
productRouter.use("/bulk-update", productBulkRouter);

// Deve ficar ANTES de qualquer rota /:id para não ser capturado pelo param
productRouter.patch("/bulk-dre", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const { ids, dreCategoryId } = request.body as { ids: string[]; dreCategoryId: string | null };

  if (!Array.isArray(ids) || ids.length === 0) {
    response.status(400).json({ message: "ids deve ser um array não vazio." });
    return;
  }
  if (dreCategoryId !== null && typeof dreCategoryId !== "string") {
    response.status(400).json({ message: "dreCategoryId deve ser uma string ou null." });
    return;
  }

  // Verificar que a categoria existe (quando não for null)
  if (dreCategoryId) {
    const cat = await prisma.dRECategory.findUnique({ where: { id: dreCategoryId } });
    if (!cat) {
      response.status(400).json({ message: "Categoria DRE não encontrada." });
      return;
    }
  }

  const result = await prisma.product.updateMany({
    where: { id: { in: ids } },
    data: { dreCategoryId: dreCategoryId ?? null }
  });

  await auditLog({
    userId: user.id,
    action: "BULK_SET_DRE_CATEGORY",
    entity: "Product",
    entityId: null,
    newValue: { ids, dreCategoryId, updated: result.count },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });

  response.json({ ok: true, updated: result.count });
});

// Conversoes que o nome do produto e as compras ja dizem ("SACO C800" comprado em
// CX e contado em UN). A lista mostra todas; aplicar cadastra e refaz as compras
// sem conversao. O fator e sempre recalculado no servidor.
productRouter.get("/conversoes-automaticas", async (request, response) => {
  const user = await requireMenuPermission(request, response);
  if (!user) return;
  try {
    response.json({ produtos: await listarPropostasDeConversao() });
  } catch (error) {
    response.status(500).json({ message: safeErrorMessage(error, "Erro ao montar as conversões automáticas.") });
  }
});

productRouter.post("/conversoes-automaticas/aplicar", async (request, response) => {
  const user = await requireMenuPermission(request, response);
  if (!user) return;
  const body = (request.body ?? {}) as { escolhas?: unknown; todasDeAltaConfianca?: unknown };
  const escolhas = Array.isArray(body.escolhas)
    ? body.escolhas
        .map((e) => e as { productId?: unknown; fromUnit?: unknown })
        .filter((e) => typeof e.productId === "string" && typeof e.fromUnit === "string")
        .map((e) => ({ productId: e.productId as string, fromUnit: e.fromUnit as string }))
        .slice(0, 2000)
    : [];
  const todasDeAltaConfianca = body.todasDeAltaConfianca === true;
  if (!todasDeAltaConfianca && escolhas.length === 0) {
    response.status(400).json({ message: "Escolha ao menos uma conversão ou aplique todas as de alta confiança." });
    return;
  }
  try {
    response.json(await aplicarConversoes({ escolhas, todasDeAltaConfianca, userId: user.id }));
  } catch (error) {
    response.status(500).json({ message: safeErrorMessage(error, "Erro ao aplicar as conversões.") });
  }
});

productRouter.post("/", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const body = parseBody(productSchema, request.body, response);
  if (!body) return;
  const name = body.name;
  const conversoes = conversoesDoCorpo(body, response);
  if (!conversoes) return;

  const faltando = camposObrigatoriosFaltando(body);
  if (faltando.length > 0) {
    response.status(400).json({ message: `Preencha antes de salvar: ${faltando.join(", ")}.` });
    return;
  }

  // Antes de reservar o código: erro de classificação não pode gastar número da sequência.
  const classificacao = await resolverClassificacao(body, null);
  if ("erro" in classificacao) {
    response.status(400).json({ message: classificacao.erro });
    return;
  }

  const conflict = await checkProductNameConflict(normalizeText(name), null);
  if (!conflict.ok) {
    response.status(409).json({ message: conflict.message });
    return;
  }

  const externalCode = await ensureUniqueProductCode();
  const unitMeasure = await unitCodeFromId(body.unitMeasureId);
  const sector = body.inventorySectorId ? null : await findOrCreateSector(body.sectorName);

  const product = await prisma.product.create({
    data: {
      externalCode,
      name,
      normalizedName: normalizeText(name),
      unit: unitMeasure?.code ?? null,
      unitMeasureId: unitMeasure?.id ?? null,
      accountType: body.accountType || null,
      nature: body.nature ?? null,
      controlsStock: body.controlsStock ?? (body.nature ? NATURE_DEFAULTS[body.nature].controlsStock : true),
      dreCategoryId: body.dreCategoryId || null,
      notes: body.notes || null,
      isActive: body.isActive ?? true,
      categoryId: classificacao.categoryId ?? undefined,
      subcategoryId: classificacao.subcategoryId ?? undefined,
      inventorySectorId: body.inventorySectorId || sector?.id,
      aliases: {
        create: {
          alias: name,
          normalizedAlias: normalizeText(name)
        }
      }
    },
    include: { category: true, subcategory: true, inventorySector: true, aliases: true, dreCategory: true }
  });
  await updateProductConversionDefaults(product.id, body);
  await syncProductPurchaseParameters(product.id, body);
  await replaceProductUnitConversions(product.id, conversoes.enviadas, conversoesCarregadas(body));
  await auditLog({
    userId: user.id,
    action: "CREATE_PRODUCT",
    entity: "Product",
    entityId: product.id,
    newValue: { ...body, externalCode },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });

  response.status(201).json((await hydrateProductConversionFields([product]))[0]);
});

productRouter.put("/:id", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const body = parseBody(productSchema, request.body, response);
  if (!body) return;
  const name = body.name;
  const conversoes = conversoesDoCorpo(body, response);
  if (!conversoes) return;

  // Tela nova manda a natureza junto do formulario inteiro; cliente antigo nao manda e segue sem checagem.
  const faltando = camposObrigatoriosFaltando(body);
  if (faltando.length > 0) {
    response.status(400).json({ message: `Preencha antes de salvar: ${faltando.join(", ")}.` });
    return;
  }

  const conflict = await checkProductNameConflict(normalizeText(name), request.params.id);
  if (!conflict.ok) {
    response.status(409).json({ message: conflict.message });
    return;
  }

  const [previous] = await prisma.$queryRaw<Array<Record<string, unknown>>>`
    SELECT
      "id", "inventorySectorId", "categoryId", "subcategoryId", "unit", "stockUnit", "accountType", "controlsStock",
      "isActive", "nature", "dreCategoryId", "externalCode", "estoqueMinimo", "estoqueIdeal", "leadTimeCompraDias", "fornecedorPrincipalId",
      "storageLocation", "storageCorridor", "storageShelf", "storagePosition", "storageNotes"
    FROM "Product"
    WHERE "id" = ${request.params.id}
  `;
  if (!previous) {
    response.status(404).json({ message: "Produto nao encontrado." });
    return;
  }
  const classificacao = await resolverClassificacao(body, typeof previous.categoryId === "string" ? previous.categoryId : null);
  if ("erro" in classificacao) {
    response.status(400).json({ message: classificacao.erro });
    return;
  }
  const sector = body.inventorySectorId ? null : await findOrCreateSector(body.sectorName);
  // Compara na forma canonica: uma tela aberta antes da renumeracao devolve
  // "001196" para um produto que agora e "1196" — mesmo codigo, nao uma
  // tentativa de troca.
  const incomingCode = normalizeProductCode(body.externalCode);
  const currentCode = normalizeProductCode(previous.externalCode);
  if (incomingCode && currentCode && incomingCode !== currentCode) {
    await auditLog({
      userId: user.id,
      action: "BLOCK_PRODUCT_CODE_CHANGE",
      entity: "Product",
      entityId: request.params.id,
      previousValue: { externalCode: previous.externalCode },
      newValue: { attemptedExternalCode: incomingCode },
      ipAddress: requestIp(request),
      userAgent: String(request.headers["user-agent"] ?? "")
    });
    response.status(400).json({ message: "Codigo do produto e gerado pelo sistema e nao pode ser alterado." });
    return;
  }
  const persistedExternalCode = previous.externalCode ? String(previous.externalCode) : await ensureUniqueProductCode();
  const unitMeasure = await unitCodeFromId(body.unitMeasureId);

  // Saldo, custo medio, contagens e compras convertidas estao na unidade de contagem
  // atual. Trocar a unidade nao converte nada disso: 10 CX viram "10 UN" e o custo
  // da caixa vira custo da unidade. So passa com confirmacao explicita.
  const contagemAntes = normalizarUnidade(previous.stockUnit ?? previous.unit);
  const contagemDepois = normalizarUnidade(normalizeUnit(body.stockUnit ?? body.baseUnit) ?? unitMeasure?.code ?? null);
  const trocouContagem = Boolean(contagemAntes) && contagemAntes !== contagemDepois;
  if (trocouContagem) {
    const [uso] = await prisma.$queryRaw<Array<{ compras: bigint; contagens: bigint; saldo: Prisma.Decimal | null }>>`
      SELECT
        (SELECT COUNT(*) FROM "PurchaseItem" WHERE "productId" = ${request.params.id}) AS compras,
        (SELECT COUNT(*) FROM "OperationalInventoryItem" WHERE "productId" = ${request.params.id} AND "countedQuantity" IS NOT NULL) AS contagens,
        (SELECT "currentQuantity" FROM "InventoryStock" WHERE "productId" = ${request.params.id}) AS saldo
    `;
    const temHistorico = Number(uso?.compras ?? 0) > 0 || Number(uso?.contagens ?? 0) > 0 || Number(uso?.saldo ?? 0) !== 0;
    if (temHistorico && body.confirmarTrocaDaUnidadeDeContagem !== true) {
      response.status(409).json({
        code: "TROCA_DA_UNIDADE_DE_CONTAGEM",
        message:
          `Este produto é contado em ${contagemAntes} e já tem ${Number(uso?.compras ?? 0)} compra(s) e ${Number(uso?.contagens ?? 0)} contagem(ns) nessa unidade. ` +
          `Trocar para ${contagemDepois || "(vazio)"} não converte saldo, custo médio nem contagens anteriores. ` +
          `Confirme só se a unidade estava errada desde o início.`
      });
      return;
    }
  }

  const product = await prisma.product.update({
    where: { id: request.params.id },
    data: {
      externalCode: persistedExternalCode,
      name,
      normalizedName: normalizeText(name),
      unit: unitMeasure?.code ?? null,
      unitMeasureId: unitMeasure?.id ?? null,
      // Campo ausente não apaga: cliente que não conhece o campo não pode zerar o que a tela nova gravou.
      ...(body.accountType === undefined ? {} : { accountType: body.accountType || null }),
      // Cliente que nao conhece a natureza nao manda o campo: sem isso, salvar
      // pela tela antiga apagaria o que a tela nova gravou.
      ...(body.nature === undefined ? {} : { nature: body.nature }),
      // Campo ausente mantém o que o produto já tem: cliente que não manda estoque nem situação
      // ligava o controle de estoque de quem não conta e reativava produto inativo.
      controlsStock: body.controlsStock ?? (typeof previous.controlsStock === "boolean" ? previous.controlsStock : true),
      ...(body.dreCategoryId === undefined ? {} : { dreCategoryId: body.dreCategoryId || null }),
      notes: body.notes || null,
      isActive: body.isActive ?? (typeof previous.isActive === "boolean" ? previous.isActive : true),
      categoryId: classificacao.categoryId,
      subcategoryId: classificacao.subcategoryId,
      inventorySectorId: body.inventorySectorId || sector?.id || null
    },
    include: { category: true, subcategory: true, inventorySector: true, aliases: true, dreCategory: true }
  });

  const locationChanged =
    previous?.storageLocation !== asText(body.storageLocation) ||
    previous?.storageCorridor !== asText(body.storageCorridor) ||
    previous?.storageShelf !== asText(body.storageShelf) ||
    previous?.storagePosition !== asText(body.storagePosition) ||
    previous?.storageNotes !== asText(body.storageNotes);
  const classificationChanged =
    previous?.inventorySectorId !== product.inventorySectorId ||
    previous?.categoryId !== product.categoryId ||
    previous?.subcategoryId !== product.subcategoryId ||
    previous?.nature !== product.nature ||
    previous?.dreCategoryId !== product.dreCategoryId ||
    previous?.controlsStock !== product.controlsStock ||
    locationChanged;

  if (classificationChanged) {
    await prisma.$executeRaw`
      INSERT INTO "AuditLog" ("id", "userId", "action", "entity", "entityId", "previousValue", "newValue")
      VALUES (
        ${crypto.randomUUID()}, ${user.id}, 'RECLASSIFY_PRODUCT', 'Product', ${product.id},
        CAST(${JSON.stringify(previous)} AS jsonb),
        CAST(${JSON.stringify({
          inventorySectorId: product.inventorySectorId,
          categoryId: product.categoryId,
          subcategoryId: product.subcategoryId,
          nature: product.nature,
          dreCategoryId: product.dreCategoryId,
          controlsStock: product.controlsStock,
          storageLocation: asText(body.storageLocation),
          storageCorridor: asText(body.storageCorridor),
          storageShelf: asText(body.storageShelf),
          storagePosition: asText(body.storagePosition),
          storageNotes: asText(body.storageNotes)
        })} AS jsonb)
      )
    `;
  }

  // O conflito ja foi barrado no topo da rota, entao aqui o apelido ou nao
  // existe ou ja e deste produto. Sem `.catch` mudo: se falhar, a rota falha —
  // apelido errado desvia a importacao de compras para outro produto.
  await prisma.productAlias.upsert({
    where: { normalizedAlias: normalizeText(name) },
    create: { alias: name, normalizedAlias: normalizeText(name), productId: product.id },
    update: { alias: name, productId: product.id }
  });
  await updateProductConversionDefaults(product.id, body);
  const purchaseParamsChanged =
    String(previous?.estoqueMinimo ?? "") !== String(parseDecimalInput(body.estoqueMinimo) ?? "") ||
    String(previous?.estoqueIdeal ?? "") !== String(parseDecimalInput(body.estoqueIdeal) ?? "") ||
    String(previous?.leadTimeCompraDias ?? "") !== String(body.leadTimeCompraDias ?? "") ||
    String(previous?.fornecedorPrincipalId ?? "") !== String(asText(body.fornecedorPrincipalId) ?? "");
  await syncProductPurchaseParameters(product.id, body);
  if (purchaseParamsChanged) {
    await auditLog({
      userId: user.id,
      action: "UPDATE_PRODUCT_PURCHASE_PARAMETERS",
      entity: "Product",
      entityId: product.id,
      previousValue: {
        estoqueMinimo: previous?.estoqueMinimo,
        estoqueIdeal: previous?.estoqueIdeal,
        leadTimeCompraDias: previous?.leadTimeCompraDias,
        fornecedorPrincipalId: previous?.fornecedorPrincipalId
      },
      newValue: {
        estoqueMinimo: parseDecimalInput(body.estoqueMinimo),
        estoqueIdeal: parseDecimalInput(body.estoqueIdeal),
        leadTimeCompraDias: body.leadTimeCompraDias,
        fornecedorPrincipalId: asText(body.fornecedorPrincipalId)
      },
      ipAddress: requestIp(request),
      userAgent: String(request.headers["user-agent"] ?? "")
    });
  }
  await replaceProductUnitConversions(product.id, conversoes.enviadas, conversoesCarregadas(body));
  await auditLog({
    userId: user.id,
    action: "UPDATE_PRODUCT",
    entity: "Product",
    entityId: product.id,
    previousValue: previous,
    newValue: {
      ...body,
      externalCode: product.externalCode,
      unitMeasureId: product.unitMeasureId,
      controlsStock: product.controlsStock
    },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });

  response.json((await hydrateProductConversionFields([product]))[0]);
});

/** Um produto, no mesmo formato da listagem: o editor abre por rota e precisa carregar so o que vai editar. */
productRouter.get("/:id", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA", "ESTOQUISTA", "VISUALIZACAO"]);
  if (!user) return;

  const product = await prisma.product.findUnique({
    where: { id: request.params.id },
    include: { category: true, subcategory: true, inventorySector: true, aliases: true, dreCategory: true }
  });
  if (!product) {
    response.status(404).json({ message: "Produto nao encontrado." });
    return;
  }
  response.json((await hydrateProductConversionFields([product]))[0]);
});

productRouter.get("/:id/history", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA", "ESTOQUISTA", "VISUALIZACAO"]);
  if (!user) return;

  const product = await prisma.product.findFirst({
    where: { id: request.params.id },
    include: { category: true, subcategory: true, inventorySector: true }
  });
  if (!product) {
    response.status(404).json({ message: "Produto nao encontrado." });
    return;
  }

  const [counts, purchases, cmvUsage] = await Promise.all([
    prisma.$queryRaw<Array<{
      date: Date;
      inventoryCode: string;
      inventoryType: string;
      inventoryStatus: string;
      countedQuantity: Prisma.Decimal | null;
      notes: string | null;
      itemStatus: string;
    }>>`
      SELECT inv."date", inv."code" AS "inventoryCode", inv."type" AS "inventoryType", inv."status" AS "inventoryStatus",
             item."countedQuantity", item."notes", item."status" AS "itemStatus"
      FROM "OperationalInventoryItem" item
      JOIN "OperationalInventory" inv ON inv."id" = item."inventoryId"
      WHERE item."productId" = ${request.params.id}
      ORDER BY inv."date" DESC, inv."createdAt" DESC
      LIMIT 120
    `,
    prisma.$queryRaw<Array<{
      date: Date;
      supplierName: string;
      quantity: Prisma.Decimal;
      unit: string | null;
      unitPrice: Prisma.Decimal;
      totalPrice: Prisma.Decimal;
      convertedUnit: string | null;
      convertedUnitPrice: Prisma.Decimal | null;
      convertedQuantity: Prisma.Decimal | null;
      purchaseNumber: string | null;
      invoiceNumber: string | null;
    }>>`
      SELECT pu."purchaseDate" AS "date", s."name" AS "supplierName", item."quantity", item."unit",
             item."unitPrice", item."totalPrice", item."convertedUnit", item."convertedUnitPrice", item."convertedQuantity",
             pu."purchaseNumber", pu."invoiceNumber"
      FROM "PurchaseItem" item
      JOIN "Purchase" pu ON pu."id" = item."purchaseId"
      JOIN "Supplier" s ON s."id" = pu."supplierId"
      WHERE item."productId" = ${request.params.id}
        AND pu."status" <> 'CANCELLED'
      ORDER BY pu."purchaseDate" DESC, pu."id" DESC
      LIMIT 120
    `,
    prisma.$queryRaw<Array<{
      periodCode: string | null;
      startDate: Date;
      endDate: Date;
      initialInventory: string | null;
      finalInventory: string | null;
      initialQuantity: Prisma.Decimal | null;
      finalQuantity: Prisma.Decimal | null;
      purchaseQuantity: Prisma.Decimal | null;
      consumptionEstimated: Prisma.Decimal | null;
      averageDailyConsumption: Prisma.Decimal | null;
      coverageDays: Prisma.Decimal | null;
      variation: Prisma.Decimal | null;
    }>>`
      WITH purchase_period AS (
        SELECT p."id" AS "periodId", SUM(COALESCE(item."convertedQuantity", item."quantity", 0)) AS "purchaseQuantity"
        FROM "CmvPeriod" p
        JOIN "Purchase" purchase ON purchase."purchaseDate" >= p."dataInicial" AND purchase."purchaseDate" <= p."dataFinal"
        JOIN "PurchaseItem" item ON item."purchaseId" = purchase."id" AND item."productId" = ${request.params.id}
        JOIN "Product" item_product ON item_product."id" = item."productId"
        WHERE purchase."status" <> 'CANCELLED'
          AND ${sqlCompraNaUnidadeDeContagem("item", "item_product")}
        GROUP BY p."id"
      )
      SELECT p."code" AS "periodCode", p."dataInicial" AS "startDate", p."dataFinal" AS "endDate",
             i."originalFileName" AS "initialInventory", f."originalFileName" AS "finalInventory",
             ii."quantity" AS "initialQuantity", fi."quantity" AS "finalQuantity",
             COALESCE(pp."purchaseQuantity", 0) AS "purchaseQuantity",
             CASE
              WHEN ii."quantity" IS NOT NULL AND fi."quantity" IS NOT NULL
              THEN ii."quantity" + COALESCE(pp."purchaseQuantity", 0) - fi."quantity"
              ELSE NULL
             END AS "consumptionEstimated",
             CASE
              WHEN ii."quantity" IS NOT NULL AND fi."quantity" IS NOT NULL
              THEN (ii."quantity" + COALESCE(pp."purchaseQuantity", 0) - fi."quantity") / GREATEST(EXTRACT(DAY FROM (p."dataFinal" - p."dataInicial")) + 1, 1)
              ELSE NULL
             END AS "averageDailyConsumption",
             CASE
              WHEN ii."quantity" IS NOT NULL AND fi."quantity" IS NOT NULL
                AND ((ii."quantity" + COALESCE(pp."purchaseQuantity", 0) - fi."quantity") / GREATEST(EXTRACT(DAY FROM (p."dataFinal" - p."dataInicial")) + 1, 1)) > 0
              THEN fi."quantity" / ((ii."quantity" + COALESCE(pp."purchaseQuantity", 0) - fi."quantity") / GREATEST(EXTRACT(DAY FROM (p."dataFinal" - p."dataInicial")) + 1, 1))
              ELSE NULL
             END AS "coverageDays",
             (fi."quantity" - ii."quantity") AS "variation"
      FROM "CmvPeriod" p
      LEFT JOIN "InventorySnapshot" i ON i."id" = p."estoqueInicialSnapshotId"
      LEFT JOIN "InventorySnapshot" f ON f."id" = p."estoqueFinalSnapshotId"
      LEFT JOIN "InventorySnapshotItem" ii ON ii."snapshotId" = i."id" AND ii."productId" = ${request.params.id}
      LEFT JOIN "InventorySnapshotItem" fi ON fi."snapshotId" = f."id" AND fi."productId" = ${request.params.id}
      LEFT JOIN purchase_period pp ON pp."periodId" = p."id"
      WHERE ii."id" IS NOT NULL OR fi."id" IS NOT NULL
      ORDER BY p."dataInicial" DESC
      LIMIT 60
    `
  ]);

  response.json({
    product,
    counts: counts.map((row) => ({
      ...row,
      countedQuantity: row.countedQuantity == null ? null : Number(row.countedQuantity)
    })),
    purchases: purchases.map(({ convertedUnit: _cu, convertedUnitPrice: _cp, convertedQuantity: _cq, ...row }) => ({
      ...row,
      quantity: Number(row.quantity),
      unitPrice: Number(row.unitPrice),
      totalPrice: Number(row.totalPrice)
    })),
    priceComparison: compararPrecos(
      purchases.map((row) => ({
        date: row.date.toISOString().slice(0, 10),
        supplierName: row.supplierName,
        unit: row.unit,
        unitPrice: Number(row.unitPrice),
        quantity: Number(row.quantity),
        convertedUnit: row.convertedUnit,
        convertedUnitPrice: row.convertedUnitPrice == null ? null : Number(row.convertedUnitPrice),
        convertedQuantity: row.convertedQuantity == null ? null : Number(row.convertedQuantity)
      }))
    ),
    cmvUsage: cmvUsage.map((row) => ({
      ...row,
      initialQuantity: row.initialQuantity == null ? null : Number(row.initialQuantity),
      finalQuantity: row.finalQuantity == null ? null : Number(row.finalQuantity),
      purchaseQuantity: row.purchaseQuantity == null ? null : Number(row.purchaseQuantity),
      consumptionEstimated: row.consumptionEstimated == null ? null : Number(row.consumptionEstimated),
      averageDailyConsumption: row.averageDailyConsumption == null ? null : Number(row.averageDailyConsumption),
      coverageDays: row.coverageDays == null ? null : Number(row.coverageDays),
      variation: row.variation == null ? null : Number(row.variation)
    }))
  });
});

productRouter.post("/:id/aliases", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  const alias = String(request.body.alias ?? "").trim();
  if (!alias) {
    response.status(400).json({ message: "Informe o apelido do produto." });
    return;
  }

  const normalizedAlias = normalizeText(alias);
  if (!normalizedAlias) {
    response.status(400).json({ message: "Apelido invalido." });
    return;
  }

  const product = await prisma.product.findUnique({
    where: { id: request.params.id },
    select: { id: true, name: true }
  });
  if (!product) {
    response.status(404).json({ message: "Produto nao encontrado." });
    return;
  }

  const conflict = await checkProductNameConflict(normalizedAlias, product.id);
  if (!conflict.ok) {
    response.status(409).json({ message: conflict.message });
    return;
  }

  const productAlias = await prisma.productAlias.upsert({
    where: { normalizedAlias },
    create: { alias, normalizedAlias, productId: product.id },
    update: { alias, productId: product.id }
  });

  await auditLog({
    userId: user.id,
    action: "ADD_PRODUCT_ALIAS",
    entity: "Product",
    entityId: product.id,
    newValue: { alias, normalizedAlias },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });

  response.status(201).json(productAlias);
});

productRouter.patch("/:id/status", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA"]);
  if (!user) return;

  // Boolean(request.body.isActive) tratava corpo ausente como false, entao um
  // PATCH sem corpo inativava o produto em silencio.
  const data = parseBody(productStatusSchema, request.body, response);
  if (!data) return;

  const product = await prisma.product.update({
    where: { id: request.params.id },
    data: { isActive: data.isActive },
    include: { category: true, subcategory: true, inventorySector: true, aliases: true, dreCategory: true }
  });
  await auditLog({
    userId: user.id,
    action: data.isActive ? "REACTIVATE_PRODUCT" : "INACTIVATE_PRODUCT",
    entity: "Product",
    entityId: product.id,
    newValue: { isActive: product.isActive },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });

  response.json(product);
});
