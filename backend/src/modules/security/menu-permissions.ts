import type { NextFunction, Request, Response } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../../config/database.js";
import { getSessionUser, type SessionUser, type UserRole } from "./security-utils.js";

export type PermissionAction = "view" | "create" | "edit" | "delete" | "approve" | "admin";
export type ModulePermission = Record<PermissionAction, boolean>;
export type ModulePermissionMap = Record<MenuId, ModulePermission>;
export type MenuAccessLevel = "NONE" | "VIEW" | "FULL";

export const permissionActions: PermissionAction[] = ["view", "create", "edit", "delete", "approve", "admin"];
export const accessLevels: MenuAccessLevel[] = ["NONE", "VIEW", "FULL"];

export const menuCatalog = [
  { id: "dashboard", label: "Dashboard", group: "Visao geral" },
  // Calendário: junta eventos, anotações, feriados e folgas. Cada camada segue ainda a permissão do módulo de origem.
  // Categorias e datas comemorativas são configuração: pedem "administrar".
  { id: "calendar", label: "Calendário", group: "Visao geral" },
  // Sem rota própria: libera prazos financeiros no Calendário (junto da permissão de valores do módulo de origem).
  { id: "calendar-values", label: "Calendário: prazos financeiros", group: "Visao geral" },
  { id: "calendar-board", label: "Calendário: Modo Lousa", group: "Visao geral" },
  { id: "purchases", label: "Compras", group: "Operacao" },
  { id: "purchase-orders", label: "Pedidos de compra", group: "Operacao" },
  { id: "payables", label: "Financeiro / Contas a pagar", group: "Financeiro" },
  { id: "receivables", label: "Financeiro / Contas a receber", group: "Financeiro" },
  { id: "ifood-expenses", label: "Financeiro / Despesas iFood", group: "Financeiro" },
  { id: "revenue", label: "Faturamento diario", group: "Financeiro" },
  { id: "faturamento-salao", label: "Faturamento Salao (Agile PDV)", group: "Financeiro" },
  { id: "analise-salao", label: "Analise do Salao (cancelamentos e vendas por pessoa)", group: "Financeiro" },
  { id: "planning", label: "Planejamento (comparativo e cenários)", group: "Financeiro" },
  { id: "delivery-ifood", label: "Delivery iFood", group: "Financeiro" },
  { id: "delivery-noventa-nove", label: "Delivery 99 Food", group: "Financeiro" },
  { id: "delivery-keeta", label: "Delivery Keeta", group: "Financeiro" },
  { id: "integracao-ifood", label: "Integração iFood", group: "Integrações" },
  { id: "integracao-noventa-nove", label: "Integração 99 Food", group: "Integrações" },
  { id: "cards", label: "Cartoes", group: "Financeiro" },
  { id: "cash", label: "Caixa", group: "Financeiro" },
  { id: "cmv-real", label: "CMV Real", group: "CMV" },
  { id: "monthly-closing", label: "Fechamento mensal", group: "CMV" },
  { id: "inventory", label: "Estoque", group: "Estoque" },
  { id: "products", label: "Produtos", group: "Estoque" },
  { id: "inventory-movements", label: "Movimentacoes", group: "Estoque" },
  { id: "inventory-counting", label: "Contagem", group: "Estoque" },
  { id: "inventory-official", label: "Inventario", group: "Estoque" },
  { id: "inventory-reports", label: "Relatorios", group: "Estoque" },
  // Visibilidade de custo dentro do Estoque (custo medio, KG/CX/UN, custo das
  // movimentacoes). Modulo proprio para que o admin libere pessoa a pessoa, em vez de
  // a regra ficar presa ao cargo. Nao tem rota propria: e aplicado no payload de
  // /inventory/stocks e /inventory/movements via userHasPermission.
  { id: "inventory-costs", label: "Custos do estoque", group: "Estoque" },
  // Desperdicio de insumo: quem lanca ve e cria; cancelar pede "excluir". O valor em R$ so
  // aparece para quem tem "inventory-costs" (aplicado no payload, como em /inventory/movements).
  { id: "inventory-waste", label: "Desperdicio", group: "Estoque" },
  { id: "requisitions", label: "Requisições", group: "Estoque" },
  { id: "suppliers", label: "Fornecedores", group: "Cadastros" },
  { id: "companies", label: "Empresas", group: "Cadastros" },
  { id: "employees", label: "Funcionarios", group: "Pessoas" },
  // Gerar link da ficha cadastral, ver os documentos enviados e concluir. Concluir também
  // exige criar/editar Funcionarios (checado na rota), porque grava no cadastro.
  { id: "employee-forms", label: "Fichas cadastrais", group: "Pessoas" },
  { id: "schedule", label: "Escala", group: "Pessoas" },
  // Ocorrências (atraso, uniforme…): descontam pontos da gorjeta do ciclo. Cancelar pede "excluir";
  // criar e editar os tipos (e os pontos padrão) pede "administrar".
  { id: "employee-occurrences", label: "Ocorrências", group: "Pessoas" },
  { id: "payroll", label: "Folha de pagamento (inclui Vale-transporte, Adiantamento e Rescisões)", group: "Folha" },
  { id: "payroll-tips", label: "Apuração de gorjeta (inclui Retorno do RH)", group: "Folha" },
  { id: "extras", label: "Extras (diárias)", group: "Folha" },
  { id: "import", label: "Importacoes", group: "Dados" },
  { id: "catalog-imports", label: "Importar cadastros", group: "Dados" },
  { id: "payment-methods", label: "Metodos de pagamento", group: "Configuracoes" },
  { id: "master-data", label: "Pequenos gastos e cadastros base", group: "Configuracoes" },
  { id: "users", label: "Usuarios", group: "Configuracoes" },
  { id: "audit", label: "Auditoria", group: "Configuracoes" },
  // Comunicados aos usuários: ver o histórico pede "ver"; publicar pede "criar".
  { id: "announcements", label: "Comunicados", group: "Configuracoes" },
  { id: "tax-payments", label: "Impostos e Guias", group: "Financeiro" },
  { id: "supplier-cycles", label: "Ciclos de fornecedor", group: "Financeiro" },
  // Compras pagas do bolso de um funcionario: conferir os comprovantes e fechar o titulo da pessoa.
  { id: "reimbursements", label: "Reembolsos", group: "Financeiro" },
  // Parcelamento em lote de uma dívida com um fornecedor: cada parcela vira uma conta a pagar. Cancelar e renegociar pedem "excluir".
  { id: "installment-plans", label: "Parcelamentos", group: "Financeiro" },
  // Coleta de óleo de fritura (Retióleo): certificado de destino final e conferência do PIX. Cancelar pede "excluir".
  { id: "oil-collections", label: "Coleta de óleo", group: "Operacao" },
  { id: "dre", label: "DRE Gerencial", group: "Financeiro" },
  { id: "dishes", label: "Fichas Técnicas", group: "Cardápio" },
  { id: "buffet-plates", label: "Plaquinhas do buffet", group: "Cardápio" },
  // Painel de eventos: histórico dos eventos vizinhos e decisão do dia (buffet, reservas).
  // Mudar os limites do P/M/G e a capacidade do salão é configuração do módulo: pede admin.
  { id: "events", label: "Painel de eventos", group: "Operacao" },
  // Reservas & Eventos. "Valores de eventos" e "Exportar clientes" não têm tela própria: são módulos à
  // parte para o admin liberar pessoa a pessoa quem vê preço e parcelas e quem tira a base de contatos.
  { id: "reservations", label: "Reservas (agenda)", group: "Reservas & Eventos" },
  { id: "reservation-events", label: "Eventos reservados", group: "Reservas & Eventos" },
  { id: "reservation-events-values", label: "Valores de eventos (preços e parcelas)", group: "Reservas & Eventos" },
  { id: "customers", label: "Clientes", group: "Reservas & Eventos" },
  { id: "customers-export", label: "Exportar clientes (CSV)", group: "Reservas & Eventos" },
  { id: "notifications", label: "Notificações WhatsApp", group: "Configuracoes" },
  { id: "doc-intake", label: "Leitura de documentos", group: "Dados" },
  // PDV nativo (salão). Cancelar item, estornar, desconto e remover taxa pedem também o PIN de quem tem
  // "aprovar" em pdv-supervisao, conferido no serviço. Nada do PDV grava em faturamento, Caixa, estoque ou DRE.
  { id: "pdv", label: "PDV: vender (mesas e contas)", group: "PDV" },
  { id: "pdv-turno", label: "PDV: turno do caixa (abrir, sangria, fechar)", group: "PDV" },
  { id: "pdv-supervisao", label: "PDV: supervisão (PIN para cancelar e dar desconto)", group: "PDV" },
  { id: "pdv-cadastros", label: "PDV: cadastros (produtos, mesas, preços, terminais)", group: "PDV" },
  { id: "pdv-fiscal", label: "PDV: fiscal (emitente, certificado, cadastro fiscal, notas)", group: "PDV" },
  { id: "pdv-relatorios", label: "PDV: relatórios (painel de vendas e caixa)", group: "PDV" }
] as const;

