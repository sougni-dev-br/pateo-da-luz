import { Prisma } from "@prisma/client";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma } from "../../config/database.js";
import type { ModulePermission, PermissionAction } from "./menu-permissions.js";

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  role: "ADMIN" | "GESTAO_COMPLETA" | "ESTOQUISTA" | "VISUALIZACAO";
  mustChangePassword?: boolean;
};

export type UserRole = SessionUser["role"];

const JWT_EXPIRES_IN_SECONDS = 60 * 60 * 12;
// Tempo sem uso após o qual a sessão cai. O frontend aplica este prazo com um temporizador
// próprio (derruba a tela na hora e avisa antes); o servidor é a rede de segurança e espera
// mais INACTIVITY_GRACE_MS, para nunca derrubar quem o frontend ainda considera ativo.
const DEFAULT_INACTIVITY_MINUTES = 30;
const configuredInactivityMinutes = Number(process.env.INACTIVITY_TIMEOUT_MINUTES);
export const INACTIVITY_TIMEOUT_MINUTES =
  Number.isFinite(configuredInactivityMinutes) && configuredInactivityMinutes >= 5
    ? Math.floor(configuredInactivityMinutes)
    : DEFAULT_INACTIVITY_MINUTES;
const INACTIVITY_GRACE_MS = 5 * 60 * 1000;
export const INACTIVITY_TIMEOUT_MS = INACTIVITY_TIMEOUT_MINUTES * 60 * 1000 + INACTIVITY_GRACE_MS;
// Frequência máxima de gravação de lastActivityAt (uma por sessão a cada minuto).
const ACTIVITY_WRITE_INTERVAL_MS = 60 * 1000;

// ⚠️ LEIA ANTES DE USAR requireAdmin OU requireRole PARA PROTEGER UMA ROTA NOVA.
//
// Nenhuma das duas e uma trava de CARGO. As duas terminam em hasPermission() sobre
// request.menuAccess, que o middleware global requireMenuAccess (app.ts) ja validou
// com a MESMA logica (hasModulePermission, em menu-permissions.ts — as duas funcoes
// sao equivalentes). Ou seja: se a requisicao chegou ao handler, este escape e sempre
// verdadeiro, e nem a lista de cargos nem a exigencia de ADMIN negam alguem.
//
// Isso NAO e defeito: e a regra do projeto — permissao por usuario, nunca por cargo.
// Quem realmente decide e o par (modulo, acao) que actionFromRequest deriva, e ele e
// granular: /cancel e DELETE pedem "delete", /close e /reopen pedem "approve", /qr e
// /seed pedem "admin".
//
// A consequencia pratica: colocar requireAdmin numa rota nova NAO a restringe a
// administradores. Para endurecer o acesso, ajuste actionFromRequest — ou o catalogo
// em menu-permissions.ts, dando modulo proprio a operacao.
function hasPermission(permission: ModulePermission | undefined, action: PermissionAction) {
  if (!permission) return false;
  return action === "view" ? Boolean(permission.view) : Boolean(permission.admin || permission[action]);
}

function jwtSecret() {
  const secret = process.env.JWT_SECRET ?? process.env.SESSION_SECRET;
  if (!secret || secret.trim().length < 16) {
    throw new Error("JWT_SECRET deve ser configurado com pelo menos 16 caracteres.");
  }
  return secret;
}

export function sessionExpiresAt() {
  return new Date(Date.now() + JWT_EXPIRES_IN_SECONDS * 1000);
}

