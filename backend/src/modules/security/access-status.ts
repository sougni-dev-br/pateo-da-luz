import { prisma } from "../../config/database.js";
import { INACTIVITY_TIMEOUT_MS } from "./security-utils.js";

// Problema mais antigo que isto deixa de aparecer na situação de acesso.
const PROBLEM_WINDOW_MS = 1000 * 60 * 60 * 24 * 7;

export type ActiveSession = { since: Date; lastActivityAt: Date };
export type AccessProblem = { wrongPasswords: number; blockedTries: number; sessionConflicts: number; lastAt: Date };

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

// Tentativas frustradas desde a última entrada bem-sucedida ou desde que o administrador agiu.
export async function getAccessProblemsByUser() {
  const since = new Date(Date.now() - PROBLEM_WINDOW_MS);
  const rows = await prisma.$queryRaw<Array<{ userId: string; wrongPasswords: bigint; blockedTries: bigint; sessionConflicts: bigint; lastAt: Date }>>`
    SELECT a."userId",
           COUNT(*) FILTER (WHERE a."action" = 'LOGIN_INVALID') AS "wrongPasswords",
           COUNT(*) FILTER (WHERE a."action" = 'LOGIN_BLOCKED') AS "blockedTries",
           COUNT(*) FILTER (WHERE a."action" = 'LOGIN_BLOCKED_SESSION_CONFLICT') AS "sessionConflicts",
           MAX(a."createdAt") AS "lastAt"
    FROM "AuditLog" a
    JOIN "User" u ON u."id" = a."userId"
    WHERE a."createdAt" > ${since}
      AND a."action" IN ('LOGIN_INVALID', 'LOGIN_BLOCKED', 'LOGIN_BLOCKED_SESSION_CONFLICT')
      AND a."newValue"->>'reason' IS DISTINCT FROM 'user_inactive'
      AND (u."lastLoginAt" IS NULL OR a."createdAt" > u."lastLoginAt")
      AND NOT EXISTS (
        SELECT 1 FROM "AuditLog" r
        WHERE r."entity" IN ('User', 'UserSession')
          AND r."entityId" = u."id"
          AND r."action" IN ('UNLOCK_USER', 'RESET_PASSWORD', 'APPLY_TEMPORARY_PASSWORD', 'REACTIVATE', 'KILL_USER_SESSIONS')
          AND r."createdAt" > a."createdAt"
      )
    GROUP BY a."userId"
  `;
  return new Map<string, AccessProblem>(rows.map((row) => [row.userId, {
    wrongPasswords: Number(row.wrongPasswords),
    blockedTries: Number(row.blockedTries),
    sessionConflicts: Number(row.sessionConflicts),
    lastAt: row.lastAt
  }]));
}