export type MenuId = (typeof menuCatalog)[number]["id"];

type PermissionRow = {
  menuId: string;
  accessLevel?: string;
  canView: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canApprove: boolean;
  canAdmin: boolean;
};

export type PermissionRequestContext = {
  menuId: MenuId;
  action: PermissionAction;
  /** Módulos cujo "ver" também libera esta leitura (listas de apoio de outra tela). */
  leituraTambemPor?: MenuId[];
};

// Listas de apoio que outras telas carregam para montar o lançamento. Quem só lança
// compra ou requisição não precisa ter acesso às telas de cadastro: o "ver" da tela
// que consome libera a LISTA (GET da raiz, caminho exato). Criar, editar e as
// sub-rotas seguem pedindo o módulo do cadastro.
// Falha de 27/11/2026: compra sem formas de pagamento e unidades (Compras, PR #284);
// requisição sem unidade na linha e sem filtro de setor (Requisições).
const LISTAS_DE_APOIO: ReadonlyMap<string, MenuId[]> = new Map<string, MenuId[]>([
  ["/payment-methods", ["purchases"]],
  ["/master-data/units", ["purchases", "requisitions"]],
  ["/master-data/small-expense-types", ["purchases"]],
  ["/master-data/sectors", ["requisitions"]],
  ["/cards", ["purchases"]]
]);

function leituraTambemPor(request: Request): MenuId[] | undefined {
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") return undefined;
  const consumidores = LISTAS_DE_APOIO.get(caminhoDaPermissao(request));
  return consumidores ? [...consumidores] : undefined;
}

/** Qual módulo libera a requisição: o dela ou, só na leitura de lista de apoio, um alternativo. */
export function permissaoQueLibera(
  permissions: Partial<Record<MenuId, ModulePermission>>,
  context: PermissionRequestContext
): { menuId: MenuId; permission: ModulePermission } | null {
  const propria = permissions[context.menuId];
  if (hasModulePermission(propria, context.action)) return { menuId: context.menuId, permission: propria as ModulePermission };
  if (context.action !== "view") return null;
  for (const menuId of context.leituraTambemPor ?? []) {
    const alternativa = permissions[menuId];
    if (hasModulePermission(alternativa, "view")) return { menuId, permission: alternativa as ModulePermission };
  }
  return null;
}

const menuIds = new Set<string>(menuCatalog.map((menu) => menu.id));
const levelWeight: Record<MenuAccessLevel, number> = { NONE: 0, VIEW: 1, FULL: 2 };

function emptyPermission(): ModulePermission {
  return { view: false, create: false, edit: false, delete: false, approve: false, admin: false };
}

function fullPermission(): ModulePermission {
  return { view: true, create: true, edit: true, delete: true, approve: true, admin: true };
}

function normalizeLevel(value: unknown): MenuAccessLevel {
  return accessLevels.includes(value as MenuAccessLevel) ? value as MenuAccessLevel : "NONE";
}

