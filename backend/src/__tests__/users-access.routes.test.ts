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
    attachMenuPermissions: vi.fn(async (user) => ({ ...user, menuPermissions: {}, modulePermissions: {} })),
    getEffectiveModulePermissions: vi.fn(async () => ({})),
    userHasPermission: vi.fn(async () => true),
  }
})

import { prisma } from "../config/database.js"
import { authRouter, userRouter } from "../modules/security/auth.routes.js"
import { getEffectiveModulePermissions } from "../modules/security/menu-permissions.js"
import { createToken, hashPassword } from "../modules/security/security-utils.js"

const app = express()
app.use(express.json())
app.use("/auth", authRouter)
app.use("/users", userRouter)

const PASSWORD = "Senha@123"
const HASH = hashPassword(PASSWORD)
const ADMIN = { id: "adm-1", name: "Admin Teste", email: "admin@exemplo.local", role: "ADMIN" as const }
const GESTOR = { id: "ges-1", name: "Gestor Teste", email: "gestor@exemplo.local", role: "GESTAO_COMPLETA" as const }
const ALVO = { id: "alv-1", name: "Alvo Teste", email: "alvo@exemplo.local", role: "ESTOQUISTA" as const }

const qRaw = () => vi.mocked(prisma.$queryRaw)
const eRaw = () => vi.mocked(prisma.$executeRaw)
const sqlDe = (call: unknown[]) => (call[0] as string[]).join("?")
const comandos = () => eRaw().mock.calls.map((call) => sqlDe(call as unknown[]))
const auditorias = () => eRaw().mock.calls
  .filter((call) => sqlDe(call as unknown[]).includes('INSERT INTO "AuditLog"'))
  .map((call) => (call as unknown[])[3])

function sessao(user: typeof ADMIN | typeof GESTOR) {
  qRaw().mockResolvedValueOnce([{ ...user, mustChangePassword: false, lastActivityAt: new Date(), sessionCreatedAt: new Date() }])
  return `Bearer ${createToken(user)}`
}

beforeEach(() => {
  vi.clearAllMocks()
  qRaw().mockReset()
  eRaw().mockReset()
  eRaw().mockResolvedValue(1 as never)
  vi.mocked(prisma.$transaction).mockImplementation((async (run: (tx: typeof prisma) => unknown) => run(prisma)) as never)
  vi.mocked(getEffectiveModulePermissions).mockResolvedValue({} as never)
})

describe("bloqueio no login", () => {
  const usuario = { ...ALVO, passwordHash: HASH, isActive: true, mustChangePassword: false }
  const errar = () => request(app).post("/auth/login").send({ email: ALVO.email, password: "Errada999" })

  // A conta em si é do Postgres; aqui se garante que ela é feita num único UPDATE.
  it("conta a tentativa no próprio UPDATE, recomeçando quando o bloqueio venceu", async () => {
    qRaw().mockResolvedValueOnce([{ ...usuario, failedLoginAttempts: 5, lockedUntil: new Date(Date.now() - 1000) }])
    const res = await errar()
    expect(res.status).toBe(401)
    const update = comandos()[0]
    expect(update).toContain('CASE WHEN "lockedUntil" <= ? THEN 1 ELSE "failedLoginAttempts" + 1 END')
    expect(eRaw().mock.calls[0]).toContain(5)
  })

  it("mensagem de bloqueio informa o horário de Brasília", async () => {
    const lockedUntil = new Date("2099-01-01T17:35:00Z")
    qRaw().mockResolvedValueOnce([{ ...usuario, failedLoginAttempts: 5, lockedUntil }])
    const res = await errar()
    expect(res.status).toBe(423)
    expect(res.body.message).toContain("14:35")
  })
})

describe("POST /users/:id/unlock", () => {
  it("zera o bloqueio sem trocar a senha e registra auditoria", async () => {
    const auth = sessao(ADMIN)
    qRaw().mockResolvedValueOnce([{ id: ALVO.id, role: ALVO.role }])
    const res = await request(app).post(`/users/${ALVO.id}/unlock`).set("Authorization", auth)
    expect(res.status).toBe(200)
    const update = comandos().find((sql) => sql.includes('UPDATE "User"'))!
    expect(update).toContain('"failedLoginAttempts" = 0')
    expect(update).toContain('"lockedUntil" = NULL')
    expect(update).not.toContain("passwordHash")
    expect(auditorias()).toContain("UNLOCK_USER")
  })

  it("quem não é Admin Geral não desbloqueia um ADMIN", async () => {
    const auth = sessao(GESTOR)
    qRaw().mockResolvedValueOnce([{ id: ADMIN.id, role: "ADMIN" }])
    const res = await request(app).post(`/users/${ADMIN.id}/unlock`).set("Authorization", auth)
    expect(res.status).toBe(403)
    expect(eRaw()).not.toHaveBeenCalled()
  })

  it("usuário inexistente retorna 404", async () => {
    const auth = sessao(ADMIN)
    qRaw().mockResolvedValueOnce([])
    const res = await request(app).post("/users/nao-existe/unlock").set("Authorization", auth)
    expect(res.status).toBe(404)
  })
})

