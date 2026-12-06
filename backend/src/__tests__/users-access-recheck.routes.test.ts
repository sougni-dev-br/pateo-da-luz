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

type Acoes = Partial<Record<"view" | "create" | "edit" | "delete" | "approve" | "admin", boolean>>
type Permissoes = Record<string, Acoes>
type Pessoa = { id: string; name: string; email: string; role: string; isActive: boolean; mustChangePassword: boolean }

const VER = { view: true }
const EDITAR = { view: true, edit: true }
/** Retira tudo de um módulo conhecido: nada é concedido. */
const RETIRAR = { products: {} }
const ADMINISTRAR = { view: true, create: true, edit: true, delete: true, approve: true, admin: true }

const pessoa = (id: string, role: string): Pessoa => ({ id, name: `Teste ${id}`, email: `${id}@exemplo.local`, role, isActive: true, mustChangePassword: false })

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
const execucoes = () => vi.mocked(prisma.$executeRaw).mock.calls as unknown as unknown[][]
const executou = (trecho: string) => execucoes().some((call) => sqlDe(call).includes(trecho))
const gravouAjustes = () => executou('DELETE FROM "UserMenuPermission"') || executou('INSERT INTO "UserMenuPermission"')
const gravouPerfil = () => executou('INSERT INTO "RoleMenuPermission"')
const alterouUsuario = () => executou('UPDATE "User"')
const auditou = () => executou('INSERT INTO "AuditLog"')
/** Primeiro valor em JSON gravado na auditoria: o estado anterior. */
const anteriorAuditado = () => {
  const auditoria = execucoes().find((call) => sqlDe(call).includes('INSERT INTO "AuditLog"')) as unknown[]
  return JSON.parse(auditoria.slice(1).find((valor) => typeof valor === "string" && valor.startsWith("{")) as string)
}

/** Banco de mentira, mutável: o que o teste muda aqui é o que a próxima consulta enxerga. */
function cenario(atorRole: "ADMIN" | "GESTAO_COMPLETA" = "GESTAO_COMPLETA") {
  const ator = pessoa("ator-1", atorRole)
  const alvo = pessoa("alvo-1", "ESTOQUISTA")
  const perfis: Record<string, Permissoes> = {
    GESTAO_COMPLETA: { users: ADMINISTRAR, products: EDITAR },
    ESTOQUISTA: { products: VER },
    VISUALIZACAO: {},
  }
  const ajustes: Record<string, Permissoes> = { [ator.id]: {}, [alvo.id]: {} }
  const pessoas = [ator, alvo]
  vi.mocked(prisma.$queryRaw).mockImplementation((async (...call: unknown[]) => {
    const sql = sqlDe(call)
    if (sql.includes('"UserSession"')) return [{ ...ator, mustChangePassword: false, lastActivityAt: new Date(), sessionCreatedAt: new Date() }]
    if (sql.includes('FROM "RoleMenuPermission"')) return linhas(perfis[String(call[1])] ?? {})
    if (sql.includes('FROM "UserMenuPermission"')) return linhas(ajustes[String(call[1])] ?? {})
    if (sql.includes("COUNT(*)")) return [{ count: 1n }]
    if (sql.includes('lower("email")')) return []
    if (sql.includes('FROM "User"')) {
      const achada = pessoas.find((item) => item.id === call[1])
      if (!achada || (sql.includes('"isActive" = true') && !achada.isActive)) return []
      return [{ ...achada }]
    }
    return []
  }) as never)
  const original = { ator: atorRole, alvo: { ...alvo } }
  const auth = `Bearer ${createToken({ ...ator, role: original.ator } as never)}`
  return { auth, ator, alvo, perfis, ajustes, formulario: original.alvo }
}

/** A outra gravação termina enquanto o pedido espera a trava: só depois dela o estado vale. */
function concorrer(mudar: () => void) {
  vi.mocked(observarAcesso).mockImplementationOnce((async (_tx: unknown, _opcoes: unknown, alterar: () => Promise<unknown>) => {
    mudar()
    return alterar()
  }) as never)
}

/** Conta as consultas feitas fora da transação enquanto ela está aberta. */
function vigiarTransacao() {
  const doBanco = vi.mocked(prisma.$queryRaw).getMockImplementation() as unknown as (...args: unknown[]) => unknown
  const contagem = { porFora: 0 }
  let aberta = false
  vi.mocked(prisma.$queryRaw).mockImplementation(((...call: unknown[]) => {
    if (aberta) contagem.porFora += 1
    return doBanco(...call)
  }) as never)
  const tx = { $queryRaw: vi.fn(doBanco), $executeRaw: prisma.$executeRaw }
  vi.mocked(prisma.$transaction).mockImplementationOnce((async (run: (t: unknown) => unknown) => {
    aberta = true
    try { return await run(tx) } finally { aberta = false }
  }) as never)
  return { tx, contagem }
}

