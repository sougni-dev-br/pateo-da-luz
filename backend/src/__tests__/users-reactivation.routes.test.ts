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

const ADMIN = { id: "adm-1", name: "Admin Teste", email: "admin@exemplo.local", role: "ADMIN" }
const GESTOR = { id: "ges-1", name: "Gestor Teste", email: "gestor@exemplo.local", role: "GESTAO_COMPLETA" }

type Acoes = Partial<Record<"view" | "create" | "edit" | "delete" | "approve" | "admin", boolean>>
type Permissoes = Record<string, Acoes>

const VER = { view: true }
const ADMINISTRAR = { view: true, create: true, edit: true, delete: true, approve: true, admin: true }
const PERFIS: Record<string, Permissoes> = {
  GESTAO_COMPLETA: { users: ADMINISTRAR, products: VER },
  ESTOQUISTA: { products: VER },
  VISUALIZACAO: {},
}

const linhas = (permissoes: Permissoes) => Object.entries(permissoes).map(([menuId, p]) => ({
  menuId,
  accessLevel: "NONE",
  canView: Boolean(p.view),
  canCreate: Boolean(p.create),
  canEdit: Boolean(p.edit),
  canDelete: Boolean(p.delete),
  canApprove: Boolean(p.approve),
  canAdmin: Boolean(p.admin),
}))

const sqlDe = (call: unknown[]) => (call[0] as string[]).join("?")
const comandos = () => vi.mocked(prisma.$executeRaw).mock.calls.map((call) => sqlDe(call as unknown[]))
const alterou = () => comandos().some((sql) => sql.includes('UPDATE "User"'))
const auditou = () => comandos().some((sql) => sql.includes('INSERT INTO "AuditLog"'))

type Alvo = { id: string; name: string; email: string; role: string; isActive: boolean; mustChangePassword: boolean }
const alvo = (extra: Partial<Alvo> = {}): Alvo => ({ id: "alv-1", name: "Alvo Teste", email: "alvo@exemplo.local", role: "ESTOQUISTA", isActive: false, mustChangePassword: false, ...extra })

/** Banco de mentira: a sessão de `ator`, o usuário alvo, o padrão dos perfis e os ajustes do alvo. */
function cenario(ator: typeof ADMIN, pessoa: Alvo, ajustesDoAlvo: Permissoes = {}) {
  vi.mocked(prisma.$queryRaw).mockImplementation((async (...call: unknown[]) => {
    const sql = sqlDe(call)
    if (sql.includes('"UserSession"')) return [{ ...ator, mustChangePassword: false, lastActivityAt: new Date(), sessionCreatedAt: new Date() }]
    if (sql.includes('FROM "RoleMenuPermission"')) return linhas(PERFIS[String(call[1])] ?? {})
    if (sql.includes('FROM "UserMenuPermission"')) return call[1] === pessoa.id ? linhas(ajustesDoAlvo) : []
    if (sql.includes('FROM "User"') && call[1] === ator.id) return [{ role: ator.role }]
    if (sql.includes('FROM "User"') && !sql.includes('lower("email")')) return [{ ...pessoa }]
    return []
  }) as never)
  return `Bearer ${createToken(ator as never)}`
}

const mudarStatus = (auth: string, pessoa: Alvo, isActive: boolean) =>
  request(app).patch(`/users/${pessoa.id}/status`).set("Authorization", auth).send({ isActive })

const editar = (auth: string, pessoa: Alvo, mudancas: Record<string, unknown> = {}) =>
  request(app).put(`/users/${pessoa.id}`).set("Authorization", auth)
    .send({ name: pessoa.name, email: pessoa.email, role: pessoa.role, mustChangePassword: false, ...mudancas })

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(prisma.$queryRaw).mockReset()
  vi.mocked(prisma.$executeRaw).mockResolvedValue(1 as never)
  vi.mocked(prisma.$transaction).mockImplementation((async (run: (tx: typeof prisma) => unknown) => run(prisma)) as never)
})

const CAMINHOS = [
  ["PATCH /users/:id/status", (auth: string, pessoa: Alvo) => mudarStatus(auth, pessoa, true)],
  ["PUT /users/:id", (auth: string, pessoa: Alvo) => editar(auth, pessoa, { isActive: true })],
] as const

