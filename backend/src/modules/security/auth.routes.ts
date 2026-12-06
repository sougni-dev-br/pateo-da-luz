import crypto from "node:crypto";
import { Router } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../../config/database.js";
import { getAccessProblemsByUser, getActiveSessionsByUser, inactivityCutoff, type AccessProblem, type ActiveSession } from "./access-status.js";
import { INACTIVITY_TIMEOUT_MINUTES, INACTIVITY_TIMEOUT_MS, auditLog, createToken, getSessionUser, hashPassword, hashToken, requestIp, requireAdmin, sessionExpiresAt, verifyPassword, type SessionUser } from "./security-utils.js";
import {
  accessLevels,
  attachMenuPermissions,
  getEffectiveMenuPermissions,
  getEffectiveModulePermissions,
  getRoleModulePermissions,
  getRoleMenuPermissions,
  getUserMenuOverrides,
  getUserModuleOverrides,
  hasModulePermission,
  menuDoFavorito,
  menuCatalog,
  normalizePermission,
  permissionActions,
  permissionToAccessLevel,
  replaceRoleModulePermissions,
  replaceRoleMenuPermissions,
  replaceUserModulePermissions,
  replaceUserMenuPermissions,
  userHasPermission,
  type MenuAccessLevel,
  type MenuId,
  type ModulePermission,
  type ModulePermissionMap
} from "./menu-permissions.js";
import { safeErrorMessage } from "../../shared/http-error.js";
import { OPCOES_DA_TRANSACAO, idsAtivosDoPerfil, observarAcesso } from "../avisos/gatilhos.service.js";

export const authRouter = Router();
export const userRouter = Router();

type UserRow = SessionUser & {
  passwordHash: string;
  isActive: boolean;
  mustChangePassword: boolean;
  failedLoginAttempts: number;
  lockedUntil: Date | null;
  temporaryPasswordExpiresAt: Date | null;
};

// Senha definida por outra pessoa, com troca obrigatoria, deixa de entrar depois deste prazo.
const TEMPORARY_PASSWORD_MS = 1000 * 60 * 60 * 72;

function temporaryPasswordDeadline(mustChangePassword: boolean) {
  return mustChangePassword ? new Date(Date.now() + TEMPORARY_PASSWORD_MS) : null;
}

const allowedRoles = ["ADMIN", "GESTAO_COMPLETA", "ESTOQUISTA", "VISUALIZACAO"] as const;

function asText(value: unknown) {
  const text = String(value ?? "").trim();
  return text || null;
}

function validatePasswordPolicy(password: string) {
  if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    throw new Error("A senha deve ter no minimo 8 caracteres, uma letra e um numero.");
  }
}

const MAX_LOGIN_ATTEMPTS = 5;
const LOCK_DURATION_MS = 1000 * 60 * 15;

function lockedMessage(lockedUntil: Date) {
  const horario = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }).format(lockedUntil);
  return `Usuário bloqueado até ${horario} por excesso de senhas erradas. Aguarde ou peça ao administrador para desbloquear.`;
}

// Quem ainda está com senha temporária não conta: ela pode vencer antes de a pessoa entrar.
// So vale dentro da transacao que grava, depois da trava: fora dela, duas saidas simultaneas passam juntas.
async function hasOtherActiveAdmin(userId: string, db: Prisma.TransactionClient) {
  const [others] = await db.$queryRaw<Array<{ count: bigint }>>`
    SELECT COUNT(*)::bigint AS count
    FROM "User"
    WHERE "role" = 'ADMIN'
      AND "isActive" = true
      AND "temporaryPasswordExpiresAt" IS NULL
      AND "id" <> ${userId}
  `;
  return Number(others?.count ?? 0) > 0;
}

function parsePermissions(value: unknown) {
  const input = (value ?? {}) as Record<string, unknown>;
  const permissions: Partial<Record<MenuId, ModulePermission>> = {};
  for (const menu of menuCatalog) {
    const current = input[menu.id];
    if (typeof current === "string") {
      const level = accessLevels.includes(current as MenuAccessLevel) ? current as MenuAccessLevel : "NONE";
      permissions[menu.id] = normalizePermission({
        view: level === "VIEW" || level === "FULL",
        create: level === "FULL",
        edit: level === "FULL",
        delete: level === "FULL",
        approve: level === "FULL",
        admin: level === "FULL"
      });
      continue;
    }

    permissions[menu.id] = normalizePermission(current as Partial<ModulePermission>);
  }
  return permissions;
}

function isObjeto(value: unknown) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function todasAsPermissoes() {
  return Object.fromEntries(menuCatalog.map((menu) => [menu.id, normalizePermission({ admin: true })])) as Partial<Record<MenuId, ModulePermission>>;
}

function diffPermissions(previous: Partial<Record<MenuId, ModulePermission>>, next: Partial<Record<MenuId, ModulePermission>>) {
  const added: string[] = [];
  const removed: string[] = [];

  for (const menu of menuCatalog) {
    const before = normalizePermission(previous[menu.id]);
    const after = normalizePermission(next[menu.id]);
    for (const action of permissionActions) {
      if (!before[action] && after[action]) added.push(`${menu.id}:${action}`);
      if (before[action] && !after[action]) removed.push(`${menu.id}:${action}`);
    }
  }

  return { added, removed };
}

async function requireUsersAdmin(request: Parameters<typeof getSessionUser>[0], response: { status: (code: number) => { json: (body: unknown) => void } }) {
  const user = await getSessionUser(request);
  if (!user) {
    response.status(401).json({ message: "Sessao obrigatoria." });
    return null;
  }

  if (user.role === "ADMIN" || await userHasPermission(user as SessionUser, "users", "admin")) {
    return user as SessionUser;
  }

  response.status(403).json({ message: "Usuario sem permissao para administrar usuarios." });
  return null;
}

async function requireUsersView(request: Parameters<typeof getSessionUser>[0], response: { status: (code: number) => { json: (body: unknown) => void } }) {
  const user = await getSessionUser(request);
  if (!user) {
    response.status(401).json({ message: "Sessao obrigatoria." });
    return null;
  }

  if (user.role === "ADMIN" || await userHasPermission(user as SessionUser, "users", "view")) {
    return user as SessionUser;
  }

  response.status(403).json({ message: "Usuario sem permissao para visualizar usuarios." });
  return null;
}

async function assertUserAdministrationTarget(actor: SessionUser, targetUserId: string, response: { status: (code: number) => { json: (body: unknown) => void } }) {
  const [target] = await prisma.$queryRaw<Array<{ id: string; role: SessionUser["role"] }>>`
    SELECT "id", "role"::text AS "role"
    FROM "User"
    WHERE "id" = ${targetUserId}
  `;

  if (!target) {
    response.status(404).json({ message: "Usuario nao encontrado." });
    return null;
  }

  if (actor.role !== "ADMIN" && target.role === "ADMIN") {
    response.status(403).json({ message: "Somente o Admin Geral pode alterar outro usuario ADMIN." });
    return null;
  }

  return target;
}

async function assertDelegablePermissions(actor: SessionUser, permissions: Partial<Record<MenuId, ModulePermission>>, response: { status: (code: number) => { json: (body: unknown) => void } }, recusa = "Voce nao pode delegar", db?: Prisma.TransactionClient) {
  if (actor.role === "ADMIN") return true;

  const actorPermissions = await getEffectiveModulePermissions(actor, db);
  for (const menu of menuCatalog) {
    const requested = normalizePermission(permissions[menu.id]);
    for (const action of permissionActions) {
      if (requested[action] && !hasModulePermission(actorPermissions[menu.id], action)) {
        response.status(403).json({
          message: `${recusa} ${menu.label} / ${action} porque nao possui essa permissao.`
        });
        return false;
      }
    }
  }

  return true;
}