export function hashLegacyPassword(password: string, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

export function hashPassword(password: string) {
  return bcrypt.hashSync(password, 12);
}

function verifyLegacyPassword(password: string, storedHash: string) {
  const [salt, hash] = storedHash.split(":");
  if (!salt || !hash) return false;
  const candidate = crypto.scryptSync(password, salt, 64);
  return crypto.timingSafeEqual(candidate, Buffer.from(hash, "hex"));
}

export function verifyPassword(password: string, storedHash: string) {
  if (storedHash.startsWith("$2a$") || storedHash.startsWith("$2b$") || storedHash.startsWith("$2y$")) {
    return bcrypt.compareSync(password, storedHash);
  }
  return verifyLegacyPassword(password, storedHash);
}

export function hashToken(token: string) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function createToken(user: Pick<SessionUser, "id" | "email" | "role">) {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      role: user.role
    },
    jwtSecret(),
    {
      expiresIn: JWT_EXPIRES_IN_SECONDS,
      issuer: "cmv-loja",
      audience: "cmv-loja-web"
    }
  );
}

function verifySessionToken(token: string) {
  try {
    const payload = jwt.verify(token, jwtSecret(), {
      issuer: "cmv-loja",
      audience: "cmv-loja-web"
    });
    return typeof payload === "object" && payload.sub ? String(payload.sub) : null;
  } catch {
    return null;
  }
}

export function requestIp(request: { ip?: string; socket?: { remoteAddress?: string }; headers: Record<string, unknown> }) {
  return String(request.headers["x-forwarded-for"] ?? request.ip ?? request.socket?.remoteAddress ?? "").split(",")[0].trim();
}

export async function auditLog(input: {
  userId?: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  previousValue?: unknown;
  newValue?: unknown;
  ipAddress?: string | null;
  userAgent?: string | null;
}, db: Pick<typeof prisma, "$executeRaw"> = prisma) {
  // `db` permite gravar a auditoria na mesma transação do registro auditado.
  await db.$executeRaw`
    INSERT INTO "AuditLog" (
      "id",
      "userId",
      "action",
      "entity",
      "entityId",
      "ipAddress",
      "userAgent",
      "previousValue",
      "newValue"
    )
    VALUES (
      ${crypto.randomUUID()},
      ${input.userId ?? null},
      ${input.action},
      ${input.entity},
      ${input.entityId ?? null},
      ${input.ipAddress ?? null},
      ${input.userAgent ?? null},
      CAST(${JSON.stringify(input.previousValue ?? null)} AS jsonb),
      CAST(${JSON.stringify(input.newValue ?? null)} AS jsonb)
    )
  `;
}

// Guarda sem cargo: sessao + a permissao (modulo, acao) que o requireMenuAccess
// ja validou, ou ADMIN (superusuario por desenho). Rota sem modulo mapeado nao
// traz menuAccess e e NEGADA — nunca liberada por cargo, como fazia a lista do
// requireRole.
export async function requireMenuPermission(
  request: { headers: Record<string, unknown>; menuAccess?: { action?: PermissionAction; permission?: ModulePermission } },
  response: { status: (code: number) => { json: (body: unknown) => void } },
  message = "Usuario sem permissao para executar esta acao."
) {
  const user = await getSessionUser(request);
  if (!user) {
    response.status(401).json({ message: "Sessao obrigatoria." });
    return null;
  }

  if (user.role !== "ADMIN" && (!request.menuAccess?.action || !hasPermission(request.menuAccess.permission, request.menuAccess.action))) {
    response.status(403).json({ message });
    return null;
  }

  return user as SessionUser;
}

export async function requireAdmin(request: {
  headers: Record<string, unknown>;
  menuAccess?: { action?: PermissionAction; permission?: ModulePermission };
}, response: { status: (code: number) => { json: (body: unknown) => void } }) {
  return requireMenuPermission(request, response, "Usuario sem permissao administrativa para esta acao.");
}

export async function requireRole(
  request: { headers: Record<string, unknown>; menuAccess?: { action?: PermissionAction; permission?: ModulePermission } },
  response: { status: (code: number) => { json: (body: unknown) => void } },
  allowedRoles: UserRole[],
  message = "Perfil sem permissao para acessar este recurso."
) {
  const user = await getSessionUser(request);
  if (!user) {
    response.status(401).json({ message: "Sessao obrigatoria." });
    return null;
  }

  if (
    !allowedRoles.includes(user.role as UserRole)
    && user.role !== "ADMIN"
    && (!request.menuAccess?.action || !hasPermission(request.menuAccess.permission, request.menuAccess.action))
  ) {
    response.status(403).json({ message });
    return null;
  }

  return user as SessionUser;
}

