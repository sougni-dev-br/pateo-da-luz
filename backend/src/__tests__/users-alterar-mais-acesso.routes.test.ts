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

const ADMINISTRAR = { menuId: "users", accessLevel: "FULL", canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canAdmin: true }
const VER_DRE = { menuId: "dre", accessLevel: "VIEW", canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAdmin: false }

/** Quem envia administra usuários; o alvo (ESTOQUISTA) tem, pelo modelo, o que quem envia não tem. */
function cenario(temporaria = false, alvoAcesso: unknown[] = [VER_DRE]) {
  const ator = pessoa("ator-1", "GESTAO_COMPLETA")
  const alvo = { ...pessoa("alvo-1", "ESTOQUISTA"), mustChangePassword: temporaria }
  vi.mocked(prisma.$queryRaw).mockImplementation((async (...call: unknown[]) => {
    const sql = sqlDe(call)
    if (sql.includes('"UserSession"')) return [{ ...ator, lastActivityAt: new Date(), sessionCreatedAt: new Date() }]
    if (sql.includes('FROM "RoleMenuPermission"')) return call[1] === "GESTAO_COMPLETA" ? [ADMINISTRAR] : call[1] === "ESTOQUISTA" ? alvoAcesso : []
    if (sql.includes('FROM "UserMenuPermission"')) return []
    if (sql.includes("COUNT(*)")) return [{ count: BigInt(1) }]
    if (sql.includes('lower("email")')) return []
    if (sql.includes('FROM "User"')) return [call[1] === alvo.id ? { ...alvo } : { ...ator }]
    return []
  }) as never)
  vi.mocked(prisma.$transaction).mockImplementation((async (run: (t: unknown) => unknown) => run(prisma)) as never)
  return { auth: `Bearer ${createToken({ ...ator } as never)}`, alvo }
}

const editar = (auth: string, alvo: Pessoa, corpo: Record<string, unknown>) =>
  request(app).put(`/users/${alvo.id}`).set("Authorization", auth).send({ name: alvo.name, email: alvo.email, role: alvo.role, mustChangePassword: false, ...corpo })
const status = (auth: string, alvo: Pessoa, isActive: boolean) =>
  request(app).patch(`/users/${alvo.id}/status`).set("Authorization", auth).send({ isActive })

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(prisma.$queryRaw).mockReset()
  vi.mocked(prisma.$executeRaw).mockResolvedValue(1 as never)
  vi.mocked(prisma.$transaction).mockReset()
})

describe("alterar quem tem mais acesso do que quem envia", () => {
  it("PUT: recusa trocar o e-mail", async () => {
    const c = cenario()
    const res = await editar(c.auth, c.alvo, { email: "novo@exemplo.local" })
    expect(res.status).toBe(403)
    expect(gravouUsuario()).toBe(false)
  })

  it("PATCH status: recusa inativar", async () => {
    const c = cenario()
    const res = await status(c.auth, c.alvo, false)
    expect(res.status).toBe(403)
    expect(res.body.message).toContain("inativar")
    expect(gravouUsuario()).toBe(false)
  })

  it("PUT: recusa inativar", async () => {
    const c = cenario()
    const res = await editar(c.auth, c.alvo, { isActive: false })
    expect(res.status).toBe(403)
    expect(gravouUsuario()).toBe(false)
  })

  it("PUT: editar só o nome, sem mexer em e-mail nem situação, continua valendo", async () => {
    const c = cenario()
    const res = await editar(c.auth, c.alvo, { name: "Outro Nome" })
    expect(res.status).toBe(200)
  })

  it("alvo sem acesso além do de quem envia: e-mail e inativação valem", async () => {
    const c = cenario(false, [])
    expect((await status(c.auth, c.alvo, false)).status).toBe(200)
    expect((await editar(c.auth, c.alvo, { email: "novo@exemplo.local" })).status).toBe(200)
  })
})
