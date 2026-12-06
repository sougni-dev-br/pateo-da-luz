/**
 * Concorrência das rotas de usuários com PostgreSQL de verdade: trava, releitura e índice único
 * não se comprovam com banco simulado. Só roda com USUARIOS_TEST_DATABASE_URL apontando para um banco
 * LOCAL cujo nome termine em "_teste", com as migrations aplicadas. O conteúdo das tabelas de usuário é APAGADO.
 *
 *   USUARIOS_TEST_DATABASE_URL=postgresql://usuario:senha@127.0.0.1:5447/usuarios_teste npx vitest run src/modules/security/__tests__/usuarios.integracao.test.ts
 */
import crypto from "node:crypto";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";

const urlDeTeste = vi.hoisted(() => {
  const url = process.env.USUARIOS_TEST_DATABASE_URL;
  if (!url) return null;
  const destino = new URL(url);
  if (!["localhost", "127.0.0.1"].includes(destino.hostname) || !destino.pathname.endsWith("_teste")) {
    throw new Error("USUARIOS_TEST_DATABASE_URL precisa ser um banco local com nome terminado em _teste.");
  }
  process.env.DATABASE_URL = url;
  return url;
});

import { app } from "../../../app.js";
import { prisma } from "../../../config/database.js";
import { createToken, hashPassword, hashToken } from "../security-utils.js";

type Perfil = "ADMIN" | "GESTAO_COMPLETA" | "ESTOQUISTA" | "VISUALIZACAO";
type Pessoa = { id: string; email: string; role: Perfil; token: string };

const SENHA = "Senha@123";

async function criar(nome: string, role: Perfil, extra: { isActive?: boolean } = {}): Promise<Pessoa> {
  const id = crypto.randomUUID();
  const email = `${nome}@exemplo.local`;
  await prisma.user.create({ data: { id, name: nome, email, role, passwordHash: hashPassword(SENHA), ...extra } });
  const token = createToken({ id, email, role });
  await prisma.userSession.create({
    data: { id: crypto.randomUUID(), userId: id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3_600_000), lastActivityAt: new Date() },
  });
  return { id, email, role, token };
}

const como = (pessoa: Pessoa) => ({
  put: (url: string, body: object) => request(app).put(url).set("Authorization", `Bearer ${pessoa.token}`).send(body),
  patch: (url: string, body: object = {}) => request(app).patch(url).set("Authorization", `Bearer ${pessoa.token}`).send(body),
});
const status = (res: { status: number }) => res.status;
const entrar = (email: string) => request(app).post("/auth/login").send({ email, password: SENHA });
const sessoesDe = (pessoa: Pessoa) => prisma.userSession.count({ where: { userId: pessoa.id } });

describe.skipIf(!urlDeTeste)("rotas de usuários com PostgreSQL", { timeout: 60_000 }, () => {
  beforeEach(async () => {
    await prisma.notification.deleteMany();
    await prisma.userSession.deleteMany();
    await prisma.userMenuPermission.deleteMany();
    await prisma.user.deleteMany();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  test("dois ADMIN dando senha temporária um ao outro: só um pedido passa", async () => {
    for (let rodada = 0; rodada < 5; rodada++) {
      await prisma.userSession.deleteMany();
      await prisma.user.deleteMany();
      const a = await criar("admin-a", "ADMIN");
      const b = await criar("admin-b", "ADMIN");
      const corpo = { password: "Outra-Senha-123", mustChangePassword: true };
      const respostas = await Promise.all([
        como(a).patch(`/users/${b.id}/password`, corpo),
        como(b).patch(`/users/${a.id}/password`, corpo),
      ]);
      const codigos = respostas.map(status).sort();
      expect(codigos, `rodada ${rodada}`).toEqual([200, 400]);
      const prontos = await prisma.user.count({ where: { role: "ADMIN", isActive: true, temporaryPasswordExpiresAt: null } });
      expect(prontos).toBeGreaterThanOrEqual(1);
    }
  });

  test("login simultâneo à inativação não deixa sessão para trás", async () => {
    for (let rodada = 0; rodada < 15; rodada++) {
      await prisma.userSession.deleteMany();
      await prisma.user.deleteMany();
      const admin = await criar("administrador", "ADMIN");
      const alvo = await criar("operador", "ESTOQUISTA");
      await prisma.userSession.deleteMany({ where: { userId: alvo.id } }); // só uma sessão por usuário: o login precisa nascer sem outra aberta
      const [login, inativar] = await Promise.all([
        entrar(alvo.email),
        como(admin).patch(`/users/${alvo.id}/status`, { isActive: false }),
      ]);
      expect(inativar.status, `rodada ${rodada}`).toBe(200);
      expect([200, 401]).toContain(login.status);
      expect(await sessoesDe(alvo), `rodada ${rodada}: login ${login.status}`).toBe(0);
    }
  });

  test("dois usuários recebendo o mesmo e-mail ao mesmo tempo: um passa, o outro recebe 400", async () => {
    for (let rodada = 0; rodada < 10; rodada++) {
      await prisma.userSession.deleteMany();
      await prisma.user.deleteMany();
      const admin = await criar("administrador", "ADMIN");
      const um = await criar("um", "ESTOQUISTA");
      const dois = await criar("dois", "ESTOQUISTA");
      const novo = `compartilhado-${rodada}@exemplo.local`;
      const editar = (alvo: Pessoa) => como(admin).put(`/users/${alvo.id}`, { name: alvo.email, email: novo, role: alvo.role, mustChangePassword: false });
      const respostas = await Promise.all([editar(um), editar(dois)]);
      expect(respostas.map(status).sort(), `rodada ${rodada}`).toEqual([200, 400]);
      expect(await prisma.user.count({ where: { email: novo } })).toBe(1);
    }
  });

  test("edição sem perfil no pedido mantém o perfil", async () => {
    const admin = await criar("administrador", "ADMIN");
    const alvo = await criar("operador", "ESTOQUISTA");
    const res = await como(admin).put(`/users/${alvo.id}`, { name: "Novo Nome", email: alvo.email, mustChangePassword: false });
    expect(res.status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: alvo.id } })).role).toBe("ESTOQUISTA");
  });
});
