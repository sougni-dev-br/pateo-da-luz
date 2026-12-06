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

const ADMINISTRAR = { menuId: "users", accessLevel: "FULL", canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canAdmin: true }

const pessoa = (id: string, role: string): Pessoa => ({ id, name: `Teste ${id}`, email: `${id}@exemplo.local`, role, isActive: true, mustChangePassword: false })

const sqlDe = (call: unknown[]) => (call[0] as string[]).join("?")
const execucoes = () => vi.mocked(prisma.$executeRaw).mock.calls as unknown as unknown[][]
const executou = (trecho: string) => execucoes().some((call) => sqlDe(call).includes(trecho))
const alterou = () => executou('UPDATE "User"')
const encerrouSessoes = () => executou('DELETE FROM "UserSession"')
const auditou = () => executou('INSERT INTO "AuditLog"')
const anteriorAuditado = () => {
  const auditoria = execucoes().find((call) => sqlDe(call).includes('INSERT INTO "AuditLog"')) as unknown[]
  return JSON.parse(auditoria.slice(1).find((valor) => typeof valor === "string" && valor.startsWith("{")) as string)
}

/** Banco de mentira, mutável: o que o teste muda aqui é o que a próxima consulta enxerga. */
function cenario(atorRole: "ADMIN" | "GESTAO_COMPLETA" = "ADMIN") {
  const ator = pessoa("ator-1", atorRole)
  const outroAdmin = pessoa("adm-2", "ADMIN")
  const alvo = pessoa("alvo-1", "ESTOQUISTA")
  const pessoas = [ator, outroAdmin, alvo]
  vi.mocked(prisma.$queryRaw).mockImplementation((async (...call: unknown[]) => {
    const sql = sqlDe(call)
    if (sql.includes('"UserSession"')) return [{ ...ator, role: atorRole, isActive: true, lastActivityAt: new Date(), sessionCreatedAt: new Date() }]
    if (sql.includes('FROM "RoleMenuPermission"')) return call[1] === "GESTAO_COMPLETA" ? [ADMINISTRAR] : []
    if (sql.includes('FROM "UserMenuPermission"')) return []
    if (sql.includes("COUNT(*)")) return [{ count: BigInt(pessoas.filter((item) => item.role === "ADMIN" && item.isActive && item.id !== call[1]).length) }]
    if (sql.includes('lower("email")')) return []
    if (sql.includes('FROM "User"')) {
      const achada = pessoas.find((item) => item.id === call[1])
      if (!achada || (sql.includes('"isActive" = true') && !achada.isActive)) return []
      return [{ ...achada }]
    }
    return []
  }) as never)
  const auth = `Bearer ${createToken({ ...ator } as never)}`
  return { auth, ator, outroAdmin, alvo }
}

/** A outra gravação termina enquanto o pedido espera a trava: só depois dela o estado vale. */
function concorrer(mudar: () => void) {
  vi.mocked(observarAcesso).mockImplementationOnce((async (_tx: unknown, _opcoes: unknown, alterar: () => Promise<unknown>) => {
    mudar()
    return alterar()
  }) as never)
}

/** Roda a rota com uma transação própria e conta as consultas e gravações feitas fora dela. */
async function porFora(enviar: () => PromiseLike<{ status: number }>) {
  const doBanco = vi.mocked(prisma.$queryRaw).getMockImplementation() as unknown as (...args: unknown[]) => unknown
  const contagem = { consultas: 0 }
  let aberta = false
  vi.mocked(prisma.$queryRaw).mockImplementation(((...call: unknown[]) => {
    if (aberta) contagem.consultas += 1
    return doBanco(...call)
  }) as never)
  const tx = { $queryRaw: vi.fn(doBanco), $executeRaw: vi.fn(async () => 1) }
  vi.mocked(prisma.$transaction).mockImplementationOnce((async (run: (t: unknown) => unknown) => {
    aberta = true
    try { return await run(tx) } finally { aberta = false }
  }) as never)
  const res = await enviar()
  const gravadoNela = (tx.$executeRaw.mock.calls as unknown as unknown[][]).map(sqlDe)
  const contouNela = (tx.$queryRaw.mock.calls as unknown as unknown[][]).some((call) => sqlDe(call).includes("COUNT(*)"))
  return { res, consultas: contagem.consultas, gravadoNela, contouNela }
}

const mudarStatus = (auth: string, alvo: Pessoa, isActive: boolean) =>
  request(app).patch(`/users/${alvo.id}/status`).set("Authorization", auth).send({ isActive })