export function normalizePermission(value: Partial<ModulePermission> | null | undefined): ModulePermission {
  const next: ModulePermission = {
    view: Boolean(value?.view),
    create: Boolean(value?.create),
    edit: Boolean(value?.edit),
    delete: Boolean(value?.delete),
    approve: Boolean(value?.approve),
    admin: Boolean(value?.admin)
  };

  if (next.admin) {
    return fullPermission();
  }

  if (next.create || next.edit || next.delete || next.approve) {
    next.view = true;
  }

  if (!next.view) {
    next.create = false;
    next.edit = false;
    next.delete = false;
    next.approve = false;
  }

  return next;
}

function permissionFromLevel(accessLevel: MenuAccessLevel): ModulePermission {
  if (accessLevel === "FULL") return fullPermission();
  if (accessLevel === "VIEW") return { ...emptyPermission(), view: true };
  return emptyPermission();
}

function permissionFromRow(row?: PermissionRow): ModulePermission {
  if (!row) return emptyPermission();
  const fromFlags = normalizePermission({
    view: row.canView,
    create: row.canCreate,
    edit: row.canEdit,
    delete: row.canDelete,
    approve: row.canApprove,
    admin: row.canAdmin
  });

  if (fromFlags.view || fromFlags.create || fromFlags.edit || fromFlags.delete || fromFlags.approve || fromFlags.admin) {
    return fromFlags;
  }

  return permissionFromLevel(normalizeLevel(row.accessLevel));
}

export function permissionToAccessLevel(permission: Partial<ModulePermission> | null | undefined): MenuAccessLevel {
  const normalized = normalizePermission(permission);
  if (normalized.admin || normalized.create || normalized.edit || normalized.delete || normalized.approve) return "FULL";
  if (normalized.view) return "VIEW";
  return "NONE";
}

export function isMenuId(value: string): value is MenuId {
  return menuIds.has(value);
}

// Itens do menu lateral que não são módulo próprio no catálogo: herdam a permissão do
// módulo que a tela opera (o mesmo permissionId do frontend). Servem para o favorito
// ser aceito e conferido pela permissão certa.
const MENUS_AUXILIARES: Record<string, MenuId> = {
  rescisoes: "payroll",
  ferias: "payroll",
  brindes: "payroll",
  "cmv-metas": "cmv-real",
  "rh-retorno": "payroll-tips",
  // A antiga "Folha e VT" virou três telas (14/10/2026); as duas novas herdam a da Folha.
  "payroll-vt": "payroll",
  "payroll-adiantamento": "payroll",
};

/** Módulo que autoriza um item de menu favoritado (o próprio, ou o herdado), ou null se não existe. */
export function menuDoFavorito(chave: string): MenuId | null {
  if (isMenuId(chave)) return chave;
  return MENUS_AUXILIARES[chave] ?? null;
}

export function hasModulePermission(permission: Partial<ModulePermission> | null | undefined, action: PermissionAction) {
  const normalized = normalizePermission(permission);
  return action === "view"
    ? normalized.view
    : normalized.admin || normalized[action];
}

export function canAccessLevel(current: MenuAccessLevel | undefined, required: MenuAccessLevel) {
  return levelWeight[current ?? "NONE"] >= levelWeight[required];
}

/** Cliente do banco: o global ou o de uma transação em andamento. */
export type ClienteDoBanco = Pick<Prisma.TransactionClient, "$queryRaw">;

async function queryRolePermissionRows(role: UserRole, db: ClienteDoBanco) {
  return db.$queryRaw<PermissionRow[]>`
    SELECT
      "menuId",
      "accessLevel"::text AS "accessLevel",
      "canView",
      "canCreate",
      "canEdit",
      "canDelete",
      "canApprove",
      "canAdmin"
    FROM "RoleMenuPermission"
    WHERE "role" = CAST(${role} AS "UserRole")
  `;
}

async function queryUserPermissionRows(userId: string, db: ClienteDoBanco) {
  return db.$queryRaw<PermissionRow[]>`
    SELECT
      "menuId",
      "accessLevel"::text AS "accessLevel",
      "canView",
      "canCreate",
      "canEdit",
      "canDelete",
      "canApprove",
      "canAdmin"
    FROM "UserMenuPermission"
    WHERE "userId" = ${userId}
  `;
}

export async function getRoleModulePermissions(role: UserRole, db: ClienteDoBanco = prisma) {
  const rows = await queryRolePermissionRows(role, db);
  return Object.fromEntries(menuCatalog.map((menu) => {
    const row = rows.find((item) => item.menuId === menu.id);
    return [menu.id, permissionFromRow(row)];
  })) as ModulePermissionMap;
}

export async function getRoleMenuPermissions(role: UserRole) {
  const permissions = await getRoleModulePermissions(role);
  return Object.fromEntries(menuCatalog.map((menu) => [
    menu.id,
    permissionToAccessLevel(permissions[menu.id])
  ])) as Record<MenuId, MenuAccessLevel>;
}

function overridesFromRows(rows: PermissionRow[]) {
  return Object.fromEntries(rows
    .filter((row) => isMenuId(row.menuId))
    .map((row) => [row.menuId, permissionFromRow(row)])) as Partial<ModulePermissionMap>;
}

export async function getUserModuleOverrides(userId: string, db: ClienteDoBanco = prisma) {
  return overridesFromRows(await queryUserPermissionRows(userId, db));
}

/** Ajustes individuais de vários usuários numa consulta só. */
export async function getModuleOverridesDeUsuarios(userIds: string[], db: ClienteDoBanco = prisma) {
  const rows = userIds.length === 0 ? [] : await db.$queryRaw<Array<PermissionRow & { userId: string }>>`
    SELECT "userId", "menuId", "accessLevel"::text AS "accessLevel", "canView", "canCreate", "canEdit", "canDelete", "canApprove", "canAdmin"
    FROM "UserMenuPermission"
    WHERE "userId" IN (${Prisma.join(userIds)})
  `;
  return new Map(userIds.map((userId) => [userId, overridesFromRows(rows.filter((row) => row.userId === userId))]));
}

