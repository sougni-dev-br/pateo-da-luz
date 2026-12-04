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
    getRoleModulePermissions: vi.fn(async () => ({})),
    attachMenuPermissions: vi.fn(async (user) => user),
    userHasPermission: vi.fn(async () => true),
  }
})

import { prisma } from "../config/database.js"
import { authRouter, userRouter } from "../modules/security/auth.routes.js"
import { createToken, INACTIVITY_TIMEOUT_MS } from "../modules/security/security-utils.js"
import { getEffectiveModulePermissions, getRoleModulePermissions, getUserModuleOverrides } from "../modules/security/menu-permissions.js"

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
  vi.mocked(getEffectiveModulePermissions).mockResolvedValue({} as never)
  vi.mocked(getRoleModulePermissions).mockResolvedValue({} as never)
  vi.mocked(getUserModuleOverrides).mockResolvedValue({} as never)
  vi.mocked(prisma.$transaction).mockImplementation((async (run: (tx: typeof prisma) => unknown) => run(prisma)) as never)
})

const GESTOR = { id: "ges-1", name: "Gestor Teste", email: "gestor@exemplo.local", role: "GESTAO_COMPLETA" as const }
function sessaoDe(user: typeof ADMIN | typeof GESTOR) {
  qRaw().mockResolvedValueOnce([{ ...user, mustChangePassword: false, lastActivityAt: new Date(), sessionCreatedAt: new Date() }])
  return `Bearer ${createToken(user)}`
}
const escritas = () => vi.mocked(prisma.$executeRaw).mock.calls.map((call) => sqlDe(call as unknown[]))

describe("GET /users: situação de acesso", () => {
  it("devolve a sessão em uso e o problema de entrada de cada usuário", async () => {
    const since = new Date("2099-01-01T12:00:00Z")
    const last = new Date("2099-01-01T12:10:00Z")
    const auth = sessao()
    qRaw()
      .mockResolvedValueOnce([linha("u1"), linha("u2")])
      .mockResolvedValueOnce([{ userId: "u1", since, lastActivityAt: last }])
      .mockResolvedValueOnce([{ userId: "u2", wrongPasswords: 5n, blockedTries: 4n, sessionConflicts: 0n, lastAt: last, lastAction: "LOGIN_BLOCKED" }])

    const res = await request(app).get("/users").set("Authorization", auth)

    expect(res.status).toBe(200)
    expect(res.body[0].activeSession).toEqual({ since: since.toISOString(), lastActivityAt: last.toISOString() })
    expect(res.body[0].accessProblem).toBeNull()
    expect(res.body[1].activeSession).toBeNull()
    expect(res.body[1].accessProblem).toEqual({ wrongPasswords: 5, blockedTries: 4, sessionConflicts: 0, lastAt: last.toISOString(), lastKind: "bloqueio" })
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
    expect(sql).toContain(`(s."newValue"->>'lastActivityAt')::timestamp > a."createdAt"`)
  })
})

describe("PATCH /users/:id/password: quem pode definir a senha de quem", () => {
  const pedir = async (doAlvo: object) => {
    vi.mocked(getEffectiveModulePermissions).mockImplementation(async (u: { id: string }) => (u.id === "alvo" ? doAlvo : {}) as never)
    qRaw()
      .mockResolvedValueOnce([{ ...GESTOR, mustChangePassword: false, lastActivityAt: new Date(), sessionCreatedAt: new Date() }])
      .mockResolvedValueOnce([{ id: "alvo", role: "ESTOQUISTA" }])
    return request(app).patch("/users/alvo/password").set("Authorization", `Bearer ${createToken(GESTOR)}`).send({ password: "Senha-Nova-123", mustChangePassword: true })
  }

  it("recusa quando o alvo tem permissão que quem pede não tem", async () => {
    const res = await pedir({ users: { view: true } })
    expect(res.status).toBe(403)
    expect(res.body.message).toContain("definir a senha")
    expect(prisma.$executeRaw).not.toHaveBeenCalled()
  })

  it("aceita quando o alvo não tem nada além", async () => {
    expect((await pedir({})).status).toBe(200)
  })

  it("a própria senha não se troca por aqui, sem informar a atual", async () => {
    const res = await request(app).patch(`/users/${ADMIN.id}/password`).set("Authorization", sessaoDe(ADMIN)).send({ password: "Senha-Nova-123" })
    expect(res.status).toBe(400)
    expect(res.body.message).toContain("senha atual")
    expect(prisma.$executeRaw).not.toHaveBeenCalled()
  })
})