// So o que passa a valer e nao valia antes.
function permissoesGanhas(antes: Partial<Record<MenuId, ModulePermission>>, depois: Partial<Record<MenuId, ModulePermission>>) {
  return Object.fromEntries(menuCatalog.map((menu) => {
    const passaATer = normalizePermission(depois[menu.id]);
    const tinha = normalizePermission(antes[menu.id]);
    return [menu.id, Object.fromEntries(permissionActions.map((action) => [action, passaATer[action] && !tinha[action]]))];
  })) as Partial<Record<MenuId, ModulePermission>>;
}

// Modelo de acesso novo ou trocado: quem nao e Admin Geral so acrescenta o que tem. Retirar pode.
async function assertDelegableRole(actor: SessionUser, userId: string | null, antes: Partial<Record<MenuId, ModulePermission>>, role: SessionUser["role"], response: Parameters<typeof assertDelegablePermissions>[2], db?: Prisma.TransactionClient) {
  if (actor.role === "ADMIN") return true;

  const modelo = await getRoleModulePermissions(role, db);
  const individuais: Partial<Record<MenuId, ModulePermission>> = userId ? await getUserModuleOverrides(userId, db) : {};
  return assertDelegablePermissions(actor, permissoesGanhas(antes, { ...modelo, ...individuais }), response, undefined, db);
}

// Mudanca no padrao de um perfil: alcanca todos que o usam, inclusive quem esta mudando.
async function assertDelegableRoleDefault(actor: SessionUser, role: SessionUser["role"], antes: Partial<Record<MenuId, ModulePermission>>, depois: Partial<Record<MenuId, ModulePermission>>, response: Parameters<typeof assertDelegablePermissions>[2], db?: Prisma.TransactionClient) {
  if (actor.role === "ADMIN") return true;

  if (role === "ADMIN") {
    response.status(403).json({ message: "Somente o Admin Geral pode alterar o perfil ADMIN." });
    return false;
  }

  const ganhos = permissoesGanhas(antes, depois);
  if (role === actor.role && Object.values(ganhos).some((permission) => permissionActions.some((action) => permission?.[action]))) {
    response.status(403).json({ message: "Voce nao pode ampliar o proprio perfil." });
    return false;
  }

  return assertDelegablePermissions(actor, ganhos, response, undefined, db);
}

// Reativar devolve o acesso inteiro do alvo: vale a mesma regra de conceder esse acesso.
async function assertDelegableReactivation(actor: SessionUser, target: Pick<SessionUser, "id" | "role">, response: Parameters<typeof assertDelegablePermissions>[2], db?: Prisma.TransactionClient) {
  if (actor.role === "ADMIN") return true;

  return assertDelegablePermissions(actor, await getEffectiveModulePermissions(target, db), response, "Voce nao pode reativar quem acessa", db);
}

// Dentro de uma transacao a recusa precisa desfaze-la: vira excecao, e a resposta sai depois.
class Recusa extends Error {
  constructor(readonly status: number, readonly corpo: unknown) {
    super("Alteracao recusada.");
  }
}

const EMAIL_EM_USO = "Ja existe usuario cadastrado com este email.";

// Indice unico do e-mail estourou: gravacao concorrente que nao passou pela conferencia.
function emailRepetido(error: unknown): Recusa | null {
  const codigo = (error as { code?: unknown; meta?: { code?: unknown } } | null)?.code;
  const doBanco = (error as { meta?: { code?: unknown } } | null)?.meta?.code;
  if (codigo !== "P2002" && !(codigo === "P2010" && doBanco === "23505")) return null;
  return new Recusa(400, { message: EMAIL_EM_USO });
}

const recusaNaTransacao: Parameters<typeof assertDelegablePermissions>[2] = {
  status: (status) => ({ json: (corpo) => { throw new Recusa(status, corpo); } })
};

async function gravarSeAutorizado(response: Parameters<typeof assertDelegablePermissions>[2], gravar: () => Promise<unknown>) {
  try {
    await gravar();
    return true;
  } catch (error) {
    const recusa = error instanceof Recusa ? error : emailRepetido(error);
    if (!recusa) throw error;
    response.status(recusa.status).json(recusa.corpo);
    return false;
  }
}

// Quem envia pode ter perdido o direito de administrar usuarios enquanto o pedido esperava a trava.
async function reconferirQuemEnvia(actor: SessionUser, db: Prisma.TransactionClient): Promise<SessionUser> {
  const [linha] = await db.$queryRaw<Array<{ role: SessionUser["role"] }>>`
    SELECT "role"::text AS "role" FROM "User" WHERE "id" = ${actor.id} AND "isActive" = true
  `;
  const atual = linha ? { ...actor, role: linha.role } : null;
  if (!atual || (atual.role !== "ADMIN" && !hasModulePermission((await getEffectiveModulePermissions(atual, db)).users, "admin"))) {
    throw new Recusa(403, { message: "Usuario sem permissao para administrar usuarios." });
  }
  return atual;
}