export async function getUserMenuOverrides(userId: string) {
  const overrides = await getUserModuleOverrides(userId);
  return Object.fromEntries(Object.entries(overrides).map(([menuId, permission]) => [
    menuId,
    permissionToAccessLevel(permission)
  ])) as Partial<Record<MenuId, MenuAccessLevel>>;
}

export async function getEffectiveModulePermissions(user: Pick<SessionUser, "id" | "role">, db: ClienteDoBanco = prisma) {
  if (user.role === "ADMIN") {
    return Object.fromEntries(menuCatalog.map((menu) => [menu.id, fullPermission()])) as ModulePermissionMap;
  }

  const [rolePermissions, overrides] = await Promise.all([
    getRoleModulePermissions(user.role, db),
    getUserModuleOverrides(user.id, db)
  ]);
  return combinarPermissoes(user.role, rolePermissions, overrides);
}

/** Acesso efetivo: ADMIN tem tudo; os demais usam o ajuste individual e, sem ele, o padrão do perfil. */
export function combinarPermissoes(
  role: UserRole,
  rolePermissions: Partial<ModulePermissionMap>,
  overrides: Partial<ModulePermissionMap>
) {
  return Object.fromEntries(menuCatalog.map((menu) => [
    menu.id,
    role === "ADMIN" ? fullPermission() : normalizePermission(overrides[menu.id] ?? rolePermissions[menu.id] ?? emptyPermission())
  ])) as ModulePermissionMap;
}

export async function getEffectiveMenuPermissions(user: Pick<SessionUser, "id" | "role">) {
  const permissions = await getEffectiveModulePermissions(user);
  return Object.fromEntries(menuCatalog.map((menu) => [
    menu.id,
    permissionToAccessLevel(permissions[menu.id])
  ])) as Record<MenuId, MenuAccessLevel>;
}

export async function userHasPermission(user: Pick<SessionUser, "id" | "role">, menuId: MenuId, action: PermissionAction) {
  const permissions = await getEffectiveModulePermissions(user);
  return hasModulePermission(permissions[menuId], action);
}

export async function attachMenuPermissions<T extends SessionUser>(user: T) {
  const modulePermissions = await getEffectiveModulePermissions(user);
  return {
    ...user,
    menuPermissions: Object.fromEntries(menuCatalog.map((menu) => [
      menu.id,
      permissionToAccessLevel(modulePermissions[menu.id])
    ])) as Record<MenuId, MenuAccessLevel>,
    modulePermissions
  };
}

async function replacePermissionsTable(
  tableName: "RoleMenuPermission" | "UserMenuPermission",
  ownerKey: "role" | "userId",
  ownerValue: string,
  permissions: Partial<Record<MenuId, Partial<ModulePermission>>>,
  transacao?: Prisma.TransactionClient
) {
  const gravar = async (tx: Prisma.TransactionClient) => {
    if (tableName === "UserMenuPermission") {
      await tx.$executeRaw`DELETE FROM "UserMenuPermission" WHERE "userId" = ${ownerValue}`;
    } else {
      for (const menu of menuCatalog) {
        const normalized = normalizePermission(permissions[menu.id]);
        const accessLevel = permissionToAccessLevel(normalized);
        await tx.$executeRaw`
          INSERT INTO "RoleMenuPermission" ("role", "menuId", "accessLevel", "canView", "canCreate", "canEdit", "canDelete", "canApprove", "canAdmin", "updatedAt")
          VALUES (
            CAST(${ownerValue} AS "UserRole"),
            ${menu.id},
            CAST(${accessLevel} AS "MenuAccessLevel"),
            ${normalized.view},
            ${normalized.create},
            ${normalized.edit},
            ${normalized.delete},
            ${normalized.approve},
            ${normalized.admin},
            CURRENT_TIMESTAMP
          )
          ON CONFLICT ("role", "menuId")
          DO UPDATE SET
            "accessLevel" = EXCLUDED."accessLevel",
            "canView" = EXCLUDED."canView",
            "canCreate" = EXCLUDED."canCreate",
            "canEdit" = EXCLUDED."canEdit",
            "canDelete" = EXCLUDED."canDelete",
            "canApprove" = EXCLUDED."canApprove",
            "canAdmin" = EXCLUDED."canAdmin",
            "updatedAt" = CURRENT_TIMESTAMP
        `;
      }
      return;
    }

    for (const menu of menuCatalog) {
      const normalized = normalizePermission(permissions[menu.id]);
      const accessLevel = permissionToAccessLevel(normalized);
      await tx.$executeRaw`
        INSERT INTO "UserMenuPermission" ("userId", "menuId", "accessLevel", "canView", "canCreate", "canEdit", "canDelete", "canApprove", "canAdmin", "updatedAt")
        VALUES (
          ${ownerValue},
          ${menu.id},
          CAST(${accessLevel} AS "MenuAccessLevel"),
          ${normalized.view},
          ${normalized.create},
          ${normalized.edit},
          ${normalized.delete},
          ${normalized.approve},
          ${normalized.admin},
          CURRENT_TIMESTAMP
        )
      `;
    }
  };
  if (transacao) await gravar(transacao);
  else await prisma.$transaction(gravar);
}

export async function replaceUserModulePermissions(userId: string, permissions: Partial<Record<MenuId, Partial<ModulePermission>>>, transacao?: Prisma.TransactionClient) {
  await replacePermissionsTable("UserMenuPermission", "userId", userId, permissions, transacao);
}

export async function replaceRoleModulePermissions(role: UserRole, permissions: Partial<Record<MenuId, Partial<ModulePermission>>>, transacao?: Prisma.TransactionClient) {
  await replacePermissionsTable("RoleMenuPermission", "role", role, permissions, transacao);
}

export async function replaceUserMenuPermissions(userId: string, permissions: Partial<Record<MenuId, MenuAccessLevel>>) {
  await replaceUserModulePermissions(
    userId,
    Object.fromEntries(Object.entries(permissions).map(([menuId, accessLevel]) => [
      menuId,
      permissionFromLevel(normalizeLevel(accessLevel))
    ]))
  );
}