const ajustar = (auth: string, id: string, corpo?: object) => {
  const pedido = request(app).put(`/users/${id}/menu-permissions`).set("Authorization", auth)
  return corpo === undefined ? pedido : pedido.send(corpo)
}
const gravarPerfil = (auth: string, perfil: string, permissions: Permissoes) =>
  request(app).put(`/users/roles/${perfil}/menu-permissions`).set("Authorization", auth).send({ permissions })
const editar = (auth: string, formulario: Pessoa, mudancas: Record<string, unknown> = {}) =>
  request(app).put(`/users/${formulario.id}`).set("Authorization", auth)
    .send({ name: formulario.name, email: formulario.email, role: formulario.role, mustChangePassword: false, ...mudancas })

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(prisma.$queryRaw).mockReset()
  vi.mocked(prisma.$executeRaw).mockResolvedValue(1 as never)
  vi.mocked(prisma.$transaction).mockReset()
  vi.mocked(prisma.$transaction).mockImplementation((async (run: (tx: typeof prisma) => unknown) => run(prisma)) as never)
})

describe("PUT /users/:id/menu-permissions sem o objeto de permissões", () => {
  it.each([
    ["corpo vazio", {}],
    ["nulo", { permissions: null }],
    ["lista", { permissions: [] }],
    ["texto", { permissions: "tudo" }],
    ["número", { permissions: 0 }],
    ["objeto vazio", { permissions: {} }],
    ["só módulo desconhecido", { permissions: { modulo_que_nao_existe: { view: true } } }],
    ["sem corpo algum", undefined],
  ])("responde 400 e não grava: %s", async (_caso, corpo) => {
    const { auth, alvo } = cenario("ADMIN")
    const res = await ajustar(auth, alvo.id, corpo)
    expect(res.status).toBe(400)
    expect(gravouAjustes()).toBe(false)
    expect(auditou()).toBe(false)
  })

  it("com o objeto, grava", async () => {
    const { auth, alvo } = cenario()
    const res = await ajustar(auth, alvo.id, { permissions: { products: VER } })
    expect(res.status).toBe(200)
    expect(gravouAjustes()).toBe(true)
    expect(auditou()).toBe(true)
  })
})

describe("PUT /users/:id/menu-permissions com alteração simultânea", () => {
  it("confere o acesso de quem envia como está depois da trava", async () => {
    const { auth, alvo, perfis } = cenario()
    concorrer(() => { perfis.GESTAO_COMPLETA = { users: ADMINISTRAR } })
    const res = await ajustar(auth, alvo.id, { permissions: { products: EDITAR } })
    expect(res.status).toBe(403)
    expect(res.body.message).toContain("delegar")
    expect(gravouAjustes()).toBe(false)
    expect(auditou()).toBe(false)
  })

  it("recusa quando o alvo vira ADMIN durante a espera", async () => {
    const { auth, alvo } = cenario()
    concorrer(() => { alvo.role = "ADMIN" })
    const res = await ajustar(auth, alvo.id, { permissions: RETIRAR })
    expect(res.status).toBe(403)
    expect(res.body.message).toContain("ADMIN")
    expect(gravouAjustes()).toBe(false)
  })

  it("recusa os próprios ajustes de quem deixou de ser ADMIN durante a espera", async () => {
    const { auth, ator, perfis } = cenario("ADMIN")
    concorrer(() => { ator.role = "GESTAO_COMPLETA" })
    const res = await ajustar(auth, ator.id, { permissions: perfis.GESTAO_COMPLETA })
    expect(res.status).toBe(403)
    expect(res.body.message).toContain("proprias permissoes")
    expect(gravouAjustes()).toBe(false)
  })

  it("registra como anterior o estado lido depois da trava", async () => {
    const { auth, alvo, ajustes } = cenario("ADMIN")
    ajustes[alvo.id] = { dre: VER }
    concorrer(() => { ajustes[alvo.id] = {} })
    const res = await ajustar(auth, alvo.id, { permissions: RETIRAR })
    expect(res.status).toBe(200)
    expect(anteriorAuditado()).toEqual({})
  })

  it("lê e confere pela própria transação", async () => {
    const { auth, alvo } = cenario()
    const { tx, contagem } = vigiarTransacao()
    let porForaAoFechar = -1
    vi.mocked(observarAcesso).mockImplementationOnce((async (_tx: unknown, _opcoes: unknown, alterar: () => Promise<unknown>) => {
      const resultado = await alterar()
      porForaAoFechar = contagem.porFora
      return resultado
    }) as never)
    const res = await ajustar(auth, alvo.id, { permissions: { products: VER } })
    expect(res.status).toBe(200)
    expect(porForaAoFechar).toBe(0)
    expect(tx.$queryRaw).toHaveBeenCalled()
  })
})

