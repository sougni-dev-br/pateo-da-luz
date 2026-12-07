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

// Mesma ordem do app.ts: sem o requireMenuAccess a rota negaria todo mundo que não é ADMIN.
const app = express()
app.use(express.json())
app.use(requireMenuAccess)
app.use("/users", userRouter)

const ADMIN = { id: "adm-1", name: "Admin Teste", email: "admin@exemplo.local", role: "ADMIN" }
const GESTOR = { id: "ges-1", name: "Gestor Teste", email: "gestor@exemplo.local", role: "GESTAO_COMPLETA" }

type Acoes = Partial<Record<"view" | "create" | "edit" | "delete" | "approve" | "admin", boolean>>
type Permissoes = Record<string, Acoes>

const VER = { view: true }
const EDITAR = { view: true, edit: true }
const ADMINISTRAR = { view: true, create: true, edit: true, delete: true, approve: true, admin: true }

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
const gravou = () => comandos().some((sql) => sql.includes('INSERT INTO "RoleMenuPermission"'))
const auditou = () => comandos().some((sql) => sql.includes('INSERT INTO "AuditLog"'))

/** Banco de mentira: a sessão de `ator`, o padrão de cada perfil e os ajustes individuais dele. */
function cenario(ator: typeof ADMIN, perfis: Record<string, Permissoes> = {}, individuais: Permissoes = {}) {
  vi.mocked(prisma.$queryRaw).mockImplementation((async (...call: unknown[]) => {
    const sql = sqlDe(call)
    if (sql.includes('"UserSession"')) return [{ ...ator, mustChangePassword: false, lastActivityAt: new Date(), sessionCreatedAt: new Date() }]
    if (sql.includes('FROM "RoleMenuPermission"')) return linhas(perfis[String(call[1])] ?? {})
    if (sql.includes('FROM "UserMenuPermission"')) return linhas(individuais)
    if (sql.includes('FROM "User"')) return [{ role: ator.role }]
    return []
  }) as never)
  return `Bearer ${createToken(ator as never)}`
}

const gravar = (auth: string, perfil: string, permissions: Permissoes) =>
  request(app).put(`/users/roles/${perfil}/menu-permissions`).set("Authorization", auth).send({ permissions })

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(prisma.$queryRaw).mockReset()
  vi.mocked(prisma.$executeRaw).mockResolvedValue(1 as never)
  vi.mocked(prisma.$transaction).mockImplementation((async (run: (tx: typeof prisma) => unknown) => run(prisma)) as never)
})