export async function replaceRoleMenuPermissions(role: UserRole, permissions: Partial<Record<MenuId, MenuAccessLevel>>) {
  await replaceRoleModulePermissions(
    role,
    Object.fromEntries(Object.entries(permissions).map(([menuId, accessLevel]) => [
      menuId,
      permissionFromLevel(normalizeLevel(accessLevel))
    ]))
  );
}

// O Express roteia sem diferenciar caixa e aceita barra no fim ("/EMPLOYEES",
// "/payroll/"), mas as regras abaixo comparam texto exato. Sem normalizar,
// "/EMPLOYEES" caía em "rota não catalogada" e passava SEM checar permissão
// (achado de 29/09/2026: funcionário, folha e demais módulos abriam para qualquer login).
function caminhoDaPermissao(request: Request): string {
  // Barras duplicadas também colapsam: o Express hoje responde 404 a "//rota", mas se um proxy
  // ou uma versão futura passar a rotear, o caminho cairia como não catalogado (público).
  return request.path.toLowerCase().replace(/\/{2,}/g, "/").replace(/\/+$/, "") || "/";
}

function menuFromRequest(request: Request): MenuId | null {
  const path = caminhoDaPermissao(request);
  const method = request.method.toUpperCase();
  if (path.startsWith("/auth")) return null;
  if (path.startsWith("/users")) return "users";
  if (path.startsWith("/audit")) return "audit";
  // Só os comunicados são um módulo. O restante de /avisos é de cada usuário e o próprio roteador exige a sessão.
  if (/^\/avisos\/comunicados(\/|$)/.test(path)) return "announcements";
  if (path.startsWith("/dashboard")) return "dashboard";
  if (/^\/calendario\/lousa(\/|$)/.test(path)) return "calendar-board";
  if (path.startsWith("/calendario")) return "calendar";
  if (/^\/pdv\/turno(\/|$)/.test(path)) return "pdv-turno";
  if (/^\/pdv\/cadastros(\/|$)/.test(path)) return "pdv-cadastros";
  if (/^\/pdv\/fiscal(\/|$)/.test(path)) return "pdv-fiscal";
  if (/^\/pdv\/supervisao(\/|$)/.test(path)) return "pdv-supervisao";
  if (/^\/pdv\/relatorios(\/|$)/.test(path)) return "pdv-relatorios";
  if (/^\/pdv(\/|$)/.test(path)) return "pdv";
  if (path.startsWith("/supplier-cycles")) return "supplier-cycles";
  if (path.startsWith("/reimbursements")) return "reimbursements";
  if (path.startsWith("/oil-collections")) return "oil-collections";
  if (path.startsWith("/planning")) return "planning";
  // Reservas & Eventos: prefixos de topo. Sem estas linhas as rotas passariam sem sessão.
  if (path === "/customers/export" && method === "POST") return "customers-export";
  if (path.startsWith("/customers")) return "customers";
  if (/^\/reservation-events\/[^/]+\/(installments|refund)(\/|$)/.test(path)) return "reservation-events-values";
  if (path.startsWith("/reservation-events")) return "reservation-events";
  if (path.startsWith("/reservations")) return "reservations";
  if (path.startsWith("/suppliers")) return "suppliers";
  if (path.startsWith("/companies")) return "companies";
  if (path.startsWith("/employees")) return "employees";
  if (path.startsWith("/employee-forms")) return "employee-forms";
  if (path.startsWith("/schedule")) return "schedule";
  // Baixa (so a baixa) de folha, lote da folha e imposto acontece no Contas a Pagar, inclusive em
  // lote: vale a permissao de quem paga. Sem isto, quem baixava varios titulos misturados recebia
  // 403 nos de folha/imposto, mesmo com editar no Contas a Pagar. Estorno continua no menu de origem.
  if (/^\/payroll\/(folha-lotes\/)?[^/]+\/pay$/.test(path) || /^\/tax-payments\/[^/]+\/pay$/.test(path)) return "payables";
  if (path.startsWith("/payroll/ocorrencias")) return "employee-occurrences";
  // Antes de /payroll: a gorjeta tem modulo proprio no controle de acesso.
  if (path.startsWith("/payroll/tip")) return "payroll-tips";
  if (path.startsWith("/payroll")) return "payroll";
  // Baixa e estorno de pagamento de extra acontecem no Contas a Pagar: vale a
  // permissão de quem paga, não a de quem lança diária (senão o financeiro via o
  // botão e recebia 403, e quem só lança conseguia marcar como pago pela API).
  if (/^\/extras\/payments\/[^/]+\/(pay|reverse)$/.test(path)) return "payables";
  if (path.startsWith("/extras")) return "extras";
  if (path.startsWith("/products")) return "products";
  if (path.startsWith("/payment-methods")) return "payment-methods";
  if (path.startsWith("/purchase-orders")) return "purchase-orders";
  if (path.startsWith("/purchases/payables")) return "payables";
  if (path.startsWith("/receivables")) return "receivables";
  if (path.startsWith("/ifood-expenses")) return "ifood-expenses";
  if (path.startsWith("/purchases")) return "purchases";
  if (path.startsWith("/installment-plans")) return "installment-plans";
  if (path.startsWith("/cards")) return "cards";
  if (path.startsWith("/imports/suppliers") || path.startsWith("/imports/products") || path.startsWith("/imports/payment-methods") || path.startsWith("/imports/small-expense-types") || path.startsWith("/imports/catalog")) return "catalog-imports";
  if (path.startsWith("/imports") || path.startsWith("/import-conflicts")) return "import";
  if (path.startsWith("/waste")) return "inventory-waste";
  if (path.startsWith("/inventory/requisitions")) return "requisitions";
  if (path.startsWith("/inventory/stocks")) return "inventory";
  if (path.startsWith("/inventory/movements")) return "inventory-movements";
  if (
    path.startsWith("/inventory/count-sessions")
    || path.startsWith("/inventory/counts")
    || path.startsWith("/inventory/stock-count-sessions")
    || path.startsWith("/inventory/agenda")
    || path.startsWith("/inventory/stock-counts")
  ) return "inventory-counting";
  // Apoio ao comprador (relatorio que alimenta a tela de Planejamento de compra).
  // Fica sob "purchase-orders" e nao sob "inventario": quem planeja a compra a partir de
  // uma contagem e o comprador/estoquista, que nao precisa ter acesso ao Inventario
  // (modulo de fechamento contabil). Precede a regra generica de /inventory/operational.
  if (path.startsWith("/inventory/operational/buyer-support")) return "purchase-orders";
  // A posicao do estoque mostra a base oficial do CMV (quantidade e custo): e
  // aba da tela de Inventario, nao do estoque generico.
  if (path.startsWith("/inventory/operational") || path.startsWith("/inventory/monthly") || path.startsWith("/inventory/posicao")) return "inventory-official";
  if (path.startsWith("/inventory/reports")) return "inventory-reports";
  if (path.startsWith("/inventory")) return "inventory";
  if (path.startsWith("/monthly/cmv-real")) return "cmv-real";
  if (path.startsWith("/monthly/revenue")) return "revenue";
  if (path.startsWith("/integrations/agile/status")) return "faturamento-salao";
  if (path.startsWith("/integrations/agile/conciliacao")) return "faturamento-salao";
  if (path.startsWith("/integrations/pdv-nativo/previa")) return "faturamento-salao";
  if (path.startsWith("/integrations/keeta-agente/status")) return "delivery-keeta";
  if (path.startsWith("/integrations/agile/analise")) return "analise-salao";
  // Cadastrar loja e gravar credencial pertencem a tela de Integracoes, cujo modulo
  // no controle de acesso e "integracao-*". Sem estas duas regras aquele interruptor
  // so escondia o item do menu: POST /credential continuava alcancavel por quem
  // tivesse escrita no modulo de VENDAS de delivery, que e outra tela e outro papel.
  // GET /stores fica de fora de proposito — as telas de venda (DeliveryIfood e
  // DeliveryNoventaNove) listam as lojas para filtrar o periodo.
  if (
    path.startsWith("/integrations/delivery/ifood/credential")
    || path.startsWith("/integrations/delivery/ifood/test-connection")
    || (path.startsWith("/integrations/delivery/ifood/stores") && method !== "GET")
  ) return "integracao-ifood";
  if (
    path.startsWith("/integrations/delivery/noventa-nove/credential")
    || path.startsWith("/integrations/delivery/noventa-nove/test-connection")
    || (path.startsWith("/integrations/delivery/noventa-nove/stores") && method !== "GET")
  ) return "integracao-noventa-nove";
  if (path.startsWith("/integrations/delivery/ifood")) return "delivery-ifood";
  if (path.startsWith("/integrations/delivery/noventa-nove")) return "delivery-noventa-nove";

  // A Keeta nao tem integracao — so a tela de faturamento, que le RevenueEntry.
  // Sem este mapeamento a rota cairia no early-return de `requireMenuAccess`
  // ("contexto nao resolvido => next()") e ficaria PUBLICA: /integrations/delivery/keeta
  // e um prefixo de topo novo, e e exatamente esse o caso que o checklist de
  // modulo novo previne.
  if (path.startsWith("/integrations/delivery/keeta")) return "delivery-keeta";
  if (path.startsWith("/monthly/daily-revenue")) return "cash";
  if (path.startsWith("/monthly")) return "monthly-closing";
  if (path.startsWith("/dre")) return "dre";
  if (path.startsWith("/dishes")) return "dishes";
  if (path.startsWith("/buffet-plates")) return "buffet-plates";
  if (path.startsWith("/events")) return "events";
  if (path.startsWith("/master-data/sectors") && method === "GET" && String(request.query?.forStockCounting ?? "").toLowerCase() === "true") {
    return "inventory-counting";
  }
  if (path.startsWith("/master-data")) return "master-data";
  if (path.startsWith("/tax-payments")) return "tax-payments";
  if (path.startsWith("/doc-intake")) return "doc-intake";
  if (path.startsWith("/notifications/whatsapp") || path.startsWith("/whatsapp")) return "notifications";
  return null;
}