describe.each(CAMINHOS)("reativação por %s", (_rota, reativar) => {
  it("quem não é Admin Geral não reativa quem tem mais acesso", async () => {
    const pessoa = alvo()
    const res = await reativar(cenario(GESTOR, pessoa, { dre: VER }), pessoa)
    expect(res.status).toBe(403)
    expect(res.body.message).toContain("reativar")
    expect(alterou()).toBe(false)
    expect(auditou()).toBe(false)
  })

  it("quem não é Admin Geral reativa quem tem acesso dentro do seu", async () => {
    const pessoa = alvo()
    const res = await reativar(cenario(GESTOR, pessoa), pessoa)
    expect(res.status).toBe(200)
    expect(alterou()).toBe(true)
    expect(auditou()).toBe(true)
  })

  it("o Admin Geral reativa qualquer um", async () => {
    const pessoa = alvo()
    const res = await reativar(cenario(ADMIN, pessoa, { dre: ADMINISTRAR }), pessoa)
    expect(res.status).toBe(200)
    expect(alterou()).toBe(true)
  })
})

describe("o que não é reativação continua como antes", () => {
  it("inativar quem tem mais acesso não passa pela regra de delegação", async () => {
    const pessoa = alvo({ isActive: true })
    const res = await mudarStatus(cenario(GESTOR, pessoa, { dre: VER }), pessoa, false)
    expect(res.status).toBe(200)
  })

  it("repetir a ativação de quem já está ativo não muda nada", async () => {
    const pessoa = alvo({ isActive: true })
    const res = await mudarStatus(cenario(GESTOR, pessoa, { dre: VER }), pessoa, true)
    expect(res.status).toBe(200)
    expect(alterou()).toBe(false)
  })

  it("editar usuário ativo com mais acesso continua permitido", async () => {
    const pessoa = alvo({ isActive: true })
    const res = await editar(cenario(GESTOR, pessoa, { dre: VER }), pessoa, { isActive: true })
    expect(res.status).toBe(200)
  })

  it("editar inativo sem reativar continua permitido", async () => {
    const pessoa = alvo()
    const res = await editar(cenario(GESTOR, pessoa, { dre: VER }), pessoa)
    expect(res.status).toBe(200)
  })
})

/** A outra gravação termina enquanto o pedido espera a trava. */
function concorrer(mudar: () => void) {
  vi.mocked(observarAcesso).mockImplementationOnce((async (_tx: unknown, _opcoes: unknown, alterar: () => Promise<unknown>) => {
    mudar()
    return alterar()
  }) as never)
}

const acoesAuditadas = () => vi.mocked(prisma.$executeRaw).mock.calls
  .filter((call) => sqlDe(call as unknown[]).includes('INSERT INTO "AuditLog"'))
  .map((call) => (call as unknown[])[3])

describe("PATCH /users/:id/status reativando", () => {
  it("confere o acesso do alvo como está depois da trava", async () => {
    const pessoa = alvo()
    const ajustes: Permissoes = {}
    const auth = cenario(GESTOR, pessoa, ajustes)
    concorrer(() => { ajustes.dre = VER })
    const res = await mudarStatus(auth, pessoa, true)
    expect(res.status).toBe(403)
    expect(alterou()).toBe(false)
    expect(auditou()).toBe(false)
  })
})

describe("PUT /users/:id reativando", () => {
  it("registra a reativação quando o alvo foi inativado enquanto o pedido esperava a trava", async () => {
    const pessoa = alvo({ isActive: true })
    const auth = cenario(ADMIN, pessoa)
    concorrer(() => { pessoa.isActive = false })
    const res = await editar(auth, pessoa, { isActive: true })
    expect(res.status).toBe(200)
    expect(acoesAuditadas()).toContain("REACTIVATE")
  })

  it("vale o acesso que o alvo passa a ter quando o perfil muda junto", async () => {
    const pessoa = alvo({ role: "GESTAO_COMPLETA" })
    const res = await editar(cenario(GESTOR, pessoa), pessoa, { role: "VISUALIZACAO", isActive: true })
    expect(res.status).toBe(200)
  })

  it("recusa o formulário antigo quando o alvo foi inativado enquanto ele esperava a trava", async () => {
    const pessoa = alvo({ isActive: true })
    const auth = cenario(GESTOR, pessoa, { dre: VER })
    concorrer(() => { pessoa.isActive = false })
    const res = await editar(auth, pessoa, { isActive: true })
    expect(res.status).toBe(403)
    expect(alterou()).toBe(false)
    expect(auditou()).toBe(false)
  })
})
