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
  return { ...original, attachMenuPermissions: vi.fn(async (user) => ({ ...user, menuPermissions: {}, modulePermissions: {} })) }
})

import { prisma } from "../config/database.js"
import { authRouter } from "../modules/security/auth.routes.js"
import { hashPassword } from "../modules/security/security-utils.js"

const app = express()
app.use(express.json())
app.use("/auth", authRouter)

const SENHA = "Senha@123"
const HASH = hashPassword(SENHA)
const USUARIO = {
  id: "usr-1", name: "Teste", email: "teste@exemplo.local", role: "ESTOQUISTA", passwordHash: HASH,
  isActive: true, mustChangePassword: false, failedLoginAttempts: 0, lockedUntil: null, temporaryPasswordExpiresAt: null,
}

const sqlDe = (call: unknown[]) => (call[0] as string[]).join("?")
const escritas = (tx: { $executeRaw: ReturnType<typeof vi.fn> }) => (tx.$executeRaw.mock.calls as unknown[][]).map(sqlDe)

/** Banco de mentira: o que o teste muda em `estado` é o que a trava devolve na releitura. */
function cenario(estado: { isActive: boolean }) {
  vi.mocked(prisma.$queryRaw).mockImplementation((async (...call: unknown[]) => {
    const sql = sqlDe(call)
    if (sql.includes('FROM "UserSession"')) return []
    if (sql.includes('FROM "User"')) return [{ ...USUARIO }]
    return []
  }) as never)
  const tx = {
    $queryRaw: vi.fn(async (...call: unknown[]) => (sqlDe(call).includes('"isActive"') ? [{ isActive: estado.isActive }] : [])),
    $executeRaw: vi.fn(async () => 1),
  }
  vi.mocked(prisma.$transaction).mockImplementation((async (run: (t: unknown) => unknown) => run(tx)) as never)
  return tx
}

const entrar = () => request(app).post("/auth/login").send({ email: USUARIO.email, password: SENHA })

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(prisma.$executeRaw).mockResolvedValue(1 as never)
})

describe("POST /auth/login com inativação simultânea", () => {
  it("cria a sessão dentro da transação, atrás da trava do usuário", async () => {
    const tx = cenario({ isActive: true })
    const res = await entrar()
    expect(res.status).toBe(200)
    const trava = (tx.$queryRaw.mock.calls as unknown[][]).map(sqlDe).find((sql) => sql.includes("FOR NO KEY UPDATE"))
    expect(trava).toContain('FROM "User"')
    expect(escritas(tx).some((sql) => sql.includes('INSERT INTO "UserSession"'))).toBe(true)
    expect(escritas(tx).some((sql) => sql.includes('"lastLoginAt"'))).toBe(true)
  })

  it("recusa e não cria sessão quando o usuário foi inativado enquanto a senha era conferida", async () => {
    const tx = cenario({ isActive: false })
    const res = await entrar()
    expect(res.status).toBe(401)
    expect(res.body.message).toBe("Credenciais invalidas.")
    expect(res.body.token).toBeUndefined()
    expect(escritas(tx).some((sql) => sql.includes('INSERT INTO "UserSession"'))).toBe(false)
    expect(vi.mocked(prisma.$executeRaw).mock.calls.some((call) => sqlDe(call as unknown[]).includes('INSERT INTO "UserSession"'))).toBe(false)
  })

  it("registra a recusa no histórico como usuário inativo", async () => {
    cenario({ isActive: false })
    await entrar()
    const auditoria = vi.mocked(prisma.$executeRaw).mock.calls.find((call) => sqlDe(call as unknown[]).includes('INSERT INTO "AuditLog"')) as unknown[]
    expect(auditoria.some((valor) => typeof valor === "string" && valor.includes("user_inactive"))).toBe(true)
  })
})