describe("POST /users duplicando um usuário", () => {
  const novo = { name: "Cópia Teste", email: "copia@exemplo.local", password: PASSWORD, role: "VISUALIZACAO", copyFromUserId: ALVO.id }

  it("copia o modelo de acesso e as permissões individuais, com troca de senha obrigatória", async () => {
    const auth = sessao(ADMIN)
    qRaw().mockResolvedValueOnce([{ id: ALVO.id, role: ALVO.role }])
    const res = await request(app).post("/users").set("Authorization", auth).send(novo)
    expect(res.status).toBe(201)
    expect(res.body.role).toBe(ALVO.role)
    expect(res.body.mustChangePassword).toBe(true)
    const copia = eRaw().mock.calls.find((call) => sqlDe(call as unknown[]).includes('INSERT INTO "UserMenuPermission"')) as unknown[]
    expect(sqlDe(copia)).toContain("SELECT")
    expect(copia).toContain(ALVO.id)
    expect(prisma.$transaction).toHaveBeenCalledTimes(1)
  })

  it("não deixa conceder permissão que quem duplica não tem", async () => {
    const auth = sessao(GESTOR)
    qRaw().mockResolvedValueOnce([{ id: ALVO.id, role: ALVO.role }])
    // O acesso vem do padrão do modelo da origem, sem nenhuma permissão individual.
    vi.mocked(getEffectiveModulePermissions).mockImplementation((async (u: { id: string }) =>
      u.id === ALVO.id ? { dre: { view: true } } : {}) as never)
    const res = await request(app).post("/users").set("Authorization", auth).send(novo)
    expect(res.status).toBe(403)
    expect(prisma.$transaction).not.toHaveBeenCalled()
  })

  it("quem não é Admin Geral não duplica um ADMIN", async () => {
    const auth = sessao(GESTOR)
    qRaw().mockResolvedValueOnce([{ id: ADMIN.id, role: "ADMIN" }])
    const res = await request(app).post("/users").set("Authorization", auth).send({ ...novo, copyFromUserId: ADMIN.id })
    expect(res.status).toBe(403)
    expect(prisma.$transaction).not.toHaveBeenCalled()
  })

  it("origem inexistente retorna 404", async () => {
    const auth = sessao(ADMIN)
    qRaw().mockResolvedValueOnce([])
    const res = await request(app).post("/users").set("Authorization", auth).send(novo)
    expect(res.status).toBe(404)
  })
})

describe("último administrador", () => {
  const edicao = { name: ADMIN.name, email: ADMIN.email, role: "VISUALIZACAO", mustChangePassword: false }

  /** Banco de mentira por SQL: o que vale é a consulta feita, não a ordem. */
  function bancoComOutrosAdmins(outros: bigint) {
    qRaw().mockImplementation((async (...call: unknown[]) => {
      const sql = sqlDe(call)
      if (sql.includes('"UserSession"')) return [{ ...ADMIN, mustChangePassword: false, lastActivityAt: new Date(), sessionCreatedAt: new Date() }]
      if (sql.includes("COUNT(*)")) return [{ count: outros }]
      if (sql.includes('lower("email")')) return []
      if (sql.includes('FROM "User"')) return [{ ...ADMIN, mustChangePassword: false, isActive: true }]
      return []
    }) as never)
    return `Bearer ${createToken(ADMIN)}`
  }

  it("não deixa o único ADMIN ativo mudar de perfil", async () => {
    const auth = bancoComOutrosAdmins(0n)
    const res = await request(app).put(`/users/${ADMIN.id}`).set("Authorization", auth).send(edicao)
    expect(res.status).toBe(400)
    expect(res.body.message).toContain("unico Administrador")
    expect(comandos().some((sql) => sql.includes('UPDATE "User"'))).toBe(false)
  })

  it("conta o outro ADMIN pela própria transação, depois da trava", async () => {
    const auth = bancoComOutrosAdmins(0n)
    let contouAntesDaTrava = false
    let travou = false
    eRaw().mockImplementation((async (...call: unknown[]) => {
      if (sqlDe(call).includes("pg_advisory_xact_lock")) travou = true
      return 1
    }) as never)
    const doBanco = qRaw().getMockImplementation() as unknown as (...args: unknown[]) => unknown
    qRaw().mockImplementation(((...call: unknown[]) => {
      if (sqlDe(call).includes("COUNT(*)") && !travou) contouAntesDaTrava = true
      return doBanco(...call)
    }) as never)
    await request(app).put(`/users/${ADMIN.id}`).set("Authorization", auth).send(edicao)
    expect(travou).toBe(true)
    expect(contouAntesDaTrava).toBe(false)
  })

  it("ADMIN que ainda está com senha temporária não conta como segundo", async () => {
    const auth = bancoComOutrosAdmins(0n)
    await request(app).put(`/users/${ADMIN.id}`).set("Authorization", auth).send(edicao)
    expect(qRaw().mock.calls.map((call) => sqlDe(call as unknown[])).join(" ")).toContain('"temporaryPasswordExpiresAt" IS NULL')
  })

  it("permite mudar o perfil quando há outro ADMIN ativo", async () => {
    const auth = bancoComOutrosAdmins(1n)
    const res = await request(app).put(`/users/${ADMIN.id}`).set("Authorization", auth).send(edicao)
    expect(res.status).toBe(200)
  })
})

describe("troca de senha", () => {
  it("não aceita repetir a senha atual", async () => {
    const auth = sessao(ADMIN)
    qRaw().mockResolvedValueOnce([{ passwordHash: HASH }])
    const res = await request(app).post("/auth/change-password").set("Authorization", auth).send({ currentPassword: PASSWORD, newPassword: PASSWORD })
    expect(res.status).toBe(400)
    expect(eRaw()).not.toHaveBeenCalled()
  })
})