authRouter.post("/login", async (request, response) => {
  const email = asText(request.body.email)?.toLowerCase();
  const password = String(request.body.password ?? "");

  if (!email || !password) {
    response.status(400).json({ message: "Email e senha sao obrigatorios." });
    return;
  }

  const [user] = await prisma.$queryRaw<UserRow[]>`
    SELECT
      "id",
      "name",
      "email",
      "passwordHash",
      "role"::text AS "role",
      "isActive",
      "mustChangePassword",
      "failedLoginAttempts",
      "lockedUntil",
      "temporaryPasswordExpiresAt"
    FROM "User"
    WHERE lower("email") = ${email}
    LIMIT 1
  `;

  if (user?.lockedUntil && user.lockedUntil > new Date()) {
    await auditLog({
      userId: user.id,
      action: "LOGIN_BLOCKED",
      entity: "User",
      entityId: user.id,
      newValue: { email, lockedUntil: user.lockedUntil },
      ipAddress: requestIp(request),
      userAgent: String(request.headers["user-agent"] ?? "")
    });
    response.status(423).json({ message: lockedMessage(user.lockedUntil) });
    return;
  }

  if (!user) {
    await auditLog({
      userId: null,
      action: "LOGIN_INVALID",
      entity: "Auth",
      entityId: null,
      newValue: { email, reason: "user_not_found" },
      ipAddress: requestIp(request),
      userAgent: String(request.headers["user-agent"] ?? "")
    });
    response.status(401).json({ message: "Credenciais invalidas." });
    return;
  }

  if (!user.isActive) {
    await auditLog({
      userId: user.id,
      action: "LOGIN_INVALID",
      entity: "Auth",
      entityId: user.id,
      newValue: { email, reason: "user_inactive" },
      ipAddress: requestIp(request),
      userAgent: String(request.headers["user-agent"] ?? "")
    });
    response.status(401).json({ message: "Credenciais invalidas." });
    return;
  }

  if (!verifyPassword(password, user.passwordHash)) {
    // Chegar aqui com lockedUntil preenchido significa bloqueio vencido: a contagem recomeça.
    // A conta é feita no próprio UPDATE para que tentativas simultâneas não se sobrescrevam.
    const now = new Date();
    const lockEnd = new Date(now.getTime() + LOCK_DURATION_MS);
    await prisma.$executeRaw`
      UPDATE "User"
      SET "failedLoginAttempts" = CASE WHEN "lockedUntil" <= ${now} THEN 1 ELSE "failedLoginAttempts" + 1 END,
          "lockedUntil" = CASE
            WHEN (CASE WHEN "lockedUntil" <= ${now} THEN 1 ELSE "failedLoginAttempts" + 1 END) >= ${MAX_LOGIN_ATTEMPTS}
            THEN ${lockEnd}
            ELSE NULL
          END
      WHERE "id" = ${user.id}
    `;
    await auditLog({
      userId: user.id,
      action: "LOGIN_INVALID",
      entity: "Auth",
      entityId: user.id,
      newValue: { email, reason: "invalid_password" },
      ipAddress: requestIp(request),
      userAgent: String(request.headers["user-agent"] ?? "")
    });
    response.status(401).json({ message: "Credenciais invalidas." });
    return;
  }

  if (user.mustChangePassword && user.temporaryPasswordExpiresAt && user.temporaryPasswordExpiresAt <= new Date()) {
    await auditLog({
      userId: user.id,
      action: "LOGIN_TEMP_PASSWORD_EXPIRED",
      entity: "Auth",
      entityId: user.id,
      newValue: { email, expiredAt: user.temporaryPasswordExpiresAt },
      ipAddress: requestIp(request),
      userAgent: String(request.headers["user-agent"] ?? "")
    });
    response.status(401).json({ message: "A senha temporaria venceu. Peca uma nova ao administrador." });
    return;
  }

  // Verificar se já existe sessão ativa para este usuário
  const [existingSession] = await prisma.$queryRaw<Array<{
    id: string;
    ipAddress: string | null;
    userAgent: string | null;
    createdAt: Date;
    lastActivityAt: Date | null;
  }>>`
    SELECT "id", "ipAddress", "userAgent", "createdAt", "lastActivityAt"
    FROM "UserSession"
    WHERE "userId" = ${user.id}
      AND "expiresAt" > CURRENT_TIMESTAMP
    ORDER BY "createdAt" DESC
    LIMIT 1
  `;

  const force = Boolean(request.body.force);

  if (existingSession) {
    // Checar se a sessão existente está expirada por inatividade
    const lastActivity = existingSession.lastActivityAt
      ? new Date(existingSession.lastActivityAt).getTime()
      : new Date(existingSession.createdAt).getTime();
    const isStale = Date.now() - lastActivity > INACTIVITY_TIMEOUT_MS;

    if (isStale) {
      // Sessão expirada por inatividade: encerrar e liberar novo login automaticamente
      await prisma.$executeRaw`DELETE FROM "UserSession" WHERE "id" = ${existingSession.id}`;
      await auditLog({
        userId: user.id,
        action: "LOGIN_AFTER_INACTIVITY_EXPIRY",
        entity: "UserSession",
        entityId: user.id,
        newValue: {
          staleSessionIp: existingSession.ipAddress,
          lastActivityAt: existingSession.lastActivityAt,
          newLoginIp: requestIp(request)
        },
        ipAddress: requestIp(request),
        userAgent: String(request.headers["user-agent"] ?? "")
      });
    } else if (user.role !== "ADMIN" || !force) {
      // Sessão ativa e válida: bloquear novo login
      await auditLog({
        userId: user.id,
        action: "LOGIN_BLOCKED_SESSION_CONFLICT",
        entity: "Auth",
        entityId: user.id,
        newValue: {
          existingSessionIp: existingSession.ipAddress,
          existingSessionUserAgent: existingSession.userAgent,
          blockedIp: requestIp(request),
          blockedUserAgent: String(request.headers["user-agent"] ?? "")
        },
        ipAddress: requestIp(request),
        userAgent: String(request.headers["user-agent"] ?? "")
      });
      response.status(409).json({
        message: "Este usuario ja esta conectado em outro dispositivo. Peca para sair no outro aparelho ou solicite ao administrador para encerrar a sessao.",
        code: "SESSION_CONFLICT",
        canForce: user.role === "ADMIN"
      });
      return;
    } else {
      // ADMIN com force=true: encerrar sessão anterior deliberadamente
      await prisma.$executeRaw`DELETE FROM "UserSession" WHERE "userId" = ${user.id}`;
      await auditLog({
        userId: user.id,
        action: "SESSION_FORCE_REPLACED",
        entity: "UserSession",
        entityId: user.id,
        newValue: {
          replacedSessionIp: existingSession.ipAddress,
          newIp: requestIp(request),
          newUserAgent: String(request.headers["user-agent"] ?? "")
        },
        ipAddress: requestIp(request),
        userAgent: String(request.headers["user-agent"] ?? "")
      });
    }
  }

  let token: string;
  try {
    token = createToken(user);
  } catch (error) {
    await auditLog({
      userId: user.id,
      action: "LOGIN_SESSION_CONFIGURATION_ERROR",
      entity: "Auth",
      entityId: user.id,
      newValue: { message: error instanceof Error ? error.message : "jwt_config_error" },
      ipAddress: requestIp(request),
      userAgent: String(request.headers["user-agent"] ?? "")
    }).catch(() => undefined);
    response.status(500).json({ message: "Configuracao de sessao invalida. Informe o administrador do sistema." });
    return;
  }
  const expiresAt = sessionExpiresAt();
  // A sessao nasce atras da trava do usuario: uma inativacao que termine entre a conferencia da senha e este ponto
  // encerraria as sessoes sem ver esta, que voltaria a valer numa reativacao dentro do prazo.
  const sessaoCriada = await prisma.$transaction(async (tx) => {
    const [atual] = await tx.$queryRaw<Array<{ isActive: boolean }>>`
      SELECT "isActive" FROM "User" WHERE "id" = ${user.id} FOR NO KEY UPDATE
    `;
    if (!atual?.isActive) return false;
    await tx.$executeRaw`
      INSERT INTO "UserSession" ("id", "userId", "tokenHash", "ipAddress", "userAgent", "expiresAt")
      VALUES (
        ${crypto.randomUUID()},
        ${user.id},
        ${hashToken(token)},
        ${requestIp(request)},
        ${String(request.headers["user-agent"] ?? "")},
        ${expiresAt}
      )
    `;
    await tx.$executeRaw`
      UPDATE "User"
      SET "lastLoginAt" = CURRENT_TIMESTAMP,
          "failedLoginAttempts" = 0,
          "lockedUntil" = NULL
      WHERE "id" = ${user.id}
    `;
    return true;
  });
  if (!sessaoCriada) {
    await auditLog({
      userId: user.id,
      action: "LOGIN_INVALID",
      entity: "Auth",
      entityId: user.id,
      newValue: { email, reason: "user_inactive" },
      ipAddress: requestIp(request),
      userAgent: String(request.headers["user-agent"] ?? "")
    });
    response.status(401).json({ message: "Credenciais invalidas." });
    return;
  }
  await auditLog({
    userId: user.id,
    action: "LOGIN",
    entity: "User",
    entityId: user.id,
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });

  response.json({
    token,
    user: await attachMenuPermissions({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      mustChangePassword: user.mustChangePassword
    }),
    inactivityTimeoutMinutes: INACTIVITY_TIMEOUT_MINUTES
  });
});