describe("modelo de acesso: quem não é Admin Geral só acrescenta o que tem", () => {
  const comDre = { dre: { view: true } }
  const modeloComDre = () => vi.mocked(getRoleModulePermissions).mockImplementation((async (role: string) => (role === "VISUALIZACAO" ? comDre : {})) as never)
  const criar = (quem: typeof ADMIN | typeof GESTOR) => request(app).post("/users").set("Authorization", sessaoDe(quem))
    .send({ name: "Novo Teste", email: "novo@exemplo.local", password: "Senha-Nova-123", role: "VISUALIZACAO" })
  const trocar = (role: string, previousRole = "ESTOQUISTA") => {
    const auth = sessaoDe(GESTOR)
    qRaw().mockResolvedValueOnce([{ id: "alvo", name: "Alvo", email: "alvo@exemplo.local", role: previousRole, isActive: true }])
    return request(app).put("/users/alvo").set("Authorization", auth).send({ name: "Alvo", email: "alvo@exemplo.local", role })
  }

  it("recusa criar usuário num modelo com permissão que falta a quem cria", async () => {
    modeloComDre()
    expect((await criar(GESTOR)).status).toBe(403)
    expect(prisma.$transaction).not.toHaveBeenCalled()
  })

  it("o Admin Geral cria normalmente", async () => {
    modeloComDre()
    expect((await criar(ADMIN)).status).toBe(201)
  })

  it("recusa trocar o modelo quando a troca dá permissão que falta a quem troca", async () => {
    modeloComDre()
    expect((await trocar("VISUALIZACAO")).status).toBe(403)
    expect(escritas()).toEqual([])
  })

  it("aceita trocar para um modelo que só retira acesso", async () => {
    vi.mocked(getEffectiveModulePermissions).mockImplementation((async (u: { id: string }) => (u.id === "alvo" ? comDre : {})) as never)
    expect((await trocar("ESTOQUISTA", "VISUALIZACAO")).status).toBe(200)
  })

  it("aceita a troca quando as permissões individuais cobrem o que o modelo daria", async () => {
    modeloComDre()
    vi.mocked(getUserModuleOverrides).mockResolvedValue({ dre: { view: false } } as never)
    expect((await trocar("VISUALIZACAO")).status).toBe(200)
  })
})

describe("PATCH /users/:id/status repetido", () => {
  it("não grava nem registra quando o usuário já está assim", async () => {
    const auth = sessaoDe(ADMIN)
    qRaw().mockResolvedValueOnce([{ id: "alvo", role: "ESTOQUISTA", isActive: true }])
    const res = await request(app).patch("/users/alvo/status").set("Authorization", auth).send({ isActive: true })
    expect(res.status).toBe(200)
    expect(prisma.$executeRaw).not.toHaveBeenCalled()
  })
})

describe("POST /auth/logout", () => {
  const sair = async (reason?: string) => {
    qRaw().mockResolvedValueOnce([{ userId: "u1", lastActivityAt: new Date("2099-01-01T12:00:00Z") }])
    await request(app).post("/auth/logout").set("Authorization", "Bearer token-qualquer").send(reason ? { reason } : {})
    const registro = vi.mocked(prisma.$executeRaw).mock.calls.find((call) => sqlDe(call as unknown[]).includes('INSERT INTO "AuditLog"'))
    return JSON.stringify(registro)
  }

  it("saída por inatividade guarda o último uso", async () => {
    expect(await sair("inactivity")).toContain("2099-01-01T12:00:00.000Z")
  })

  it("saída comum não guarda", async () => {
    expect(await sair()).not.toContain("2099-01-01")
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
