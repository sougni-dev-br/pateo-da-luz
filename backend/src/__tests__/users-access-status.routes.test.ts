import { vi, describe, it, expect, beforeEach } from "vitest"
import request from "supertest"
import express from "express"

vi.mock("../config/database.js", () => ({
  prisma: {
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
    $transaction: vi.fn(),
  },
}))

vi.mock("../modules/security/menu-permissions.js", async (importOriginal) => {
  const original = await importOriginal<object>()
  return {
    ...original,
    getEffectiveMenuPermissions: vi.fn(async () => ({})),
    getEffectiveModulePermissions: vi.fn(async () => ({})),
    getUserMenuOverrides: vi.fn(async () => ({})),
    getUserModuleOverrides: vi.fn(async () => ({})),
    userHasPermission: vi.fn(async () => true),
  }
})

import { prisma } from "../config/database.js"
import { authRouter, userRouter } from "../modules/security/auth.routes.js"
import { createToken, INACTIVITY_TIMEOUT_MS } from "../modules/security/security-utils.js"

const app = express()
app.use(express.json())
app.use("/auth", authRouter)
app.use("/users", userRouter)

const ADMIN = { id: "adm-1", name: "Admin Teste", email: "admin@exemplo.local", role: "ADMIN" as const }
const qRaw = () => vi.mocked(prisma.$queryRaw)
const sqlDe = (call: unknown[]) => (call[0] as string[]).join("?")

function sessao() {
  qRaw().mockResolvedValueOnce([{ ...ADMIN, mustChangePassword: false, lastActivityAt: new Date(), sessionCreatedAt: new Date() }])
  return `Bearer ${createToken(ADMIN)}`
}

const linha = (id: string) => ({ id, name: id, email: `${id}@exemplo.local`, role: "ESTOQUISTA", isActive: true })

beforeEach(() => {
  vi.clearAllMocks()
  qRaw().mockReset()
  vi.mocked(prisma.$executeRaw).mockResolvedValue(1 as never)
})

describe("GET /users: situação de acesso", () => {
  it("devolve a sessão em uso e o problema de entrada de cada usuário", async () => {
    const since = new Date("2099-01-01T12:00:00Z")
    const last = new Date("2099-01-01T12:10:00Z")
    const auth = sessao()
    qRaw()
      .mockResolvedValueOnce([linha("u1"), linha("u2")])
      .mockResolvedValueOnce([{ userId: "u1", since, lastActivityAt: last }])
      .mockResolvedValueOnce([{ userId: "u2", wrongPasswords: 5n, blockedTries: 4n, sessionConflicts: 0n, lastAt: last }])

    const res = await request(app).get("/users").set("Authorization", auth)

    expect(res.status).toBe(200)
    expect(res.body[0].activeSession).toEqual({ since: since.toISOString(), lastActivityAt: last.toISOString() })
    expect(res.body[0].accessProblem).toBeNull()
    expect(res.body[1].activeSession).toBeNull()
    expect(res.body[1].accessProblem).toEqual({ wrongPasswords: 5, blockedTries: 4, sessionConflicts: 0, lastAt: last.toISOString() })
  })

  it("sessão parada além do limite de inatividade não conta como conectada", async () => {
    const auth = sessao()
    qRaw().mockResolvedValueOnce([linha("u1")]).mockResolvedValueOnce([]).mockResolvedValueOnce([])
    const antes = Date.now()
    await request(app).get("/users").set("Authorization", auth)

    const consulta = qRaw().mock.calls[2] as unknown[]
    expect(sqlDe(consulta)).toContain('COALESCE("lastActivityAt", "createdAt") > ?')
    const corte = consulta[1] as Date
    expect(Math.abs(corte.getTime() - (antes - INACTIVITY_TIMEOUT_MS))).toBeLessThan(5000)
  })

  it("problema some depois de entrar ou de o administrador resolver", async () => {
    const auth = sessao()
    qRaw().mockResolvedValueOnce([linha("u1")]).mockResolvedValueOnce([]).mockResolvedValueOnce([])
    await request(app).get("/users").set("Authorization", auth)

    const sql = sqlDe(qRaw().mock.calls[3] as unknown[])
    expect(sql).toContain('u."lastLoginAt"')
    for (const acao of ["UNLOCK_USER", "RESET_PASSWORD", "APPLY_TEMPORARY_PASSWORD", "REACTIVATE", "KILL_USER_SESSIONS"]) {
      expect(sql).toContain(acao)
    }
  })
})

describe("GET /auth/sessions", () => {
  it("não lista sessão parada além do limite de inatividade", async () => {
    const auth = sessao()
    qRaw().mockResolvedValueOnce([])
    const res = await request(app).get("/auth/sessions").set("Authorization", auth)
    expect(res.status).toBe(200)
    expect(sqlDe(qRaw().mock.calls[1] as unknown[])).toContain('COALESCE(s."lastActivityAt", s."createdAt") > ?')
  })
})