// ADMIN: listar todas as sessões ativas
authRouter.get("/sessions", async (request, response) => {
  const admin = await requireAdmin(request, response);
  if (!admin) return;

  const sessions = await prisma.$queryRaw<Array<{
    sessionId: string;
    userId: string;
    userName: string;
    userEmail: string;
    userRole: string;
    ipAddress: string | null;
    userAgent: string | null;
    createdAt: Date;
    expiresAt: Date;
    lastActivityAt: Date | null;
  }>>`
    SELECT
      s."id"             AS "sessionId",
      s."userId",
      u."name"           AS "userName",
      u."email"          AS "userEmail",
      u."role"::text     AS "userRole",
      s."ipAddress",
      s."userAgent",
      s."createdAt",
      s."expiresAt",
      s."lastActivityAt"
    FROM "UserSession" s
    JOIN "User" u ON u."id" = s."userId"
    WHERE COALESCE(s."lastActivityAt", s."createdAt") > ${inactivityCutoff()}
      AND s."expiresAt" > CURRENT_TIMESTAMP
    ORDER BY s."createdAt" DESC
  `;

  response.json(sessions);
});

authRouter.post("/logout", async (request, response) => {
  const authorization = String(request.headers.authorization ?? "");
  const token = authorization.startsWith("Bearer ") ? authorization.slice("Bearer ".length).trim() : "";

  if (token) {
    const tokenHash = hashToken(token);
    const [session] = await prisma.$queryRaw<Array<{ userId: string; lastActivityAt: Date | null }>>`
      SELECT "userId", "lastActivityAt" FROM "UserSession" WHERE "tokenHash" = ${tokenHash} LIMIT 1
    `;
    if (session) {
      await prisma.$executeRaw`DELETE FROM "UserSession" WHERE "tokenHash" = ${tokenHash}`;
      const porInatividade = request.body?.reason === "inactivity";
      await auditLog({
        userId: session.userId,
        action: porInatividade ? "LOGOUT_INACTIVITY" : "LOGOUT",
        entity: "Auth",
        entityId: session.userId,
        // Saida automatica acontece bem depois do ultimo uso: e o ultimo uso que vale.
        newValue: porInatividade ? { lastActivityAt: session.lastActivityAt } : undefined,
        ipAddress: requestIp(request),
        userAgent: String(request.headers["user-agent"] ?? "")
      });
    }
  }

  response.json({ ok: true });
});

const LOGIN_HISTORY_ACTIONS = [
  "LOGIN",
  "LOGIN_TEMP_PASSWORD_EXPIRED",
  "LOGIN_INVALID",
  "LOGIN_BLOCKED",
  "LOGIN_BLOCKED_SESSION_CONFLICT",
  "LOGIN_AFTER_INACTIVITY_EXPIRY",
  "SESSION_FORCE_REPLACED",
  "LOGOUT",
  "LOGOUT_INACTIVITY",
  "SESSION_EXPIRED_BY_INACTIVITY"
];

// ADMIN: histórico de acessos de um usuário (logins, falhas, saídas e quedas por inatividade)
authRouter.get("/login-history/:userId", async (request, response) => {
  const admin = await requireAdmin(request, response);
  if (!admin) return;

  const events = await prisma.$queryRaw<Array<{
    id: string;
    action: string;
    ipAddress: string | null;
    userAgent: string | null;
    createdAt: Date;
  }>>`
    SELECT "id", "action", "ipAddress", "userAgent", "createdAt"
    FROM "AuditLog"
    WHERE "userId" = ${request.params.userId}
      AND "action" IN (${Prisma.join(LOGIN_HISTORY_ACTIONS)})
    ORDER BY "createdAt" DESC
    LIMIT 50
  `;
  response.json(events);
});

// ADMIN: encerrar sessão ativa de outro usuário
authRouter.delete("/sessions/:userId", async (request, response) => {
  const admin = await requireAdmin(request, response);
  if (!admin) return;

  const targetUserId = request.params.userId;
  const [target] = await prisma.$queryRaw<Array<{ id: string; name: string }>>`
    SELECT "id", "name" FROM "User" WHERE "id" = ${targetUserId} LIMIT 1
  `;
  if (!target) {
    response.status(404).json({ message: "Usuario nao encontrado." });
    return;
  }

  await prisma.$executeRaw`DELETE FROM "UserSession" WHERE "userId" = ${targetUserId}`;
  await auditLog({
    userId: admin.id,
    action: "KILL_USER_SESSIONS",
    entity: "UserSession",
    entityId: targetUserId,
    newValue: { targetUserId, targetName: target.name },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });

  response.json({ ok: true });
});

// GET /auth/menu-favorites — favoritos do usuário autenticado
authRouter.get("/menu-favorites", async (request, response) => {
  const user = await getSessionUser(request);
  if (!user) {
    response.status(401).json({ message: "Sessao obrigatoria." });
    return;
  }

  const favorites = await prisma.$queryRaw<Array<{ menuKey: string; sortOrder: number }>>`
    SELECT "menuKey", "sortOrder"
    FROM "UserMenuFavorite"
    WHERE "userId" = ${user.id}
    ORDER BY "sortOrder" ASC, "createdAt" ASC
  `;

  response.json(favorites.map((f) => f.menuKey));
});

// POST /auth/menu-favorites/:menuKey — adicionar favorito
authRouter.post("/menu-favorites/:menuKey", async (request, response) => {
  const user = await getSessionUser(request);
  if (!user) {
    response.status(401).json({ message: "Sessao obrigatoria." });
    return;
  }

  const menuKey = request.params.menuKey;
  const menuId = menuDoFavorito(menuKey);
  if (!menuId) {
    response.status(400).json({ message: "Menu invalido." });
    return;
  }

  const permissions = await getEffectiveModulePermissions(user as SessionUser);
  if (!hasModulePermission(permissions[menuId], "view")) {
    response.status(403).json({ message: "Sem acesso a este menu." });
    return;
  }

  const [maxRow] = await prisma.$queryRaw<Array<{ maxOrder: number | null }>>`
    SELECT MAX("sortOrder") AS "maxOrder" FROM "UserMenuFavorite" WHERE "userId" = ${user.id}
  `;
  const nextOrder = (Number(maxRow?.maxOrder ?? -1)) + 1;

  await prisma.$executeRaw`
    INSERT INTO "UserMenuFavorite" ("id", "userId", "menuKey", "sortOrder", "updatedAt")
    VALUES (${crypto.randomUUID()}, ${user.id}, ${menuKey}, ${nextOrder}, CURRENT_TIMESTAMP)
    ON CONFLICT ("userId", "menuKey") DO NOTHING
  `;

  response.json({ ok: true });
});

// DELETE /auth/menu-favorites/:menuKey — remover favorito
authRouter.delete("/menu-favorites/:menuKey", async (request, response) => {
  const user = await getSessionUser(request);
  if (!user) {
    response.status(401).json({ message: "Sessao obrigatoria." });
    return;
  }

  await prisma.$executeRaw`
    DELETE FROM "UserMenuFavorite"
    WHERE "userId" = ${user.id} AND "menuKey" = ${request.params.menuKey}
  `;

  response.json({ ok: true });
});

