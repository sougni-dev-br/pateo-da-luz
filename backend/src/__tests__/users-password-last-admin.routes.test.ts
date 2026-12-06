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

const SENHA = "Senha-Nova-123"
const PRAZO = new Date(Date.now() + 3_600_000)

type Pessoa = {
  id: string; name: string; email: string; role: string; isActive: boolean
  mustChangePassword: boolean; temporaryPasswordExpiresAt: Date | null
}

const ADMINISTRAR = { menuId: "users", accessLevel: "FULL", canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canAdmin: true }

const pessoa = (id: string, role: string): Pessoa => ({
  id, name: `Teste ${id}`, email: `${id}@exemplo.local`, role, isActive: true, mustChangePassword: false, temporaryPasswordExpiresAt: null,
})

const sqlDe = (call: unknown[]) => (call[0] as string[]).join("?")
const execucoes = () => vi.mocked(prisma.$executeRaw).mock.calls as unknown as unknown[][]
const executou = (trecho: string) => execucoes().some((call) => sqlDe(call).includes(trecho))
const gravouSenha = () => executou('"passwordHash"')
const encerrouSessoes = () => executou('DELETE FROM "UserSession"')
const auditou = () => executou('INSERT INTO "AuditLog"')

/** Banco de mentira, mutável: o que o teste muda aqui é o que a próxima consulta enxerga. */
function cenario(atorRole: "ADMIN" | "GESTAO_COMPLETA" = "ADMIN") {
  const ator = pessoa("ator-1", atorRole)
  const outroAdmin = pessoa("adm-2", "ADMIN")
  const alvo = pessoa("alvo-1", "ADMIN")
  const pessoas = [ator, outroAdmin, alvo]
  vi.mocked(prisma.$queryRaw).mockImplementation((async (...call: unknown[]) => {
    const sql = sqlDe(call)
    if (sql.includes('"UserSession"')) return [{ ...ator, role: atorRole, isActive: true, lastActivityAt: new Date(), sessionCreatedAt: new Date() }]
    if (sql.includes('FROM "RoleMenuPermission"')) return call[1] === "GESTAO_COMPLETA" ? [ADMINISTRAR] : []
    if (sql.includes('FROM "UserMenuPermission"')) return []
    if (sql.includes("COUNT(*)")) {
      const contam = pessoas.filter((item) => item.role === "ADMIN" && item.isActive && item.temporaryPasswordExpiresAt === null && item.id !== call[1])
      return [{ count: BigInt(contam.length) }]
    }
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

/** Roda a rota com uma transação própria e separa o que foi lido e gravado fora dela. */
async function porFora(enviar: () => PromiseLike<{ status: number }>) {
  const doBanco = vi.mocked(prisma.$queryRaw).getMockImplementation() as unknown as (...args: unknown[]) => unknown
  const fora = { consultas: [] as string[] }
  let aberta = false
  vi.mocked(prisma.$queryRaw).mockImplementation(((...call: unknown[]) => {
    if (aberta) fora.consultas.push(sqlDe(call))
    return doBanco(...call)
  }) as never)
  const tx = { $queryRaw: vi.fn(doBanco), $executeRaw: vi.fn(async () => 1) }
  vi.mocked(prisma.$transaction).mockImplementationOnce((async (run: (t: unknown) => unknown) => {
    aberta = true
    try { return await run(tx) } finally { aberta = false }
  }) as never)
  const res = await enviar()
  return {
    res,
    consultasFora: fora.consultas,
    gravadoNela: (tx.$executeRaw.mock.calls as unknown as unknown[][]).map(sqlDe),
    contouNela: (tx.$queryRaw.mock.calls as unknown as unknown[][]).some((call) => sqlDe(call).includes("COUNT(*)")),
  }
}

const definirSenha = (auth: string, alvo: Pessoa, corpo: Record<string, unknown> = {}) =>
  request(app).patch(`/users/${alvo.id}/password`).set("Authorization", auth).send({ password: SENHA, mustChangePassword: true, ...corpo })

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(prisma.$queryRaw).mockReset()
  vi.mocked(prisma.$executeRaw).mockResolvedValue(1 as never)
  vi.mocked(prisma.$transaction).mockReset()
  vi.mocked(prisma.$transaction).mockImplementation((async (run: (tx: typeof prisma) => unknown) => run(prisma)) as never)
})

describe("senha temporária no único ADMIN", () => {
  const esperarRecusa = async (c: ReturnType<typeof cenario>, corpo?: Record<string, unknown>) => {
    const res = await definirSenha(c.auth, c.alvo, corpo)
    expect(res.status).toBe(400)
    expect(res.body.message).toContain("unico Administrador")
    expect(gravouSenha()).toBe(false)
    expect(encerrouSessoes()).toBe(false)
    expect(auditou()).toBe(false)
  }

  /** Quem envia também só entra com senha temporária: ninguém mais conta como ADMIN pronto. */
  const semOutro = (c: ReturnType<typeof cenario>) => {
    c.ator.temporaryPasswordExpiresAt = PRAZO
    c.outroAdmin.isActive = false
  }

  it("recusa quando não há outro ADMIN pronto para entrar", async () => {
    const c = cenario()
    semOutro(c)
    await esperarRecusa(c)
  })

  it("recusa quando o outro ADMIN também está com senha temporária", async () => {
    const c = cenario()
    c.ator.temporaryPasswordExpiresAt = PRAZO
    c.outroAdmin.temporaryPasswordExpiresAt = PRAZO
    await esperarRecusa(c)
  })

  it("recusa quando o outro e quem envia deixam de contar durante a espera", async () => {
    const c = cenario()
    concorrer(() => semOutro(c))
    await esperarRecusa(c)
  })

  it("dois ADMIN definindo senha temporária um no outro: o segundo é recusado", async () => {
    const c = cenario()
    c.outroAdmin.isActive = false
    // O primeiro pedido já terminou: quem envia agora é o alvo de uma senha temporária.
    concorrer(() => { c.ator.temporaryPasswordExpiresAt = PRAZO })
    await esperarRecusa(c)
  })

  it("com outro ADMIN pronto, grava", async () => {
    const c = cenario()
    const res = await definirSenha(c.auth, c.alvo)
    expect(res.status).toBe(200)
    expect(gravouSenha()).toBe(true)
    expect(encerrouSessoes()).toBe(true)
    expect(auditou()).toBe(true)
  })

  it("senha definitiva (sem troca obrigatória) não depende de outro ADMIN", async () => {
    const c = cenario()
    semOutro(c)
    const res = await definirSenha(c.auth, c.alvo, { mustChangePassword: false })
    expect(res.status).toBe(200)
    expect(gravouSenha()).toBe(true)
  })

  it("quem já está com senha temporária pode receber outra, para não ficar sem saída", async () => {
    const c = cenario()
    semOutro(c)
    c.alvo.temporaryPasswordExpiresAt = new Date(0)
    const res = await definirSenha(c.auth, c.alvo)
    expect(res.status).toBe(200)
    expect(gravouSenha()).toBe(true)
  })

  it("o alvo que não é ADMIN não depende de outro", async () => {
    const c = cenario()
    semOutro(c)
    c.alvo.role = "ESTOQUISTA"
    expect((await definirSenha(c.auth, c.alvo)).status).toBe(200)
  })

  it("o alvo que vira ADMIN durante a espera passa a valer a regra", async () => {
    const c = cenario()
    c.alvo.role = "ESTOQUISTA"
    semOutro(c)
    concorrer(() => { c.alvo.role = "ADMIN" })
    await esperarRecusa(c)
  })
})

describe("PATCH /users/:id/password dentro da transação", () => {
  it("lê, conta e grava pela própria transação, atrás da trava", async () => {
    const c = cenario()
    const { res, consultasFora, gravadoNela, contouNela } = await porFora(() => definirSenha(c.auth, c.alvo))
    expect(res.status).toBe(200)
    expect(observarAcesso).toHaveBeenCalledTimes(1)
    expect(contouNela).toBe(true)
    expect(consultasFora).toEqual([])
    expect(gravadoNela.some((sql) => sql.includes('"passwordHash"'))).toBe(true)
    expect(gravadoNela.some((sql) => sql.includes('DELETE FROM "UserSession"'))).toBe(true)
  })

  it.each([
    ["foi inativado", (c: ReturnType<typeof cenario>) => { c.ator.isActive = false }],
    ["deixou de administrar usuários", (c: ReturnType<typeof cenario>) => { c.ator.role = "VISUALIZACAO" }],
  ])("recusa quem enviou e %s durante a espera", async (_caso, mudar) => {
    const c = cenario()
    concorrer(() => mudar(c))
    const res = await definirSenha(c.auth, c.alvo)
    expect(res.status).toBe(403)
    expect(gravouSenha()).toBe(false)
    expect(encerrouSessoes()).toBe(false)
  })

  it("recusa quando o alvo vira ADMIN durante a espera e quem envia não é ADMIN", async () => {
    const c = cenario("GESTAO_COMPLETA")
    c.alvo.role = "ESTOQUISTA"
    concorrer(() => { c.alvo.role = "ADMIN" })
    const res = await definirSenha(c.auth, c.alvo)
    expect(res.status).toBe(403)
    expect(res.body.message).toContain("ADMIN")
    expect(gravouSenha()).toBe(false)
  })

  it("responde 404 quando o alvo some durante a espera", async () => {
    const c = cenario()
    c.alvo.role = "ESTOQUISTA"
    concorrer(() => { c.alvo.id = "sumiu" })
    const res = await definirSenha(c.auth, c.alvo)
    expect(res.status).toBe(404)
    expect(gravouSenha()).toBe(false)
  })

  it("senha fora da política continua dando 400 sem tocar no banco", async () => {
    const c = cenario()
    const res = await definirSenha(c.auth, c.alvo, { password: "curta" })
    expect(res.status).toBe(400)
    expect(gravouSenha()).toBe(false)
  })
})