function actionFromRequest(request: Request, menuId: MenuId): PermissionAction {
  const path = caminhoDaPermissao(request);
  const method = request.method.toUpperCase();

  // A lista de destinatários só serve a quem publica.
  if (menuId === "announcements" && path.startsWith("/avisos/comunicados/destinatarios")) return "create";
  if (menuId === "users" && path.includes("/menu-permissions")) return "admin";
  if (menuId === "users" && path.endsWith("/password")) return "admin";
  if (menuId === "users" && method === "POST") return "create";
  if (menuId === "users" && (method === "PUT" || method === "PATCH")) return "edit";

  // Busca e exportação de clientes são leituras, em POST para telefone e nome não ficarem no log de URL.
  if (menuId === "customers" && path === "/customers/search" && method === "POST") return "view";
  if (menuId === "customers-export") return "view";
  if (menuId === "customers" && path.endsWith("/anonymize")) return "admin";
  // Tipos, ambientes, origens e capacidades são configuração do módulo.
  if (menuId === "reservations" && /^\/reservations\/(settings|types|areas|sources)(\/|$)/.test(path) && method !== "GET" && method !== "HEAD") return "admin";
  // Desfazer um status corrige o histórico: pede aprovar.
  if (menuId === "reservations" && path.endsWith("/undo-status")) return "approve";
  // Mudar o status ou fazer o check-in altera um registro que já existe.
  if (menuId === "reservations" && method === "POST" && /^\/reservations\/[^/]+\/(status|check-in)$/.test(path)) return "edit";
  if (menuId === "reservation-events" && method === "POST" && /^\/reservation-events\/[^/]+\/status$/.test(path)) return "edit";
  // Os links de exibição da TV valem sem login: gerar, listar e revogar é administrar.
  if (menuId === "calendar-board" && /^\/calendario\/lousa\/acessos(\/|$)/.test(path)) return "admin";
  if (menuId === "calendar" && /^\/calendario\/(categorias|datas)(\/|$)/.test(path) && method !== "GET" && method !== "HEAD") return "admin";
  // Anotação "só minha" é de quem vê o Calendário. Como a permissão depende do registro, as escritas numa anotação
  // pedem só "ver" aqui e são conferidas em calendar/visibilidade.ts; criar pública ou de grupo continua pedindo "criar".
  if (menuId === "calendar" && (method === "PUT" || method === "DELETE") && /^\/calendario\/anotacoes\/[^/]+$/.test(path)) return "view";
  if (menuId === "calendar" && method === "POST" && /^\/calendario\/anotacoes\/[^/]+\/conclusao$/.test(path)) return "view";
  if (menuId === "calendar" && method === "POST" && path === "/calendario/anotacoes" && request.body?.visibility === "PRIVADA") return "view";
  // Grupos e nomes de pessoas: escolher é de quem compartilha; montar grupo é administrar.
  if (menuId === "calendar" && /^\/calendario\/(grupos|pessoas)(\/|$)/.test(path)) return method === "GET" || method === "HEAD" ? "create" : "admin";

  // PDV: cancelar e estornar são iniciados pelo operador; quem autoriza é o supervisor, pelo PIN conferido no serviço.
  if (menuId === "pdv" && method === "POST" && /\/(cancelar|estornar)$/.test(path)) return "create";
  // Cadastrar o próprio PIN é de quem pode aprovar (o serviço confere de novo). Ver se tem PIN é só "ver".
  if (menuId === "pdv-supervisao" && method === "POST") return "approve";
  // Encerrar as vendas do turno e conferir o caixa de outra pessoa: aprovar, como os demais fechamentos.
  // Abrir caixa, sangria, suprimento e entregar a própria contagem ficam em "criar" (regra geral do POST).
  if (menuId === "pdv-turno" && method === "POST" && /^\/pdv\/turno\/[^/]+\/encerrar$/.test(path)) return "approve";
  if (menuId === "pdv-turno" && method === "POST" && /^\/pdv\/turno\/caixas\/[^/]+\/conferir$/.test(path)) return "approve";
  // Reenviar o resumo do turno e mandar o do dia: de quem confere.
  if (menuId === "pdv-turno" && method === "POST" && /^\/pdv\/turno\/([^/]+\/resumo\/reenviar|dia\/[^/]+\/resumo)$/.test(path)) return "approve";
  // Taxa de serviço e desconto sem supervisor mudam o que todo pedido cobra: configuração do módulo.
  if (menuId === "pdv-cadastros" && path === "/pdv/cadastros/configuracao" && method !== "GET" && method !== "HEAD") return "admin";
  // Destinatários do resumo e limite de alerta: configuração do módulo (a leitura também é conferida no serviço).
  if (menuId === "pdv-cadastros" && /^\/pdv\/cadastros\/resumo(\/|$)/.test(path)) return "admin";
  // Fiscal: o cadastro fiscal do produto é "editar"; emitente, certificado, CSC, tributos e credenciadoras são
  // configuração da nota (administrar). Ler é "ver" e nunca devolve segredo.
  // XML da NFC-e traz o CPF/CNPJ inteiro: baixar é "aprovar" (plano da Fase 2, §8.3); quem só vê abre o DANFE.
  if (menuId === "pdv-fiscal" && /^\/pdv\/fiscal\/(notas\/[^/]+\/(xml|cancelar|cancelar-substituicao|ocorrencia)|exportacao)$/.test(path)) return "approve";
  if (menuId === "pdv-fiscal" && method !== "GET" && method !== "HEAD") {
    return /^\/pdv\/fiscal\/produtos(\/|$)/.test(path) ? "edit" : "admin";
  }

  // O limite do aviso de desperdício e configuração do módulo: administrar, não lançar.
  if (menuId === "inventory-waste" && path.startsWith("/waste/settings")) return "admin";
  // Valor da diária vale para todo lançamento novo: configuração do módulo, não registro do dia.
  if (menuId === "extras" && path.startsWith("/extras/settings") && method !== "GET" && method !== "HEAD") return "admin";
  if (menuId === "events" && path.startsWith("/events/settings") && method !== "GET" && method !== "HEAD") return "admin";
  // Juntar apaga o evento absorvido: pede a mesma permissão de apagar.
  if (menuId === "events" && /^\/events\/series\/[^/]+\/merge$/.test(path)) return "delete";

  // Gerar pagamento é aprovar as diárias: quem lança não é, necessariamente, quem aprova.
  if (menuId === "extras" && path === "/extras/payments" && method === "POST") return "approve";

  // Rascunho de requisicao e trabalho de quem lanca: salvar e descartar pedem "criar". "Editar" fica so
  // para a requisicao registrada, que mexe no estoque (antes as duas eram a mesma permissao).
  if (menuId === "requisitions" && path.startsWith("/inventory/requisitions/drafts") && method !== "GET" && method !== "HEAD") return "create";

  // Conferir comprovante e editar, nao criar. Fechar/reabrir caem na regra geral de "approve" abaixo.
  if (menuId === "reimbursements" && path.endsWith("/check-all")) return "edit";
  // Renegociar cancela as parcelas abertas: é uma exclusão, como cancelar.
  if (menuId === "installment-plans" && path.endsWith("/renegociar")) return "delete";

  // Concluir a ficha grava no cadastro de funcionários: é aprovar, não "criar um registro".
  if (menuId === "employee-forms" && path.endsWith("/concluir")) return "approve";

  if (menuId === "purchase-orders" && path.endsWith("/status")) {
    return String(request.body?.action ?? "").trim() === "APPROVE" ? "approve" : "edit";
  }

  if (menuId === "revenue" && path.includes("/import/confirm") && Boolean(request.body?.allowOverwrite)) {
    return "admin";
  }

  // Pareamento e controle do servico de WhatsApp nao sao CRUD: o QR vincula a conta do
  // restaurante a quem escanear, e logout/restart derrubam o canal de mensagens.
  if (path.endsWith("/qr") || path.endsWith("/logout") || path.endsWith("/restart")) return "admin";

  // Regras da agenda de contagem mudam o que todos contam em cada dia: e
  // configuracao do modulo, nao registro do dia a dia. Ler segue pedindo "view".
  if (menuId === "inventory-counting" && path.startsWith("/inventory/agenda/rules") && method !== "GET" && method !== "HEAD") return "admin";

  // Semear estrutura (categorias do DRE) ou injetar dados de teste/mock em producao
  // reescreve base de configuracao — administrativo, nao "criar um registro".
  if (path.endsWith("/seed") || path.endsWith("/seed-test-menu") || path.endsWith("/sync-mock-only")) return "admin";

  // Ponto: fechar o mes, reabrir e lancar faltas na escala mexem no que vira pagamento: pedem "aprovar",
  // mesmo que a rota nova nao use os verbos "close" e "reopen".
  if (path.startsWith("/payroll/ponto/") && /\/(fechar|reabrir|faltas-para-escala)$/.test(path)) return "approve";

  // Tipos de ocorrência definem quanto cada ocorrência desconta da gorjeta: configuração do módulo.
  if (menuId === "employee-occurrences" && path.startsWith("/payroll/ocorrencias/tipos") && method !== "GET" && method !== "HEAD") return "admin";

  // Travar/fechar um periodo e aprova-lo. "/lock" acompanha "/close" porque o
  // fechamento mensal usa esse verbo para a mesma operacao.
  if (path.endsWith("/close") || path.endsWith("/approve") || path.endsWith("/confirm") || path.endsWith("/lock")) return "approve";

  // Reabrir/destravar um documento fechado e o inverso de fecha-lo: pede a mesma acao,
  // senao desfazer o fechamento sai mais barato que faze-lo. Contagem de estoque fica de
  // fora — e trabalho colaborativo de turno, nao documento contabil.
  if ((path.endsWith("/reopen") || path.endsWith("/unlock")) && menuId !== "inventory-counting") return "approve";

  // Organizar produtos em lote (e desfazer o lote) altera cadastros existentes: pede editar, nao criar.
  // Sem isto o POST caia em "criar" e quem so podia cadastrar produto novo mexia no catalogo inteiro.
  if (menuId === "products" && path.startsWith("/products/bulk-update") && method === "POST") return "edit";

  // Importar a ficha de registro: a prévia só lê (POST por causa do PDF); aplicar altera cadastros existentes.
  if (menuId === "employees" && path === "/employees/ficha-registro/previa") return "view";
  if (menuId === "employees" && path === "/employees/ficha-registro/aplicar") return "edit";

  // Planejamento: a prévia da projeção só calcula (POST por causa das premissas); não grava nada.
  if (menuId === "planning" && path === "/planning/projecao") return "view";
  // O realizado só serve a quem edita o cenário (a rota ainda exige acesso ao DRE).
  if (menuId === "planning" && (path === "/planning/realizado" || path === "/planning/realizado-caixa")) return "edit";

  // Comentários do Comparativo: quem edita o Planejamento comenta, edita e apaga o PRÓPRIO comentário (a rota confere o autor).
  // Por isso DELETE (que só manda para a lixeira) e POST .../restaurar pedem "edit"; apagar o alheio, apagar o próprio depois
  // de 24 horas, restaurar depois de 10 minutos e ver a lixeira exigem "admin" do módulo, conferido na rota.
  if (menuId === "planning" && path.startsWith("/planning/comentarios") && method !== "GET" && method !== "HEAD") return "edit";

  // Restaurar um registro cancelado desfaz uma exclusao: pede a acao de excluir.
  if (path.endsWith("/restore")) return "delete";

  // Estornar um pagamento desfaz a baixa: tira o desembolso do mes, devolve o titulo
  // para aberto e mexe num DRE que ja pode ter sido apurado. Mesmo criterio do
  // "/restore" acima — desfazer pede a mesma forca de quem fez. Sem isto, quem tem
  // apenas "editar" no modulo conseguia despagar conta a pagar, imposto e folha.
  if (path.endsWith("/reverse")) return "delete";

  // "/cancelar" (vales da gorjeta) é o mesmo que "/cancel": desfaz um lançamento.
  if (path.endsWith("/cancel") || path.endsWith("/cancelar") || method === "DELETE") return "delete";
  if (method === "GET" || method === "HEAD") return "view";
  if (method === "POST") return "create";
  if (method === "PUT" || method === "PATCH") return "edit";
  return "view";
}