describe("PUT /users/:id trocando o perfil com alteração simultânea", () => {
  it("confere o ganho contra o acesso que o alvo tem depois da trava", async () => {
    const { auth, formulario, ajustes, perfis, alvo } = cenario()
    perfis.VISUALIZACAO = { dre: VER }
    ajustes[alvo.id] = {}
    perfis.ESTOQUISTA = { dre: VER }
    concorrer(() => { perfis.ESTOQUISTA = {} })
    const res = await editar(auth, formulario, { role: "VISUALIZACAO" })
    expect(res.status).toBe(403)
    expect(res.body.message).toContain("delegar")
    expect(alterouUsuario()).toBe(false)
    expect(auditou()).toBe(false)
  })

  it("trata como troca o formulário antigo quando o perfil mudou durante a espera", async () => {
    const { auth, formulario, perfis, alvo } = cenario()
    perfis.ESTOQUISTA = { dre: VER }
    concorrer(() => { alvo.role = "VISUALIZACAO" })
    const res = await editar(auth, formulario)
    expect(res.status).toBe(403)
    expect(alterouUsuario()).toBe(false)
  })

  it("recusa quando o alvo vira ADMIN durante a espera", async () => {
    const { auth, formulario, alvo } = cenario()
    concorrer(() => { alvo.role = "ADMIN" })
    const res = await editar(auth, formulario)
    expect(res.status).toBe(403)
    expect(res.body.message).toContain("ADMIN")
    expect(alterouUsuario()).toBe(false)
  })

  it("registra como anterior o estado lido depois da trava", async () => {
    const { auth, formulario, alvo } = cenario("ADMIN")
    concorrer(() => { alvo.role = "VISUALIZACAO" })
    const res = await editar(auth, formulario, { role: "GESTAO_COMPLETA" })
    expect(res.status).toBe(200)
    expect(anteriorAuditado().role).toBe("VISUALIZACAO")
  })

  it("troca o perfil quando o ganho cabe no acesso de quem envia", async () => {
    const { auth, formulario } = cenario()
    const { contagem } = vigiarTransacao()
    let porForaAoFechar = -1
    vi.mocked(observarAcesso).mockImplementationOnce((async (_tx: unknown, _opcoes: unknown, alterar: () => Promise<unknown>) => {
      const resultado = await alterar()
      porForaAoFechar = contagem.porFora
      return resultado
    }) as never)
    const res = await editar(auth, formulario, { role: "VISUALIZACAO" })
    expect(res.status).toBe(200)
    expect(alterouUsuario()).toBe(true)
    expect(porForaAoFechar).toBe(0)
  })
})

type Cena = ReturnType<typeof cenario>

// Só retiradas: nada é concedido, então quem barra é o direito de administrar usuários.
const ROTAS = [
  ["PUT /users/roles/:role/menu-permissions", (c: Cena) => gravarPerfil(c.auth, "ESTOQUISTA", RETIRAR), gravouPerfil],
  ["PUT /users/:id/menu-permissions", (c: Cena) => ajustar(c.auth, c.alvo.id, { permissions: RETIRAR }), gravouAjustes],
  ["PUT /users/:id", (c: Cena) => editar(c.auth, c.formulario, { role: "VISUALIZACAO" }), alterouUsuario],
] as const

describe.each(ROTAS)("quem envia é reconferido depois da trava em %s", (_rota, enviar, gravou) => {
  const esperarRecusa = async (c: Cena) => {
    const res = await enviar(c)
    expect(res.status).toBe(403)
    expect(gravou()).toBe(false)
    expect(auditou()).toBe(false)
  }

  it("recusa quem deixou de administrar usuários", async () => {
    const c = cenario()
    concorrer(() => { c.perfis.GESTAO_COMPLETA = { users: EDITAR, products: EDITAR } })
    await esperarRecusa(c)
  })

  it("recusa quem foi inativado", async () => {
    const c = cenario()
    concorrer(() => { c.ator.isActive = false })
    await esperarRecusa(c)
  })

  it("recusa o ADMIN rebaixado", async () => {
    const c = cenario("ADMIN")
    concorrer(() => { c.ator.role = "VISUALIZACAO" })
    await esperarRecusa(c)
  })

  it("sem alteração simultânea, grava", async () => {
    const res = await enviar(cenario())
    expect(res.status).toBe(200)
    expect(gravou()).toBe(true)
  })
})