// PATCH /auth/menu-favorites/order — reordenar favoritos
authRouter.patch("/menu-favorites/order", async (request, response) => {
  const user = await getSessionUser(request);
  if (!user) {
    response.status(401).json({ message: "Sessao obrigatoria." });
    return;
  }

  const menuKeys = request.body.menuKeys;
  if (!Array.isArray(menuKeys)) {
    response.status(400).json({ message: "menuKeys deve ser um array." });
    return;
  }

  for (let i = 0; i < menuKeys.length; i++) {
    const key = String(menuKeys[i] ?? "");
    if (key) {
      await prisma.$executeRaw`
        UPDATE "UserMenuFavorite"
        SET "sortOrder" = ${i}, "updatedAt" = CURRENT_TIMESTAMP
        WHERE "userId" = ${user.id} AND "menuKey" = ${key}
      `;
    }
  }

  response.json({ ok: true });
});

authRouter.get("/me", async (request, response) => {
  // `?automatica=1`: a tela relendo o acesso sozinha (chegou um aviso) não mantém viva uma sessão parada.
  const user = await getSessionUser(request, { renovarAtividade: request.query.automatica !== "1" });
  if (!user) {
    response.status(401).json({ message: "Sessao invalida." });
    return;
  }
  response.json({
    ...(await attachMenuPermissions(user as SessionUser)),
    inactivityTimeoutMinutes: INACTIVITY_TIMEOUT_MINUTES
  });
});

const USERS_PER_BATCH = 4;

userRouter.get("/", async (request, response) => {
  const viewer = await requireUsersView(request, response);
  if (!viewer) return;

  const users = await prisma.$queryRaw<Array<Record<string, unknown>>>`
    SELECT
      "id",
      "name",
      "email",
      "role"::text AS "role",
      "isActive",
      "mustChangePassword",
      "passwordChangedAt",
      "failedLoginAttempts",
      "lockedUntil",
      "temporaryPasswordExpiresAt",
      "lastLoginAt",
      "createdAt",
      "updatedAt"
    FROM "User"
    ORDER BY "name"
  `;
  // Quem esta conectado e quem errou a senha so interessa a quem pode agir sobre isso.
  const administra = viewer.role === "ADMIN" || await userHasPermission(viewer, "users", "admin");
  const activeSessions = administra ? await getActiveSessionsByUser() : new Map<string, ActiveSession>();
  const accessProblems = administra ? await getAccessProblemsByUser() : new Map<string, AccessProblem>();
  // Em lotes: cada pessoa custa varias consultas, e a tela pede esta lista a cada 30 segundos.
  const comPermissoes = async (user: Record<string, unknown>) => ({
    ...user,
    ...(administra ? {} : { failedLoginAttempts: 0, temporaryPasswordExpiresAt: null }),
    activeSession: activeSessions.get(String(user.id)) ?? null,
    accessProblem: accessProblems.get(String(user.id)) ?? null,
    menuPermissions: await getEffectiveMenuPermissions({
      id: String(user.id),
      role: user.role as SessionUser["role"]
    }),
    modulePermissions: await getEffectiveModulePermissions({
      id: String(user.id),
      role: user.role as SessionUser["role"]
    }),
    menuPermissionOverrides: await getUserMenuOverrides(String(user.id)),
    modulePermissionOverrides: await getUserModuleOverrides(String(user.id))
  });
  const usersWithPermissions: Array<Awaited<ReturnType<typeof comPermissoes>>> = [];
  for (let inicio = 0; inicio < users.length; inicio += USERS_PER_BATCH) {
    usersWithPermissions.push(...await Promise.all(users.slice(inicio, inicio + USERS_PER_BATCH).map(comPermissoes)));
  }
  response.json(usersWithPermissions);
});

userRouter.get("/menu-permissions", async (request, response) => {
  const viewer = await requireUsersView(request, response);
  if (!viewer) return;

  const roles = ["ADMIN", "GESTAO_COMPLETA", "ESTOQUISTA", "VISUALIZACAO"] as const;
  const rolePermissions = Object.fromEntries(await Promise.all(roles.map(async (role) => [role, await getRoleMenuPermissions(role)])));
  const roleModulePermissions = Object.fromEntries(await Promise.all(roles.map(async (role) => [role, await getRoleModulePermissions(role)])));
  response.json({ menus: menuCatalog, accessLevels, actions: permissionActions, rolePermissions, roleModulePermissions });
});