export async function getSessionUser(
  request: { headers: Record<string, unknown> },
  // `renovarAtividade: false` é para consultas automáticas da tela: elas não podem manter viva uma sessão parada.
  { renovarAtividade = true }: { renovarAtividade?: boolean } = {}
) {
  const authorization = String(request.headers.authorization ?? "");
  const token = authorization.startsWith("Bearer ") ? authorization.slice("Bearer ".length).trim() : "";
  if (!token) return null;
  const looksLikeJwt = token.split(".").length === 3;
  const userId = looksLikeJwt ? verifySessionToken(token) : null;
  if (looksLikeJwt && !userId) return null;
  if (!looksLikeJwt && !/^[a-f0-9]{64}$/i.test(token)) return null;

  const tokenHash = hashToken(token);
  const [row] = await prisma.$queryRaw<Array<{
    id: string;
    name: string;
    email: string;
    role: string;
    mustChangePassword: boolean;
    lastActivityAt: Date | null;
    sessionCreatedAt: Date;
    sessionIp: string | null;
    sessionUserAgent: string | null;
  }>>`
    SELECT u."id", u."name", u."email", u."role"::text AS "role", u."mustChangePassword",
           s."lastActivityAt", s."createdAt" AS "sessionCreatedAt",
           s."ipAddress" AS "sessionIp", s."userAgent" AS "sessionUserAgent"
    FROM "UserSession" s
    JOIN "User" u ON u."id" = s."userId"
    WHERE s."tokenHash" = ${tokenHash}
      AND s."expiresAt" > CURRENT_TIMESTAMP
      AND u."isActive" = true
      -- Token opaco (nao-JWT) nao tem userId. Interpolar NULL direto quebrava o
      -- Postgres ("could not determine data type of parameter"), derrubando a
      -- rota inteira com 500 — por isso o filtro so entra quando ha userId.
      AND ${userId ? Prisma.sql`u."id" = ${userId}` : Prisma.sql`true`}
    LIMIT 1
  `;

  if (!row) return null;

  // Verificar expiração por inatividade
  const lastActivity = row.lastActivityAt
    ? new Date(row.lastActivityAt).getTime()
    : new Date(row.sessionCreatedAt).getTime();

  if (Date.now() - lastActivity > INACTIVITY_TIMEOUT_MS) {
    // Só quem de fato apagou a sessão registra a expiração: requisições paralelas com o
    // mesmo token vencido não geram vários eventos no histórico.
    prisma.$executeRaw`DELETE FROM "UserSession" WHERE "tokenHash" = ${tokenHash}`
      .then((removed) => removed > 0
        ? auditLog({
          userId: row.id,
          action: "SESSION_EXPIRED_BY_INACTIVITY",
          entity: "UserSession",
          entityId: row.id,
          newValue: { lastActivityAt: row.lastActivityAt, sessionCreatedAt: row.sessionCreatedAt },
          // Aparelho da sessão que venceu, para saber quais tentativas esse uso resolve.
          ipAddress: row.sessionIp,
          userAgent: row.sessionUserAgent
        })
        : undefined)
      .catch(() => undefined);
    return null;
  }

  // Atualizar lastActivityAt de forma lazy — no máximo uma vez por minuto
  if (renovarAtividade && Date.now() - lastActivity > ACTIVITY_WRITE_INTERVAL_MS) {
    prisma.$executeRaw`
      UPDATE "UserSession" SET "lastActivityAt" = CURRENT_TIMESTAMP WHERE "tokenHash" = ${tokenHash}
    `.catch(() => undefined);
  }

  const { lastActivityAt: _last, sessionCreatedAt: _created, sessionIp: _ip, sessionUserAgent: _agent, ...user } = row;
  return user;
}
