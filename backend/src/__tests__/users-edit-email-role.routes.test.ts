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

vi.mock("../modules/avisos/gatilhos.service.js", () => ({
  OPCOES_DA_TRANSACAO: {},
  idsAtivosDoPerfil: vi.fn(async () => []),
  observarAcesso: vi.fn(async (_tx: unknown, _opcoes: unknown, alterar: () => Promise<unknown>) => alterar()),
}))

import { prisma } from "../config/database.js"
import { observarAcesso } from "../modules/avisos/gatilhos.service.js"
import { requireMenuAccess } from "../modules/security/menu-permissions.js"
import { userRouter } from "../modules/security/auth.routes.js"
import { createToken } from "../modules/security/security-utils.js"

const app = express()
app.use(express.json())
app.use(requireMenuAccess)
app.use("/users", userRouter)

type Pessoa = { id: string; name: string; email: string; role: string; isActive: boolean; mustChangePassword: boolean }
const pessoa = (id: string, role: string): Pessoa => ({ id, name: `Teste ${id}`, email: `${id}@exemplo.local`, role, isActive: true, mustChangePassword: false })

const sqlDe = (call: unknown[]) => (call[0] as string[]).join("?")
const execucoes = () => vi.mocked(prisma.$executeRaw).mock.calls as unknown as unknown[][]
const gravouUsuario = () => execucoes().some((call) => sqlDe(call).includes('UPDATE "User"'))
const valorGravado = () => (execucoes().find((call) => sqlDe(call).includes('UPDATE "User"')) as unknown[]).slice(1)

/** Banco de mentira: `emailEmUso` é quem já tem o e-mail pedido quando a consulta roda. */
function cenario(estado: { emailEmUso: string | null } = { emailEmUso: null }) {
  const ator = pessoa("ator-1", "ADMIN")
  const outroAdmin = pessoa("adm-2", "ADMIN")
  const alvo = pessoa("alvo-1", "ESTOQUISTA")
  const dentro: string[] = []
  let aberta = false
  vi.mocked(prisma.$queryRaw).mockImplementation((async (...call: unknown[]) => {
    const sql = sqlDe(call)
    if (aberta) dentro.push(sql)
    if (sql.includes('"UserSession"')) return [{ ...ator, lastActivityAt: new Date(), sessionCreatedAt: new Date() }]
    if (sql.includes('FROM "RoleMenuPermission"') || sql.includes('FROM "UserMenuPermission"')) return []
    if (sql.includes("COUNT(*)")) return [{ count: BigInt(1) }]
    if (sql.includes('lower("email")')) return estado.emailEmUso ? [{ id: estado.emailEmUso }] : []
    if (sql.includes('FROM "User"')) return [call[1] === alvo.id ? { ...alvo } : { ...ator }]
    return []
  }) as never)
  vi.mocked(prisma.$transaction).mockImplementation((async (run: (t: unknown) => unknown) => {
    aberta = true
    try { return await run(prisma) } finally { aberta = false }
  }) as never)
  const auth = `Bearer ${createToken({ ...ator } as never)}`
  return { auth, alvo, outroAdmin, dentro }
}

const editar = (auth: string, alvo: Pessoa, corpo: Record<string, unknown>) =>
  request(app).put(`/users/${alvo.id}`).set("Authorization", auth).send({ name: alvo.name, mustChangePassword: false, ...corpo })

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(prisma.$queryRaw).mockReset()
  vi.mocked(prisma.$executeRaw).mockResolvedValue(1 as never)
  vi.mocked(prisma.$transaction).mockReset()
})

describe("PUT /users/:id sem perfil no pedido", () => {
  it("mantém o perfil atual em vez de rebaixar para VISUALIZACAO", async () => {
    const c = cenario()
    const res = await editar(c.auth, c.alvo, { email: c.alvo.email })
    expect(res.status).toBe(200)
    expect(res.body.role).toBe("ESTOQUISTA")
    expect(valorGravado()).toContain("ESTOQUISTA")
    expect(valorGravado()).not.toContain("VISUALIZACAO")
  })

  it("com perfil informado, grava o informado", async () => {
    const c = cenario()
    const res = await editar(c.auth, c.alvo, { email: c.alvo.email, role: "GESTAO_COMPLETA" })
    expect(res.status).toBe(200)
    expect(valorGravado()).toContain("GESTAO_COMPLETA")
  })

  it("perfil inválido continua dando 400", async () => {
    const c = cenario()
    const res = await editar(c.auth, c.alvo, { email: c.alvo.email, role: "QUALQUER" })
    expect(res.status).toBe(400)
    expect(gravouUsuario()).toBe(false)
  })
})

describe("PUT /users/:id com e-mail duplicado", () => {
  it("confere o e-mail dentro da transação e recusa se já está em uso", async () => {
    const c = cenario({ emailEmUso: "outro-1" })
    const res = await editar(c.auth, c.alvo, { email: "novo@exemplo.local" })
    expect(res.status).toBe(400)
    expect(res.body.message).toContain("email")
    expect(gravouUsuario()).toBe(false)
    expect(c.dentro.some((sql) => sql.includes('lower("email")'))).toBe(true)
  })

  it("recusa quando o e-mail é tomado durante a espera pela trava", async () => {
    const estado = { emailEmUso: null as string | null }
    const c = cenario(estado)
    vi.mocked(observarAcesso).mockImplementationOnce((async (_tx: unknown, _o: unknown, alterar: () => Promise<unknown>) => {
      estado.emailEmUso = "outro-1"
      return alterar()
    }) as never)
    const res = await editar(c.auth, c.alvo, { email: "novo@exemplo.local" })
    expect(res.status).toBe(400)
    expect(gravouUsuario()).toBe(false)
  })

  it("traduz a violação do índice único para a mesma recusa", async () => {
    const c = cenario()
    vi.mocked(prisma.$executeRaw).mockImplementation((async (...call: unknown[]) => {
      if (sqlDe(call).includes('UPDATE "User"')) throw Object.assign(new Error("x"), { code: "P2010", meta: { code: "23505" } })
      return 1
    }) as never)
    const res = await editar(c.auth, c.alvo, { email: "novo@exemplo.local" })
    expect(res.status).toBe(400)
    expect(res.body.message).toContain("email")
  })

  it("e-mail igual ao atual não consulta duplicidade", async () => {
    const c = cenario()
    const res = await editar(c.auth, c.alvo, { email: c.alvo.email.toUpperCase() })
    expect(res.status).toBe(200)
    expect(c.dentro.some((sql) => sql.includes('lower("email")'))).toBe(false)
  })
})