userRouter.post("/", async (request, response) => {
  const admin = await requireUsersAdmin(request, response);
  if (!admin) return;

  const name = asText(request.body.name);
  const email = asText(request.body.email)?.toLowerCase();
  const password = String(request.body.password ?? "");
  const copyFromUserId = asText(request.body.copyFromUserId);
  let role = asText(request.body.role) ?? "VISUALIZACAO";

  if (!name || !email || !password) {
    response.status(400).json({ message: "Nome, email e senha sao obrigatorios." });
    return;
  }
  if (copyFromUserId) {
    const source = await assertUserAdministrationTarget(admin, copyFromUserId, response);
    if (!source) return;
    // Vale o acesso efetivo da origem (padrão do modelo + individuais): a cópia recebe os dois.
    if (!(await assertDelegablePermissions(admin, await getEffectiveModulePermissions(source), response))) return;
    role = source.role;
  }
  if (!(allowedRoles as readonly string[]).includes(role)) {
    response.status(400).json({ message: "Perfil de usuario invalido." });
    return;
  }
  if (admin.role !== "ADMIN" && role === "ADMIN") {
    response.status(403).json({ message: "Somente o Admin Geral pode criar outro usuario ADMIN." });
    return;
  }
  // A copia ja foi conferida pelo acesso efetivo da origem.
  if (!copyFromUserId && !(await assertDelegableRole(admin, null, {}, role as SessionUser["role"], response))) return;
  try {
    validatePasswordPolicy(password);
  } catch (error) {
    response.status(400).json({ message: safeErrorMessage(error, "Senha invalida.") });
    return;
  }

  const id = crypto.randomUUID();
  // Cópia nasce com senha escolhida por outra pessoa, então a troca no primeiro acesso é obrigatória.
  const mustChangePassword = Boolean(copyFromUserId);
  const temporaryUntil = temporaryPasswordDeadline(mustChangePassword);
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        INSERT INTO "User" ("id", "name", "email", "passwordHash", "role", "passwordChangedAt", "isActive", "mustChangePassword", "temporaryPasswordExpiresAt", "updatedAt")
        VALUES (${id}, ${name}, ${email}, ${hashPassword(password)}, CAST(${role} AS "UserRole"), CURRENT_TIMESTAMP, ${request.body.isActive ?? true}, ${mustChangePassword}, ${temporaryUntil}, CURRENT_TIMESTAMP)
      `;
      if (!copyFromUserId) return;
      await tx.$executeRaw`
        INSERT INTO "UserMenuPermission" ("userId", "menuId", "accessLevel", "canView", "canCreate", "canEdit", "canDelete", "canApprove", "canAdmin", "updatedAt")
        SELECT ${id}, "menuId", "accessLevel", "canView", "canCreate", "canEdit", "canDelete", "canApprove", "canAdmin", CURRENT_TIMESTAMP
        FROM "UserMenuPermission"
        WHERE "userId" = ${copyFromUserId}
      `;
    });
  } catch (error) {
    await auditLog({
      userId: admin.id,
      action: "CREATE_USER_FAILED",
      entity: "User",
      newValue: { name, email, role, message: safeErrorMessage(error, "unknown") },
      ipAddress: requestIp(request),
      userAgent: String(request.headers["user-agent"] ?? "")
    }).catch(() => undefined);
    const message = error instanceof Error && error.message.includes("unique")
      ? "Ja existe usuario cadastrado com este email."
      : "Nao foi possivel criar o usuario. Verifique os dados informados.";
    response.status(400).json({ message });
    return;
  }
  await auditLog({
    userId: admin.id,
    action: "CREATE_USER",
    entity: "User",
    entityId: id,
    newValue: copyFromUserId ? { name, email, role, copyFromUserId } : { name, email, role },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });
  response.status(201).json(await attachMenuPermissions({ id, name, email, role: role as SessionUser["role"], isActive: true, mustChangePassword } as SessionUser & { isActive: boolean }));
});

userRouter.patch("/:id/status", async (request, response) => {
  const admin = await requireUsersAdmin(request, response);
  if (!admin) return;

  const isActive = Boolean(request.body.isActive);
  const [previous] = await prisma.$queryRaw<Array<Record<string, unknown>>>`
    SELECT "id", "name", "email", "role"::text AS "role", "isActive" FROM "User" WHERE "id" = ${request.params.id}
  `;
  if (!previous) {
    response.status(404).json({ message: "Usuario nao encontrado." });
    return;
  }
  if (admin.role !== "ADMIN" && previous.role === "ADMIN") {
    response.status(403).json({ message: "Somente o Admin Geral pode alterar um usuario ADMIN." });
    return;
  }
  // Pedido repetido nao muda nada nem entra no historico (um "reativar" falso apagaria o alerta).
  if (previous.isActive === isActive) {
    response.json({ id: request.params.id, isActive });
    return;
  }
  let anterior = previous;
  let mudou = false;
  const gravado = await gravarSeAutorizado(response, () => prisma.$transaction((tx) => observarAcesso(tx, { selecionar: async () => [request.params.id], autorId: admin.id }, async () => {
    // Lido e conferido depois da trava, com a linha presa: o alvo e quem envia podem ter mudado durante a espera.
    const quemEnvia = await reconferirQuemEnvia(admin, tx);
    const [atual] = await tx.$queryRaw<Array<Record<string, unknown>>>`
      SELECT "id", "name", "email", "role"::text AS "role", "isActive" FROM "User" WHERE "id" = ${request.params.id} FOR NO KEY UPDATE
    `;
    if (!atual) throw new Recusa(404, { message: "Usuario nao encontrado." });
    const perfilAtual = atual.role as SessionUser["role"];
    if (quemEnvia.role !== "ADMIN" && perfilAtual === "ADMIN") {
      throw new Recusa(403, { message: "Somente o Admin Geral pode alterar um usuario ADMIN." });
    }
    if (atual.isActive === isActive) return;
    if (!isActive && perfilAtual === "ADMIN" && !(await hasOtherActiveAdmin(request.params.id, tx))) {
      throw new Recusa(400, { message: "Nao e permitido inativar o unico Administrador ativo." });
    }
    if (isActive) await assertDelegableReactivation(quemEnvia, { id: request.params.id, role: perfilAtual }, recusaNaTransacao, tx);
    else await assertDelegablePermissions(quemEnvia, await getEffectiveModulePermissions({ id: request.params.id, role: perfilAtual }, tx), recusaNaTransacao, "Voce nao pode inativar quem acessa", tx);
    await tx.$executeRaw`
      UPDATE "User" SET "isActive" = ${isActive}, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = ${request.params.id}
    `;
    // Sem isto, a sessao aberta antes voltaria a valer numa reativacao dentro do prazo.
    if (!isActive) await tx.$executeRaw`DELETE FROM "UserSession" WHERE "userId" = ${request.params.id}`;
    anterior = atual;
    mudou = true;
  }), OPCOES_DA_TRANSACAO));
  if (!gravado) return;
  if (!mudou) {
    response.json({ id: request.params.id, isActive });
    return;
  }
  await auditLog({
    action: isActive ? "REACTIVATE" : "INACTIVATE",
    entity: "User",
    entityId: request.params.id,
    previousValue: anterior,
    newValue: { isActive },
    userId: admin.id,
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });
  response.json({ id: request.params.id, isActive });
});

userRouter.put("/:id", async (request, response) => {
  const admin = await requireUsersAdmin(request, response);
  if (!admin) return;

  const name = asText(request.body.name);
  const email = asText(request.body.email)?.toLowerCase();
  // Sem perfil no pedido, vale o perfil que a pessoa ja tem (resolvido depois da trava).
  const perfilPedido = asText(request.body.role) ?? undefined;
  const mustChangePassword = Boolean(request.body.mustChangePassword);
  const isActive = typeof request.body.isActive === "boolean" ? request.body.isActive : undefined;

  if (!name || !email) {
    response.status(400).json({ message: "Nome e email sao obrigatorios." });
    return;
  }
  if (perfilPedido !== undefined && !(allowedRoles as readonly string[]).includes(perfilPedido)) {
    response.status(400).json({ message: "Perfil de usuario invalido." });
    return;
  }
  if (admin.role !== "ADMIN" && perfilPedido === "ADMIN") {
    response.status(403).json({ message: "Somente o Admin Geral pode promover usuarios para ADMIN." });
    return;
  }
  const [previous] = await prisma.$queryRaw<Array<Record<string, unknown>>>`
    SELECT "id", "name", "email", "role"::text AS "role", "mustChangePassword", "isActive" FROM "User" WHERE "id" = ${request.params.id}
  `;
  if (!previous) {
    response.status(404).json({ message: "Usuario nao encontrado." });
    return;
  }
  if (admin.role !== "ADMIN" && previous.role === "ADMIN") {
    response.status(403).json({ message: "Somente o Admin Geral pode alterar um usuario ADMIN." });
    return;
  }
  if (admin.role !== "ADMIN" && request.params.id === admin.id && perfilPedido !== undefined && perfilPedido !== previous.role) {
    response.status(403).json({ message: "Voce nao pode alterar o proprio perfil base." });
    return;
  }
  let anterior = previous;
  let reativou = false;
  let role = perfilPedido ?? String(previous.role);
  const gravado = await gravarSeAutorizado(response, () => prisma.$transaction((tx) => observarAcesso(tx, { selecionar: async () => [request.params.id], autorId: admin.id }, async () => {
    const quemEnvia = await reconferirQuemEnvia(admin, tx);
    // Relido aqui, com a linha presa: o formulario pode ter sido aberto antes de outra alteracao.
    const [atual] = await tx.$queryRaw<Array<Record<string, unknown>>>`
      SELECT "id", "name", "email", "role"::text AS "role", "mustChangePassword", "isActive" FROM "User" WHERE "id" = ${request.params.id} FOR NO KEY UPDATE
    `;
    if (!atual) throw new Recusa(404, { message: "Usuario nao encontrado." });
    anterior = atual;
    const perfilAtual = atual.role as SessionUser["role"];
    role = perfilPedido ?? perfilAtual;
    if (quemEnvia.role !== "ADMIN") {
      if (perfilAtual === "ADMIN") throw new Recusa(403, { message: "Somente o Admin Geral pode alterar um usuario ADMIN." });
      if (role === "ADMIN") throw new Recusa(403, { message: "Somente o Admin Geral pode promover usuarios para ADMIN." });
      if (role !== perfilAtual) {
        if (request.params.id === quemEnvia.id) throw new Recusa(403, { message: "Voce nao pode alterar o proprio perfil base." });
        const acessoAtual = await getEffectiveModulePermissions({ id: request.params.id, role: perfilAtual }, tx);
        await assertDelegableRole(quemEnvia, request.params.id, acessoAtual, role as SessionUser["role"], recusaNaTransacao, tx);
      }
    }
    if (perfilAtual === "ADMIN" && (isActive === false || role !== "ADMIN") && !(await hasOtherActiveAdmin(request.params.id, tx))) {
      throw new Recusa(400, {
        message: isActive === false
          ? "Nao e permitido inativar o unico Administrador ativo."
          : "Nao e permitido mudar o perfil do unico Administrador ativo."
      });
    }
    // Conferido atras da trava; o indice unico do banco ainda cobre quem grava o mesmo e-mail sem passar por aqui.
    const emailMudou = email !== String(atual.email).toLowerCase();
    if (emailMudou) {
      const [existingUser] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "User" WHERE lower("email") = ${email} AND "id" <> ${request.params.id} LIMIT 1
      `;
      if (existingUser) throw new Recusa(400, { message: EMAIL_EM_USO });
    }
    reativou = isActive === true && atual.isActive === false;
    if (reativou) await assertDelegableReactivation(quemEnvia, { id: request.params.id, role: role as SessionUser["role"] }, recusaNaTransacao, tx);
    // Inativar ou trocar o e-mail de quem tem mais acesso que quem envia vale a mesma regra de conceder esse acesso.
    const inativou = isActive === false && atual.isActive !== false;
    if ((emailMudou || inativou) && quemEnvia.role !== "ADMIN") {
      await assertDelegablePermissions(quemEnvia, await getEffectiveModulePermissions({ id: request.params.id, role: perfilAtual }, tx), recusaNaTransacao, `Voce nao pode ${inativou ? "inativar" : "trocar o email de"} quem acessa`, tx);
    }
    // Senha temporaria vencida nao entra; torna-la definitiva devolve o acesso inteiro, como reativar.
    if (atual.mustChangePassword === true && !mustChangePassword && quemEnvia.role !== "ADMIN") {
      await assertDelegablePermissions(quemEnvia, await getEffectiveModulePermissions({ id: request.params.id, role: role as SessionUser["role"] }, tx), recusaNaTransacao, "Voce nao pode tornar definitiva a senha de quem acessa", tx);
    }
    await tx.$executeRaw`
      UPDATE "User"
      SET "name" = ${name},
          "email" = ${email},
          "role" = CAST(${role} AS "UserRole"),
          "isActive" = COALESCE(${isActive}, "isActive"),
          "mustChangePassword" = ${mustChangePassword},
          -- Desmarcar a troca obrigatoria torna a senha definitiva.
          "temporaryPasswordExpiresAt" = CASE WHEN ${mustChangePassword} THEN "temporaryPasswordExpiresAt" END,
          "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = ${request.params.id}
    `;
    if (isActive === false) await tx.$executeRaw`DELETE FROM "UserSession" WHERE "userId" = ${request.params.id}`;
  }), OPCOES_DA_TRANSACAO));
  if (!gravado) return;
  await auditLog({
    userId: admin.id,
    action: "UPDATE_USER",
    entity: "User",
    entityId: request.params.id,
    previousValue: anterior,
    newValue: { name, email, role, isActive, mustChangePassword },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });
  // Reativar pelo formulário vale o mesmo que pelo botão: fica no histórico e encerra o alerta antigo.
  if (reativou) {
    await auditLog({
      userId: admin.id,
      action: "REACTIVATE",
      entity: "User",
      entityId: request.params.id,
      ipAddress: requestIp(request),
      userAgent: String(request.headers["user-agent"] ?? "")
    });
  }
  response.json({ id: request.params.id, name, email, role, isActive, mustChangePassword });
});

