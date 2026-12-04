import { prisma } from "../../config/database.js";
import { INACTIVITY_TIMEOUT_MS } from "./security-utils.js";

// Problema mais antigo que isto deixa de aparecer na situação de acesso.
const PROBLEM_WINDOW_MS = 1000 * 60 * 60 * 24 * 7;

export type ActiveSession = { since: Date; lastActivityAt: Date };
export type AccessProblem = {
  wrongPasswords: number;
  blockedTries: number;
  sessionConflicts: number;
  lastAt: Date;
  // Tipo da tentativa mais recente: é ela que explica por que a pessoa não entrou.
  lastKind: "senha" | "bloqueio" | "sessao" | "vencida";
};

// Sessão parada além do limite já não impede novo login, então não conta como conectada.
export function inactivityCutoff() {
  return new Date(Date.now() - INACTIVITY_TIMEOUT_MS);
}

export async function getActiveSessionsByUser() {
  const cutoff = inactivityCutoff();
  const rows = await prisma.$queryRaw<Array<{ userId: string } & ActiveSession>>`
    SELECT DISTINCT ON ("userId") "userId", "createdAt" AS "since", COALESCE("lastActivityAt", "createdAt") AS "lastActivityAt"
    FROM "UserSession"
    WHERE COALESCE("lastActivityAt", "createdAt") > ${cutoff}
      AND "expiresAt" > CURRENT_TIMESTAMP
    ORDER BY "userId", COALESCE("lastActivityAt", "createdAt") DESC
  `;
  return new Map<string, ActiveSession>(rows.map(({ userId, since, lastActivityAt }) => [userId, { since, lastActivityAt }]));
}

const KIND_BY_ACTION: Record<string, AccessProblem["lastKind"]> = {
  LOGIN_INVALID: "senha",
  LOGIN_BLOCKED: "bloqueio",
  LOGIN_BLOCKED_SESSION_CONFLICT: "sessao",
  LOGIN_TEMP_PASSWORD_EXPIRED: "vencida"
};

// Tentativas frustradas que ainda importam: some quando a pessoa entra, troca a senha ou o
// administrador resolve. Usar o sistema ou sair só apaga o que veio do mesmo aparelho (endereço e
// navegador): tentativa de outro aparelho continua aparecendo.
export async function getAccessProblemsByUser() {
  const since = new Date(Date.now() - PROBLEM_WINDOW_MS);
  const rows = await prisma.$queryRaw<Array<{ userId: string; wrongPasswords: bigint; blockedTries: bigint; sessionConflicts: bigint; lastAt: Date; lastAction: string }>>`
    SELECT a."userId",
           COUNT(*) FILTER (WHERE a."action" = 'LOGIN_INVALID') AS "wrongPasswords",
           COUNT(*) FILTER (WHERE a."action" = 'LOGIN_BLOCKED') AS "blockedTries",
           COUNT(*) FILTER (WHERE a."action" = 'LOGIN_BLOCKED_SESSION_CONFLICT') AS "sessionConflicts",
           MAX(a."createdAt") AS "lastAt",
           (ARRAY_AGG(a."action" ORDER BY a."createdAt" DESC))[1] AS "lastAction"
    FROM "AuditLog" a
    JOIN "User" u ON u."id" = a."userId"
    WHERE a."createdAt" > ${since}
      AND a."action" IN ('LOGIN_INVALID', 'LOGIN_BLOCKED', 'LOGIN_BLOCKED_SESSION_CONFLICT', 'LOGIN_TEMP_PASSWORD_EXPIRED')
      AND a."newValue"->>'reason' IS DISTINCT FROM 'user_inactive'
      AND (u."lastLoginAt" IS NULL OR a."createdAt" > u."lastLoginAt")
      AND NOT EXISTS (
        SELECT 1 FROM "AuditLog" r
        WHERE r."entity" IN ('User', 'UserSession')
          AND r."entityId" = u."id"
          AND r."action" IN ('UNLOCK_USER', 'RESET_PASSWORD', 'APPLY_TEMPORARY_PASSWORD', 'REACTIVATE', 'KILL_USER_SESSIONS')
          AND r."createdAt" > a."createdAt"
      )
      AND NOT EXISTS (
        SELECT 1 FROM "AuditLog" s
        WHERE s."userId" = a."userId"
          AND (
            (s."action" = 'CHANGE_PASSWORD' AND s."createdAt" > a."createdAt")
            OR (
              (
                (s."action" = 'LOGOUT' AND s."createdAt" > a."createdAt")
                -- Saida por inatividade e registrada depois: conta o ultimo uso guardado nela.
                OR (s."action" IN ('LOGOUT_INACTIVITY', 'SESSION_EXPIRED_BY_INACTIVITY')
                    AND (s."newValue"->>'lastActivityAt')::timestamp > a."createdAt")
              )
              -- Sair remove o impedimento de sessao aberta, venha de onde vier a tentativa.
              AND (a."action" = 'LOGIN_BLOCKED_SESSION_CONFLICT'
                   OR (s."ipAddress" IS NOT DISTINCT FROM a."ipAddress" AND s."userAgent" IS NOT DISTINCT FROM a."userAgent"))
            )
          )
      )
      AND NOT EXISTS (
        SELECT 1 FROM "UserSession" us
        WHERE us."userId" = a."userId"
          AND us."lastActivityAt" > a."createdAt"
          AND us."ipAddress" IS NOT DISTINCT FROM a."ipAddress"
          AND us."userAgent" IS NOT DISTINCT FROM a."userAgent"
      )
    GROUP BY a."userId"
  `;
  return new Map<string, AccessProblem>(rows.map((row) => [row.userId, {
    wrongPasswords: Number(row.wrongPasswords),
    blockedTries: Number(row.blockedTries),
    sessionConflicts: Number(row.sessionConflicts),
    lastAt: row.lastAt,
    lastKind: KIND_BY_ACTION[row.lastAction] ?? "senha"
  }]));
}