export async function resolvePermissionContext(request: Request): Promise<PermissionRequestContext | null> {
  const menuId = menuFromRequest(request);
  if (!menuId) return null;
  const action = actionFromRequest(request, menuId);
  const alternativos = action === "view" ? leituraTambemPor(request) : undefined;
  return alternativos ? { menuId, action, leituraTambemPor: alternativos } : { menuId, action };
}

export async function requireMenuAccess(request: Request, response: Response, next: NextFunction) {
  const context = await resolvePermissionContext(request);
  if (!context) {
    next();
    return;
  }

  const user = await getSessionUser(request);
  if (!user) {
    response.status(401).json({ message: "Sessao obrigatoria." });
    return;
  }

  if (user.mustChangePassword) {
    response.status(403).json({
      code: "MUST_CHANGE_PASSWORD",
      message: "Voce deve alterar sua senha antes de continuar. Use POST /auth/change-password.",
    });
    return;
  }

  const sessionUser = user as SessionUser;
  const permissions = await getEffectiveModulePermissions(sessionUser);
  const liberou = permissaoQueLibera(permissions, context);
  if (!liberou) {
    response.status(403).json({
      message: context.action === "view"
        ? "Usuario sem permissao para acessar este modulo."
        : "Usuario sem permissao para executar esta acao."
    });
    return;
  }

  (request as Request & {
    menuAccess?: {
      menuId: MenuId;
      accessLevel: MenuAccessLevel;
      permission: ModulePermission;
      action: PermissionAction;
    };
  }).menuAccess = {
    menuId: liberou.menuId,
    accessLevel: permissionToAccessLevel(liberou.permission),
    permission: liberou.permission,
    action: context.action
  };
  next();
}