userRouter.put("/:id/menu-permissions", async (request, response) => {
  const admin = await requireUsersAdmin(request, response);
  if (!admin) return;

  const [target] = await prisma.$queryRaw<Array<{ id: string; name: string; email: string; role: SessionUser["role"] }>>`
    SELECT "id", "name", "email", "role"::text AS "role"
    FROM "User"
    WHERE "id" = ${request.params.id}
  `;
  if (!target) {
    response.status(404).json({ message: "Usuario nao encontrado." });
    return;
  }
  if (admin.role !== "ADMIN" && target.role === "ADMIN") {
    response.status(403).json({ message: "Somente o Admin Geral pode alterar permissoes de um usuario ADMIN." });
    return;
  }
  if (admin.role !== "ADMIN" && request.params.id === admin.id) {
    response.status(403).json({ message: "Voce nao pode alterar as proprias permissoes." });
    return;
  }

  // Sem o objeto, tudo seria lido como "sem acesso" e os ajustes do usuario ficariam zerados.
  const enviadas: unknown = request.body?.permissions;
  if (!isObjeto(enviadas)) {
    response.status(400).json({ message: "Informe as permissoes do usuario." });
    return;
  }

  let alvo = target;
  let previous: Awaited<ReturnType<typeof getUserModuleOverrides>> = {};
  let permissions: Partial<Record<MenuId, ModulePermission>> = {};
  const gravado = await gravarSeAutorizado(response, () => prisma.$transaction((tx) => observarAcesso(
    tx,
    { selecionar: async () => [request.params.id], autorId: admin.id },
    async () => {
      // Lido e conferido depois da trava: outra alteracao pode ter terminado enquanto este pedido esperava.
      const quemEnvia = await reconferirQuemEnvia(admin, tx);
      if (quemEnvia.role !== "ADMIN" && request.params.id === quemEnvia.id) {
        throw new Recusa(403, { message: "Voce nao pode alterar as proprias permissoes." });
      }
      const [atual] = await tx.$queryRaw<Array<typeof target>>`
        SELECT "id", "name", "email", "role"::text AS "role" FROM "User" WHERE "id" = ${request.params.id} FOR NO KEY UPDATE
      `;
      if (!atual) throw new Recusa(404, { message: "Usuario nao encontrado." });
      if (quemEnvia.role !== "ADMIN" && atual.role === "ADMIN") {
        throw new Recusa(403, { message: "Somente o Admin Geral pode alterar permissoes de um usuario ADMIN." });
      }
      alvo = atual;
      permissions = atual.role === "ADMIN" ? todasAsPermissoes() : parsePermissions(enviadas);
      previous = await getUserModuleOverrides(request.params.id, tx);
      await assertDelegablePermissions(quemEnvia, permissions, recusaNaTransacao, undefined, tx);
      await replaceUserModulePermissions(request.params.id, permissions, tx);
    }
  ), OPCOES_DA_TRANSACAO));
  if (!gravado) return;
  const effectivePermissions = await getEffectiveMenuPermissions(alvo);
  const effectiveModulePermissions = await getEffectiveModulePermissions(alvo);
  const changes = diffPermissions(previous, permissions);
  await auditLog({
    userId: admin.id,
    action: "UPDATE_USER_MENU_PERMISSIONS",
    entity: "UserMenuPermission",
    entityId: request.params.id,
    previousValue: previous,
    newValue: { userId: request.params.id, permissions, changes },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });
  response.json({
    id: request.params.id,
    menuPermissions: effectivePermissions,
    modulePermissions: effectiveModulePermissions,
    menuPermissionOverrides: await getUserMenuOverrides(request.params.id),
    modulePermissionOverrides: await getUserModuleOverrides(request.params.id)
  });
});