describe("PUT /users/roles/:role/menu-permissions por quem administra usuários sem ser ADMIN", () => {
  const perfilDoGestor = { users: ADMINISTRAR, products: EDITAR }

  it("não deixa ampliar o próprio perfil", async () => {
    const auth = cenario(GESTOR, { GESTAO_COMPLETA: perfilDoGestor })
    const res = await gravar(auth, "GESTAO_COMPLETA", { ...perfilDoGestor, dre: VER })
    expect(res.status).toBe(403)
    expect(res.body.message).toContain("proprio perfil")
    expect(gravou()).toBe(false)
    expect(auditou()).toBe(false)
  })

  it("não deixa ampliar o próprio perfil nem com permissão que já tem por ajuste individual", async () => {
    const auth = cenario(GESTOR, { GESTAO_COMPLETA: perfilDoGestor }, { dre: VER })
    const res = await gravar(auth, "GESTAO_COMPLETA", { ...perfilDoGestor, dre: VER })
    expect(res.status).toBe(403)
    expect(gravou()).toBe(false)
  })

  it("deixa retirar permissão do próprio perfil", async () => {
    const auth = cenario(GESTOR, { GESTAO_COMPLETA: perfilDoGestor })
    const res = await gravar(auth, "GESTAO_COMPLETA", { users: ADMINISTRAR })
    expect(res.status).toBe(200)
    expect(gravou()).toBe(true)
  })

  it("não deixa alterar o perfil ADMIN", async () => {
    const auth = cenario(GESTOR, { GESTAO_COMPLETA: perfilDoGestor })
    const res = await gravar(auth, "ADMIN", { products: VER })
    expect(res.status).toBe(403)
    expect(res.body.message).toContain("Admin Geral")
    expect(gravou()).toBe(false)
  })

  it("não deixa conceder a outro perfil o que não tem", async () => {
    const auth = cenario(GESTOR, { GESTAO_COMPLETA: perfilDoGestor })
    const res = await gravar(auth, "ESTOQUISTA", { dre: VER })
    expect(res.status).toBe(403)
    expect(res.body.message).toContain("delegar")
    expect(gravou()).toBe(false)
  })

  it("não deixa conceder ação acima da que tem no mesmo módulo", async () => {
    const auth = cenario(GESTOR, { GESTAO_COMPLETA: perfilDoGestor })
    const res = await gravar(auth, "ESTOQUISTA", { products: { view: true, approve: true } })
    expect(res.status).toBe(403)
    expect(gravou()).toBe(false)
  })

  it("deixa conceder a outro perfil o que tem, com o aviso de mudança de acesso em volta", async () => {
    const auth = cenario(GESTOR, { GESTAO_COMPLETA: perfilDoGestor })
    const res = await gravar(auth, "ESTOQUISTA", { products: EDITAR })
    expect(res.status).toBe(200)
    expect(gravou()).toBe(true)
    expect(auditou()).toBe(true)
    expect(observarAcesso).toHaveBeenCalledTimes(1)
  })

  it("vale também o que tem por ajuste individual ao conceder a outro perfil", async () => {
    const auth = cenario(GESTOR, { GESTAO_COMPLETA: perfilDoGestor }, { dre: VER })
    const res = await gravar(auth, "ESTOQUISTA", { dre: VER })
    expect(res.status).toBe(200)
  })

  it("o que o perfil já tinha não conta como concessão", async () => {
    const auth = cenario(GESTOR, { GESTAO_COMPLETA: perfilDoGestor, ESTOQUISTA: { dre: VER } })
    const res = await gravar(auth, "ESTOQUISTA", { dre: VER, products: VER })
    expect(res.status).toBe(200)
    expect(gravou()).toBe(true)
  })

  it("deixa retirar de outro perfil permissão que não tem", async () => {
    const auth = cenario(GESTOR, { GESTAO_COMPLETA: perfilDoGestor, ESTOQUISTA: { dre: VER } })
    const res = await gravar(auth, "ESTOQUISTA", { products: {} })
    expect(res.status).toBe(200)
  })

  it("sem administrar usuários, continua negado", async () => {
    const auth = cenario(GESTOR, { GESTAO_COMPLETA: { users: EDITAR } })
    const res = await gravar(auth, "ESTOQUISTA", { products: {} })
    expect(res.status).toBe(403)
    expect(gravou()).toBe(false)
  })
})

describe("PUT /users/roles/:role/menu-permissions pelo Admin Geral", () => {
  it.each(["GESTAO_COMPLETA", "ESTOQUISTA", "VISUALIZACAO", "ADMIN"])("amplia o perfil %s", async (perfil) => {
    const auth = cenario(ADMIN)
    const res = await gravar(auth, perfil, { dre: ADMINISTRAR })
    expect(res.status).toBe(200)
    expect(gravou()).toBe(true)
    expect(observarAcesso).toHaveBeenCalledTimes(1)
  })

  it("perfil inexistente retorna 400", async () => {
    const auth = cenario(ADMIN)
    const res = await gravar(auth, "OUTRO", {})
    expect(res.status).toBe(400)
    expect(gravou()).toBe(false)
  })
})