const editar = (auth: string, alvo: Pessoa, mudancas: Record<string, unknown>) =>
  request(app).put(`/users/${alvo.id}`).set("Authorization", auth)
    .send({ name: alvo.name, email: alvo.email, role: alvo.role, mustChangePassword: false, ...mudancas })

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(prisma.$queryRaw).mockReset()
  vi.mocked(prisma.$executeRaw).mockResolvedValue(1 as never)
  vi.mocked(prisma.$transaction).mockReset()
  vi.mocked(prisma.$transaction).mockImplementation((async (run: (tx: typeof prisma) => unknown) => run(prisma)) as never)
})

type Cena = ReturnType<typeof cenario>

const RETIRADAS = [
  ["PATCH /users/:id/status inativando", (c: Cena) => mudarStatus(c.auth, { ...c.ator }, false), "inativar"],
  ["PUT /users/:id inativando", (c: Cena) => editar(c.auth, { ...c.ator }, { isActive: false }), "inativar"],
  ["PUT /users/:id mudando o perfil", (c: Cena) => editar(c.auth, { ...c.ator }, { role: "VISUALIZACAO" }), "mudar o perfil"],
] as const

describe.each(RETIRADAS)("último ADMIN em %s", (_rota, retirar, verbo) => {
  const esperarRecusa = async (c: Cena) => {
    const res = await retirar(c)
    expect(res.status).toBe(400)
    expect(res.body.message).toContain(verbo)
    expect(alterou()).toBe(false)
    expect(encerrouSessoes()).toBe(false)
    expect(auditou()).toBe(false)
  }

  it("recusa quando não há outro", async () => {
    const c = cenario()
    c.outroAdmin.isActive = false
    await esperarRecusa(c)
  })

  it("recusa quando o outro sai durante a espera pela trava", async () => {
    const c = cenario()
    concorrer(() => { c.outroAdmin.isActive = false })
    await esperarRecusa(c)
  })

  it("com outro ADMIN ativo, grava", async () => {
    const res = await retirar(cenario())
    expect(res.status).toBe(200)
    expect(alterou()).toBe(true)
    expect(auditou()).toBe(true)
  })

  it("conta e grava pela própria transação, atrás da trava", async () => {
    const c = cenario()
    const { res, consultas, gravadoNela, contouNela } = await porFora(() => retirar(c))
    expect(res.status).toBe(200)
    expect(observarAcesso).toHaveBeenCalledTimes(1)
    expect(contouNela).toBe(true)
    expect(consultas).toBe(0)
    expect(gravadoNela.some((sql) => sql.includes('UPDATE "User"'))).toBe(true)
  })
})

describe("PATCH /users/:id/status com alteração simultânea", () => {
  it("inativa e encerra as sessões na mesma transação", async () => {
    const c = cenario()
    const { res, gravadoNela } = await porFora(() => mudarStatus(c.auth, c.alvo, false))
    expect(res.status).toBe(200)
    expect(gravadoNela.some((sql) => sql.includes('DELETE FROM "UserSession"'))).toBe(true)
  })

  it.each([
    ["inativando", false],
    ["reativando", true],
  ])("recusa quem foi inativado durante a espera, %s", async (_caso, isActive) => {
    const c = cenario()
    c.alvo.isActive = !isActive
    concorrer(() => { c.ator.isActive = false })
    const res = await mudarStatus(c.auth, c.alvo, isActive)
    expect(res.status).toBe(403)
    expect(alterou()).toBe(false)
    expect(auditou()).toBe(false)
  })

  it("recusa quem deixou de administrar usuários durante a espera", async () => {
    const c = cenario()
    concorrer(() => { c.ator.role = "VISUALIZACAO" })
    const res = await mudarStatus(c.auth, c.alvo, false)
    expect(res.status).toBe(403)
    expect(alterou()).toBe(false)
  })

  it("recusa quando o alvo vira ADMIN durante a espera", async () => {
    const c = cenario("GESTAO_COMPLETA")
    concorrer(() => { c.alvo.role = "ADMIN" })
    const res = await mudarStatus(c.auth, c.alvo, false)
    expect(res.status).toBe(403)
    expect(res.body.message).toContain("ADMIN")
    expect(alterou()).toBe(false)
  })

  it("não grava nem registra quando outro pedido já fez a mesma mudança", async () => {
    const c = cenario()
    concorrer(() => { c.alvo.isActive = false })
    const res = await mudarStatus(c.auth, c.alvo, false)
    expect(res.status).toBe(200)
    expect(alterou()).toBe(false)
    expect(auditou()).toBe(false)
  })

  it("registra como anterior o estado lido depois da trava", async () => {
    const c = cenario()
    concorrer(() => { c.alvo.role = "VISUALIZACAO" })
    const res = await mudarStatus(c.auth, c.alvo, false)
    expect(res.status).toBe(200)
    expect(anteriorAuditado().role).toBe("VISUALIZACAO")
  })
})