userRouter.put("/roles/:role/menu-permissions", async (request, response) => {
  const admin = await requireAdmin(request, response);
  if (!admin) return;

  const role = asText(request.params.role) as SessionUser["role"] | null;
  const allowedRoles = ["ADMIN", "GESTAO_COMPLETA", "ESTOQUISTA", "VISUALIZACAO"];
  if (!role || !allowedRoles.includes(role)) {
    response.status(400).json({ message: "Perfil de usuario invalido." });
    return;
  }

  // Sem a lista, tudo seria lido como "sem acesso" e o perfil ficaria zerado.
  const enviadas: unknown = request.body?.permissions;
  if (!isObjeto(enviadas)) {
    response.status(400).json({ message: "Informe as permissoes do perfil." });
    return;
  }

  const permissions = role === "ADMIN" ? todasAsPermissoes() : parsePermissions(enviadas);
  let previous: Awaited<ReturnType<typeof getRoleModulePermissions>> | undefined;
  const gravado = await gravarSeAutorizado(response, () => prisma.$transaction((tx) => observarAcesso(
    tx,
    { selecionar: () => idsAtivosDoPerfil(tx, role), autorId: admin.id },
    async () => {
      // Lido e conferido depois da trava: outra alteracao pode ter terminado enquanto este pedido esperava.
      const quemEnvia = await reconferirQuemEnvia(admin, tx);
      previous = await getRoleModulePermissions(role, tx);
      await assertDelegableRoleDefault(quemEnvia, role, previous, permissions, recusaNaTransacao, tx);
      await replaceRoleModulePermissions(role, permissions, tx);
    }
  ), OPCOES_DA_TRANSACAO));
  if (!gravado || !previous) return;
  const changes = diffPermissions(previous, permissions);
  await auditLog({
    userId: admin.id,
    action: "UPDATE_ROLE_MENU_PERMISSIONS",
    entity: "RoleMenuPermission",
    entityId: role,
    previousValue: previous,
    newValue: { role, permissions, changes },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });
  response.json({ role, menuPermissions: await getRoleMenuPermissions(role), modulePermissions: await getRoleModulePermissions(role) });
});

userRouter.patch("/:id/password", async (request, response) => {
  const admin = await requireUsersAdmin(request, response);
  if (!admin) return;
  if (request.params.id === admin.id) {
    response.status(400).json({ message: "Para trocar a propria senha, use Alterar minha senha, informando a senha atual." });
    return;
  }
  const password = String(request.body.password ?? "");
  const mustChangePassword = Boolean(request.body.mustChangePassword);
  try {
    validatePasswordPolicy(password);
  } catch (error) {
    response.status(400).json({ message: safeErrorMessage(error, "Senha invalida.") });
    return;
  }
  const passwordHash = hashPassword(password);

  const gravado = await gravarSeAutorizado(response, () => prisma.$transaction((tx) => observarAcesso(tx, { selecionar: async () => [request.params.id], autorId: admin.id }, async () => {
    // Lido e conferido depois da trava, com a linha presa: quem envia e o alvo podem ter mudado durante a espera.
    const quemEnvia = await reconferirQuemEnvia(admin, tx);
    const [alvo] = await tx.$queryRaw<Array<{ id: string; role: SessionUser["role"]; isActive: boolean; temporaryPasswordExpiresAt: Date | null }>>`
      SELECT "id", "role"::text AS "role", "isActive", "temporaryPasswordExpiresAt" FROM "User" WHERE "id" = ${request.params.id} FOR NO KEY UPDATE
    `;
    if (!alvo) throw new Recusa(404, { message: "Usuario nao encontrado." });
    if (quemEnvia.role !== "ADMIN" && alvo.role === "ADMIN") {
      throw new Recusa(403, { message: "Somente o Admin Geral pode alterar outro usuario ADMIN." });
    }
    // Definir a senha de alguem permite entrar como essa pessoa: vale a mesma regra de conceder o acesso dela.
    if (quemEnvia.role !== "ADMIN") {
      await assertDelegablePermissions(quemEnvia, await getEffectiveModulePermissions({ id: alvo.id, role: alvo.role }, tx), recusaNaTransacao, "Voce nao pode definir a senha de quem acessa", tx);
    }
    // Senha temporaria vence e tira o ADMIN da conta dos que podem entrar: so quem hoje conta precisa de outro.
    if (mustChangePassword && alvo.role === "ADMIN" && alvo.isActive && alvo.temporaryPasswordExpiresAt === null && !(await hasOtherActiveAdmin(alvo.id, tx))) {
      throw new Recusa(400, { message: "Nao e permitido definir senha temporaria para o unico Administrador ativo." });
    }
    await tx.$executeRaw`
      UPDATE "User"
      SET "passwordHash" = ${passwordHash},
          "mustChangePassword" = ${mustChangePassword},
          "temporaryPasswordExpiresAt" = ${temporaryPasswordDeadline(mustChangePassword)},
          "passwordChangedAt" = CURRENT_TIMESTAMP,
          "failedLoginAttempts" = 0,
          "lockedUntil" = NULL,
          "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = ${alvo.id}
    `;
    await tx.$executeRaw`DELETE FROM "UserSession" WHERE "userId" = ${alvo.id}`;
  }), OPCOES_DA_TRANSACAO));
  if (!gravado) return;
  await auditLog({
    userId: admin.id,
    action: mustChangePassword ? "APPLY_TEMPORARY_PASSWORD" : "RESET_PASSWORD",
    entity: "User",
    entityId: request.params.id,
    newValue: { mustChangePassword },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });
  response.json({ id: request.params.id, mustChangePassword });
});

userRouter.post("/:id/unlock", async (request, response) => {
  const admin = await requireUsersAdmin(request, response);
  if (!admin) return;
  const target = await assertUserAdministrationTarget(admin, request.params.id, response);
  if (!target) return;

  await prisma.$executeRaw`
    UPDATE "User"
    SET "failedLoginAttempts" = 0,
        "lockedUntil" = NULL,
        "updatedAt" = CURRENT_TIMESTAMP
    WHERE "id" = ${target.id}
  `;
  await auditLog({
    userId: admin.id,
    action: "UNLOCK_USER",
    entity: "User",
    entityId: target.id,
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });
  response.json({ id: target.id });
});

authRouter.post("/change-password", async (request, response) => {
  const user = await getSessionUser(request);
  if (!user) {
    response.status(401).json({ message: "Sessao invalida." });
    return;
  }

  const currentPassword = String(request.body.currentPassword ?? "");
  const newPassword = String(request.body.newPassword ?? "");
  try {
    validatePasswordPolicy(newPassword);
  } catch (error) {
    response.status(400).json({ message: safeErrorMessage(error, "Senha invalida.") });
    return;
  }

  const [row] = await prisma.$queryRaw<Array<{ passwordHash: string }>>`
    SELECT "passwordHash" FROM "User" WHERE "id" = ${user.id}
  `;
  if (!row || !verifyPassword(currentPassword, row.passwordHash)) {
    response.status(400).json({ message: "Senha atual invalida." });
    return;
  }

  if (newPassword === currentPassword) {
    response.status(400).json({ message: "A nova senha deve ser diferente da atual." });
    return;
  }

  await prisma.$executeRaw`
    UPDATE "User"
    SET "passwordHash" = ${hashPassword(newPassword)},
        "mustChangePassword" = false,
        "temporaryPasswordExpiresAt" = NULL,
        "passwordChangedAt" = CURRENT_TIMESTAMP,
        "updatedAt" = CURRENT_TIMESTAMP
    WHERE "id" = ${user.id}
  `;
  await auditLog({
    userId: user.id,
    action: "CHANGE_PASSWORD",
    entity: "User",
    entityId: user.id,
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? "")
  });
  response.json({ ok: true });
});