describe("PUT /users/roles/:role/menu-permissions com alteração simultânea", () => {
  const perfilDoGestor = { users: ADMINISTRAR, products: EDITAR }

  /** A outra gravação termina enquanto o pedido espera a trava: só depois dela o estado vale. */
  function concorrer(mudar: () => void) {
    vi.mocked(observarAcesso).mockImplementationOnce((async (_tx: unknown, _opcoes: unknown, alterar: () => Promise<unknown>) => {
      mudar()
      return alterar()
    }) as never)
  }

  it("recusa o envio antigo que devolveria ao próprio perfil uma permissão recém-retirada", async () => {
    const perfis: Record<string, Permissoes> = { GESTAO_COMPLETA: { ...perfilDoGestor, dre: VER } }
    const auth = cenario(GESTOR, perfis)
    concorrer(() => { perfis.GESTAO_COMPLETA = perfilDoGestor })
    const res = await gravar(auth, "GESTAO_COMPLETA", { ...perfilDoGestor, dre: VER })
    expect(res.status).toBe(403)
    expect(res.body.message).toContain("proprio perfil")
    expect(gravou()).toBe(false)
    expect(auditou()).toBe(false)
  })

  it("recusa o envio antigo que devolveria a outro perfil o que quem envia não tem", async () => {
    const perfis: Record<string, Permissoes> = { GESTAO_COMPLETA: perfilDoGestor, ESTOQUISTA: { dre: VER } }
    const auth = cenario(GESTOR, perfis)
    concorrer(() => { perfis.ESTOQUISTA = {} })
    const res = await gravar(auth, "ESTOQUISTA", { dre: VER })
    expect(res.status).toBe(403)
    expect(res.body.message).toContain("delegar")
    expect(gravou()).toBe(false)
  })

  it("confere o acesso de quem envia como está depois da trava", async () => {
    const perfis: Record<string, Permissoes> = { GESTAO_COMPLETA: perfilDoGestor }
    const auth = cenario(GESTOR, perfis)
    concorrer(() => { perfis.GESTAO_COMPLETA = { users: ADMINISTRAR } })
    const res = await gravar(auth, "ESTOQUISTA", { products: EDITAR })
    expect(res.status).toBe(403)
    expect(gravou()).toBe(false)
  })

  it("lê e confere pela própria transação, sem pedir outra conexão", async () => {
    const auth = cenario(GESTOR, { GESTAO_COMPLETA: perfilDoGestor })
    const doBanco = vi.mocked(prisma.$queryRaw).getMockImplementation()!
    let aberta = false
    let porFora = 0
    vi.mocked(prisma.$queryRaw).mockImplementation(((...call: unknown[]) => {
      if (aberta) porFora += 1
      return (doBanco as (...args: unknown[]) => unknown)(...call)
    }) as never)
    const tx = { $queryRaw: vi.fn(doBanco as never), $executeRaw: prisma.$executeRaw }
    vi.mocked(prisma.$transaction).mockImplementationOnce((async (run: (t: unknown) => unknown) => {
      aberta = true
      try { return await run(tx) } finally { aberta = false }
    }) as never)
    const res = await gravar(auth, "ESTOQUISTA", { products: EDITAR })
    expect(res.status).toBe(200)
    expect(porFora).toBe(0)
    expect(tx.$queryRaw).toHaveBeenCalled()
  })

  it("registra como anterior o estado lido depois da trava", async () => {
    const perfis: Record<string, Permissoes> = { ESTOQUISTA: { dre: VER } }
    const auth = cenario(ADMIN, perfis)
    concorrer(() => { perfis.ESTOQUISTA = {} })
    const res = await gravar(auth, "ESTOQUISTA", { products: {} })
    expect(res.status).toBe(200)
    const auditoria = vi.mocked(prisma.$executeRaw).mock.calls.find((call) => sqlDe(call as unknown[]).includes('INSERT INTO "AuditLog"')) as unknown[]
    const anterior = auditoria.slice(1).find((valor) => typeof valor === "string" && valor.startsWith("{\"")) as string
    expect(JSON.parse(anterior).dre.view).toBe(false)
  })
})

describe("PUT /users/roles/:role/menu-permissions sem a lista de permissões", () => {
  it.each([
    ["corpo vazio", {}],
    ["nulo", { permissions: null }],
    ["lista", { permissions: [] }],
    ["texto", { permissions: "tudo" }],
    ["número", { permissions: 0 }],
    ["objeto vazio", { permissions: {} }],
    ["só módulo desconhecido", { permissions: { modulo_que_nao_existe: { view: true } } }],
  ])("responde 400 e não grava: %s", async (_caso, corpo) => {
    const auth = cenario(ADMIN, { ESTOQUISTA: { dre: VER } })
    const res = await request(app).put("/users/roles/ESTOQUISTA/menu-permissions").set("Authorization", auth).send(corpo)
    expect(res.status).toBe(400)
    expect(gravou()).toBe(false)
    expect(auditou()).toBe(false)
  })

  it("responde 400 sem corpo algum", async () => {
    const auth = cenario(ADMIN)
    const res = await request(app).put("/users/roles/ESTOQUISTA/menu-permissions").set("Authorization", auth)
    expect(res.status).toBe(400)
    expect(gravou()).toBe(false)
  })
})
