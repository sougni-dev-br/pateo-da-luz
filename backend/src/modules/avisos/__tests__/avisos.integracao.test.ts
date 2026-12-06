/**
 * Testes com PostgreSQL de verdade: transação, savepoint e isolamento não se comprovam com banco simulado.
 * Só rodam com AVISOS_TEST_DATABASE_URL apontando para um banco LOCAL cujo nome termine em "_teste",
 * com as migrations aplicadas. O conteúdo das tabelas de usuário é APAGADO.
 *
 *   AVISOS_TEST_DATABASE_URL=postgresql://usuario:senha@127.0.0.1:5446/avisos_teste npx vitest run src/modules/avisos
 */
import crypto from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

const urlDeTeste = vi.hoisted(() => {
  const url = process.env.AVISOS_TEST_DATABASE_URL;
  if (!url) return null;
  const destino = new URL(url);
  if (!["localhost", "127.0.0.1"].includes(destino.hostname) || !destino.pathname.endsWith("_teste")) {
    throw new Error("AVISOS_TEST_DATABASE_URL precisa ser um banco local com nome terminado em _teste.");
  }
  process.env.DATABASE_URL = url;
  return url;
});

import { app } from "../../../app.js";
import { prisma } from "../../../config/database.js";
import { menuCatalog, replaceUserModulePermissions } from "../../security/menu-permissions.js";
import { createToken, hashPassword, hashToken } from "../../security/security-utils.js";
import { avisosRouter } from "../avisos.routes.js";
import { observarAcesso } from "../gatilhos.service.js";
import { registrarModulosNovos } from "../modulos-novos.service.js";

type Perfil = "ADMIN" | "GESTAO_COMPLETA" | "ESTOQUISTA" | "VISUALIZACAO";
type Pessoa = { id: string; email: string; role: Perfil; token: string };

async function criar(nome: string, role: Perfil, extra: { isActive?: boolean; mustChangePassword?: boolean } = {}): Promise<Pessoa> {
  const id = crypto.randomUUID();
  const email = `${nome}@exemplo.local`;
  await prisma.user.create({ data: { id, name: nome, email, role, passwordHash: hashPassword("Senha@123"), ...extra } });
  const token = createToken({ id, email, role });
  await prisma.userSession.create({
    data: { id: crypto.randomUUID(), userId: id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3_600_000), lastActivityAt: new Date() },
  });
  return { id, email, role, token };
}

const como = (pessoa: Pessoa) => ({
  get: (url: string) => request(app).get(url).set("Authorization", `Bearer ${pessoa.token}`),
  post: (url: string, body: object = {}) => request(app).post(url).set("Authorization", `Bearer ${pessoa.token}`).send(body),
  put: (url: string, body: object) => request(app).put(url).set("Authorization", `Bearer ${pessoa.token}`).send(body),
  patch: (url: string, body: object = {}) => request(app).patch(url).set("Authorization", `Bearer ${pessoa.token}`).send(body),
});

const ver = { view: true, create: false, edit: false, delete: false, approve: false, admin: false };
const semNada = Object.fromEntries(menuCatalog.map((menu) => [menu.id, { ...ver, view: false }]));
const com = (modulos: Record<string, Partial<typeof ver>>) => ({
  ...semNada,
  ...Object.fromEntries(Object.entries(modulos).map(([id, p]) => [id, { ...ver, ...p }])),
});

const salvar = (autor: Pessoa, alvo: Pessoa, permissions: object) => como(autor).put(`/users/${alvo.id}/menu-permissions`, { permissions });
const avisosDe = (pessoa: Pessoa) => prisma.notificationRecipient.findMany({
  where: { userId: pessoa.id }, include: { notification: true }, orderBy: { createdAt: "asc" },
});
const tipos = async (pessoa: Pessoa) => (await avisosDe(pessoa)).map((linha) => linha.notification.type).sort();

let admin: Pessoa;
let operador: Pessoa;
let outro: Pessoa;

describe.skipIf(!urlDeTeste)("avisos com PostgreSQL", { timeout: 30_000 }, () => {
  let padroesOriginais: Awaited<ReturnType<typeof prisma.roleMenuPermission.findMany>> = [];

  async function restaurarPadroes() {
    await prisma.roleMenuPermission.deleteMany();
    await prisma.roleMenuPermission.createMany({ data: padroesOriginais });
  }

  beforeAll(async () => {
    padroesOriginais = await prisma.roleMenuPermission.findMany();
  });

  beforeEach(async () => {
    await prisma.notification.deleteMany();
    await prisma.userModuleBadge.deleteMany();
    await prisma.systemModule.deleteMany();
    await prisma.userSession.deleteMany();
    await prisma.userMenuPermission.deleteMany();
    await prisma.userMenuFavorite.deleteMany();
    await prisma.user.deleteMany();
    await restaurarPadroes();
    admin = await criar("administrador", "ADMIN");
    operador = await criar("operador", "ESTOQUISTA");
    outro = await criar("outro", "VISUALIZACAO");
    await replaceUserModulePermissions(operador.id, com({ inventory: {} }));
  });

  afterAll(async () => {
    if (urlDeTeste) await restaurarPadroes();
    await prisma.$disconnect();
  });

  describe("gatilhos de permissão", () => {
    test("liberar módulo avisa, marca o selo, e salvar de novo não repete", async () => {
      await salvar(admin, operador, com({ inventory: {}, purchases: {} })).expect(200);
      await salvar(admin, operador, com({ inventory: {}, purchases: {} })).expect(200);

      expect(await tipos(operador)).toEqual(["MODULE_RELEASED"]);
      expect(await prisma.userModuleBadge.findMany()).toMatchObject([{ userId: operador.id, moduleKey: "purchases", visitedAt: null }]);
      expect(await tipos(admin)).toEqual([]);
      expect(await tipos(outro)).toEqual([]);
    });

    test("ação nova e revogação geram avisos próprios e a revogação tira o selo", async () => {
      await salvar(admin, operador, com({ inventory: {}, purchases: {} })).expect(200);
      await salvar(admin, operador, com({ inventory: { edit: true }, purchases: {} })).expect(200);
      await salvar(admin, operador, com({ inventory: { edit: true } })).expect(200);

      expect(await tipos(operador)).toEqual(["MODULE_RELEASED", "PERMISSION_GRANTED", "PERMISSION_REVOKED"]);
      const revogado = (await avisosDe(operador)).find((l) => l.notification.type === "PERMISSION_REVOKED");
      expect(revogado?.notification).toMatchObject({ priority: "NORMAL", link: null });
      expect(await prisma.userModuleBadge.count()).toBe(0);
    });

    test("trocar o perfil gera um único aviso de perfil", async () => {
      const novo = await criar("novato", "ESTOQUISTA");
      await como(admin).put(`/users/${novo.id}`, { name: "novato", email: novo.email, role: "GESTAO_COMPLETA" }).expect(200);

      expect(await tipos(novo)).toEqual(["PROFILE_CHANGED"]);
      expect(await prisma.userModuleBadge.count({ where: { userId: novo.id } })).toBeGreaterThan(0);
    });

    test("editar nome sem trocar perfil não avisa", async () => {
      await como(admin).put(`/users/${operador.id}`, { name: "operador novo", email: operador.email, role: "ESTOQUISTA" }).expect(200);
      expect(await tipos(operador)).toEqual([]);
    });

    test("padrão do perfil avisa só quem foi de fato afetado", async () => {
      const semAjuste = await criar("semajuste", "ESTOQUISTA");
      const tambem = await criar("tambem", "ESTOQUISTA");
      const inativo = await criar("inativo", "ESTOQUISTA", { isActive: false });
      const atuais = (await como(admin).get("/users/menu-permissions").expect(200)).body.roleModulePermissions.ESTOQUISTA;

      await como(admin).put("/users/roles/ESTOQUISTA/menu-permissions", { permissions: { ...atuais, dre: ver } }).expect(200);

      expect(await tipos(semAjuste)).toEqual(["MODULE_RELEASED"]);
      expect(await tipos(tambem)).toEqual(["MODULE_RELEASED"]);
      expect(await tipos(operador)).toEqual([]); // tem ajuste individual: o padrão não muda o acesso dele
      expect(await tipos(inativo)).toEqual([]);
      expect(await prisma.notification.count()).toBe(1); // mudança igual, um registro com dois destinatários
    });
  });

  describe("aviso pendente de módulo retirado", () => {
    const doTipo = async (pessoa: Pessoa, tipo: string) => (await avisosDe(pessoa)).find((l) => l.notification.type === tipo)!;
    const resumo = async (pessoa: Pessoa) => (await como(pessoa).get("/avisos/unread-count").expect(200)).body;

    test("revogar o módulo encerra a liberação que ainda não foi lida", async () => {
      await salvar(admin, operador, com({ inventory: {}, purchases: {} })).expect(200);
      await salvar(admin, operador, com({ inventory: {} })).expect(200);

      const liberado = await doTipo(operador, "MODULE_RELEASED");
      expect(liberado.readAt).not.toBeNull();
      expect(liberado.seenAt).not.toBeNull();
      expect(liberado.dismissedAt).toBeNull(); // dispensar é ação do usuário
      expect(await resumo(operador)).toMatchObject({ total: 1, criticos: [] });
    });

    test("revogar parte de uma liberação em grupo tira só a interrupção; revogar o resto encerra", async () => {
      await salvar(admin, operador, com({ inventory: {}, purchases: {}, revenue: {} })).expect(200);
      await salvar(admin, operador, com({ inventory: {}, purchases: {} })).expect(200);

      let liberado = await doTipo(operador, "MODULE_RELEASED");
      expect(liberado.seenAt).not.toBeNull();
      expect(liberado.readAt).toBeNull();
      expect((await resumo(operador)).criticos).toEqual([]);

      await salvar(admin, operador, com({ inventory: {} })).expect(200);
      liberado = await doTipo(operador, "MODULE_RELEASED");
      expect(liberado.readAt).not.toBeNull();
    });

    test("permissão concedida também é encerrada quando o módulo sai", async () => {
      await salvar(admin, operador, com({ inventory: { edit: true } })).expect(200);
      await salvar(admin, operador, com({})).expect(200);

      expect((await doTipo(operador, "PERMISSION_GRANTED")).readAt).not.toBeNull();
      expect((await resumo(operador)).destaques).toEqual([]);
    });

    test("não mexe em aviso de outro módulo nem de outra pessoa", async () => {
      await replaceUserModulePermissions(outro.id, com({ inventory: {} }));
      await salvar(admin, operador, com({ inventory: {}, purchases: {} })).expect(200);
      await salvar(admin, outro, com({ inventory: {}, purchases: {} })).expect(200);
      await salvar(admin, operador, com({ purchases: {} })).expect(200);
      await salvar(admin, outro, com({ inventory: {} })).expect(200);

      expect((await doTipo(operador, "MODULE_RELEASED")).seenAt).toBeNull();
      expect((await doTipo(outro, "MODULE_RELEASED")).readAt).not.toBeNull();
    });

    test("o aviso de troca de perfil usa o nome que a tela de usuários mostra", async () => {
      const novo = await criar("renomeado", "VISUALIZACAO");
      await como(admin).put(`/users/${novo.id}`, { name: "renomeado", email: novo.email, role: "ESTOQUISTA" }).expect(200);

      expect((await doTipo(novo, "PROFILE_CHANGED")).notification.body).toContain("Estoque e compras");
    });

    test("módulo retirado logo após a troca de perfil: some o destaque, a troca continua não lida", async () => {
      const novo = await criar("rebaixado", "ESTOQUISTA");
      await como(admin).put(`/users/${novo.id}`, { name: "rebaixado", email: novo.email, role: "GESTAO_COMPLETA" }).expect(200);
      const troca = await doTipo(novo, "PROFILE_CHANGED");
      expect(troca.notification.moduleKeys.length).toBeGreaterThan(0);

      await salvar(admin, novo, com({})).expect(200);

      const depois = await doTipo(novo, "PROFILE_CHANGED");
      expect(depois.seenAt).not.toBeNull();
      expect(depois.readAt).toBeNull();
      expect((await resumo(novo)).destaques).toEqual([]);
    });

    test("o resumo informa o não lido mais recente mesmo quando o total não muda", async () => {
      expect((await resumo(operador)).ultimoEm).toBeNull();
      await salvar(admin, operador, com({ inventory: {}, purchases: {} })).expect(200);
      const antes = await resumo(operador);
      await salvar(admin, operador, com({ inventory: {} })).expect(200);
      const depois = await resumo(operador);

      expect(depois.total).toBe(antes.total);
      expect(depois.ultimoEm > antes.ultimoEm).toBe(true);
    });
  });

  describe("transação", () => {
    const liberarCompras = (depois: () => Promise<void>) => prisma.$transaction((tx) => observarAcesso(
      tx,
      { selecionar: async () => [operador.id], autorId: admin.id },
      async () => {
        await replaceUserModulePermissions(operador.id, com({ inventory: {}, purchases: {} }), tx);
        await depois();
      }
    ));
    const veCompras = async () => (await prisma.userMenuPermission.findUnique({
      where: { userId_menuId: { userId: operador.id, menuId: "purchases" } },
    }))?.canView;

    test("alteração desfeita não deixa aviso", async () => {
      await expect(liberarCompras(async () => { throw new Error("falha na alteração"); })).rejects.toThrow("falha na alteração");
      expect(await veCompras()).toBe(false);
      expect(await prisma.notification.count()).toBe(0);
    });

    test("falha depois do aviso desfaz o aviso junto", async () => {
      await expect(prisma.$transaction(async (tx) => {
        await observarAcesso(tx, { selecionar: async () => [operador.id], autorId: admin.id },
          () => replaceUserModulePermissions(operador.id, com({ purchases: {} }), tx));
        expect(await tx.notification.count()).toBeGreaterThan(0);
        throw new Error("falha posterior");
      })).rejects.toThrow("falha posterior");
      expect(await prisma.notification.count()).toBe(0);
      expect(await veCompras()).toBe(false);
    });

    test("duas liberações iguais ao mesmo tempo avisam uma vez", async () => {
      const permissions = com({ inventory: {}, purchases: {} });
      const respostas = await Promise.all([salvar(admin, operador, permissions), salvar(admin, operador, permissions)]);
      expect(respostas.map((r) => r.status)).toEqual([200, 200]);
      expect(await tipos(operador)).toEqual(["MODULE_RELEASED"]);
    });

    test("aviso preso numa trava desiste e a permissão é gravada", async () => {
      const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);
      let soltar = () => {};
      const segurando = new Promise<void>((resolve) => { soltar = resolve; });
      let travou = () => {};
      const travada = new Promise<void>((resolve) => { travou = resolve; });
      const bloqueio = prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`LOCK TABLE "NotificationRecipient" IN ACCESS EXCLUSIVE MODE`);
        travou();
        await segurando;
      }, { timeout: 25_000 });
      try {
        await travada;
        await salvar(admin, operador, com({ inventory: {}, purchases: {} })).expect(200);
        expect(await veCompras()).toBe(true);
        expect(erro).toHaveBeenCalled();
      } finally {
        soltar();
        await bloqueio;
        erro.mockRestore();
      }
      expect(await prisma.notification.count()).toBe(0);
    }, 30_000);

    test("falha ao gravar o aviso não impede a permissão", async () => {
      const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);
      await prisma.$executeRawUnsafe(`CREATE FUNCTION recusa_aviso() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'recusado'; END $$ LANGUAGE plpgsql`);
      await prisma.$executeRawUnsafe(`CREATE TRIGGER recusa_aviso BEFORE INSERT ON "NotificationRecipient" FOR EACH ROW EXECUTE FUNCTION recusa_aviso()`);
      try {
        await salvar(admin, operador, com({ inventory: {}, purchases: {} })).expect(200);
        expect(await veCompras()).toBe(true);
        expect(await prisma.notification.count()).toBe(0);
        expect(await prisma.userModuleBadge.count()).toBe(0);
        expect(await prisma.auditLog.count({ where: { entityId: operador.id, action: "UPDATE_USER_MENU_PERMISSIONS" } })).toBeGreaterThan(0);
        expect(erro).toHaveBeenCalled();
      } finally {
        await prisma.$executeRawUnsafe(`DROP TRIGGER recusa_aviso ON "NotificationRecipient"`);
        await prisma.$executeRawUnsafe(`DROP FUNCTION recusa_aviso()`);
        erro.mockRestore();
      }
    });
  });

  describe("endpoints do usuário", () => {
    test("toda rota exige sessão", async () => {
      const rotas = (avisosRouter.stack as Array<{ route?: { path: string; methods: Record<string, boolean> } }>)
        .flatMap((camada) => camada.route ? Object.keys(camada.route.methods).map((metodo) => [metodo, camada.route!.path]) : []);
      expect(rotas.length).toBeGreaterThanOrEqual(10);
      for (const [metodo, caminho] of rotas) {
        const url = `/avisos${caminho}`.replace(/:\w+/g, "x");
        const resposta = await request(app)[metodo as "get"](url);
        expect([metodo, url, resposta.status]).toEqual([metodo, url, 401]);
      }
    });

    test("a página seguinte não pula aviso quando o do cursor vence", async () => {
      for (const title of ["um", "dois", "três"]) {
        await como(admin).post("/avisos/comunicados", { title, body: "Texto", priority: "NORMAL", destino: { tipo: "todos" } }).expect(201);
      }
      const primeira = (await como(operador).get("/avisos?limit=1").expect(200)).body;
      await prisma.notification.updateMany({ where: { title: "três" }, data: { expiresAt: new Date(Date.now() - 1000) } });
      const segunda = (await como(operador).get(`/avisos?limit=1&cursor=${primeira.proximoCursor}`).expect(200)).body;
      expect(segunda.itens.map((item: { title: string }) => item.title)).toEqual(["dois"]);
    });

    test("senha temporária não lê avisos", async () => {
      const temporario = await criar("temporario", "ESTOQUISTA", { mustChangePassword: true });
      await como(temporario).get("/avisos").expect(403);
    });

    test("um usuário não lê nem marca o aviso de outro", async () => {
      await salvar(admin, operador, com({ inventory: {}, purchases: {} })).expect(200);
      const [{ notificationId }] = await avisosDe(operador);

      expect((await como(outro).get("/avisos").expect(200)).body.itens).toEqual([]);
      expect((await como(outro).get("/avisos/unread-count").expect(200)).body.total).toBe(0);
      await como(outro).patch(`/avisos/${notificationId}/read`).expect(404);
      await como(outro).patch(`/avisos/${notificationId}/seen`).expect(404);
      await como(admin).patch(`/avisos/${notificationId}/read`).expect(404);
      await como(outro).patch("/avisos/read-all").expect(200);
      expect((await avisosDe(operador))[0]).toMatchObject({ readAt: null, seenAt: null });
    });

    test("ver não é ler; ler tira da contagem", async () => {
      await salvar(admin, operador, com({ inventory: {}, purchases: {} })).expect(200);
      const antes = (await como(operador).get("/avisos/unread-count").expect(200)).body;
      expect(antes.total).toBe(1);
      expect(antes.criticos).toHaveLength(1);
      const { id } = antes.criticos[0];

      await como(operador).patch(`/avisos/${id}/seen`, { dispensado: true }).expect(200);
      const visto = (await como(operador).get("/avisos/unread-count").expect(200)).body;
      expect([visto.total, visto.criticos.length]).toEqual([1, 0]);

      await como(operador).patch(`/avisos/${id}/read`).expect(200);
      expect((await como(operador).get("/avisos/unread-count").expect(200)).body.total).toBe(0);
    });

    test("consulta automática não renova a sessão; ação do usuário renova", async () => {
      const antiga = new Date(Date.now() - 10 * 60_000);
      const atividade = async () => (await prisma.userSession.findFirstOrThrow({ where: { userId: operador.id } })).lastActivityAt;
      await prisma.userSession.updateMany({ where: { userId: operador.id }, data: { lastActivityAt: antiga } });

      await como(operador).get("/avisos/unread-count").expect(200);
      await como(operador).get("/avisos/modulos/new-badges").expect(200);
      await new Promise((r) => setTimeout(r, 150));
      expect(await atividade()).toEqual(antiga);

      // Releituras que a tela faz sozinha quando chega um aviso.
      await como(operador).get("/auth/me?automatica=1").expect(200);
      await como(operador).get("/avisos?automatica=1").expect(200);
      await como(operador).post("/avisos/modulos/purchases/visit").expect(200);
      await new Promise((r) => setTimeout(r, 150));
      expect(await atividade()).toEqual(antiga);

      await como(operador).get("/auth/me").expect(200);
      await new Promise((r) => setTimeout(r, 150));
      expect((await atividade())!.getTime()).toBeGreaterThan(antiga.getTime());

      await prisma.userSession.updateMany({ where: { userId: operador.id }, data: { lastActivityAt: antiga } });
      await como(operador).get("/avisos").expect(200);
      await new Promise((r) => setTimeout(r, 150));
      expect((await atividade())!.getTime()).toBeGreaterThan(antiga.getTime());
    });

    test("selo some depois da primeira visita", async () => {
      await salvar(admin, operador, com({ inventory: {}, purchases: {} })).expect(200);
      expect((await como(operador).get("/avisos/modulos/new-badges")).body.modulos).toEqual(["purchases"]);
      await como(operador).post("/avisos/modulos/purchases/visit").expect(200);
      expect((await como(operador).get("/avisos/modulos/new-badges")).body.modulos).toEqual([]);
      await como(operador).post("/avisos/modulos/inexistente/visit").expect(404);
    });

    test("lista paginada sem repetir", async () => {
      await salvar(admin, operador, com({ inventory: {}, purchases: {} })).expect(200);
      await salvar(admin, operador, com({ inventory: { edit: true }, purchases: {} })).expect(200);
      await salvar(admin, operador, com({ inventory: { edit: true } })).expect(200);

      const primeira = (await como(operador).get("/avisos?limit=2").expect(200)).body;
      const segunda = (await como(operador).get(`/avisos?limit=2&cursor=${primeira.proximoCursor}`).expect(200)).body;
      const ids = [...primeira.itens, ...segunda.itens].map((item: { id: string }) => item.id);
      expect(new Set(ids).size).toBe(3);
      expect(segunda.proximoCursor).toBeNull();
      await como(operador).get("/avisos?limit=999").expect(400);
    });
  });

  describe("comunicados", () => {
    const corpo = { title: "Aviso geral", body: "Texto do aviso", priority: "HIGHLIGHT", destino: { tipo: "todos" } };

    test("quem não tem o módulo não publica nem lê o histórico", async () => {
      await como(operador).post("/avisos/comunicados", corpo).expect(403);
      await como(outro).get("/avisos/comunicados").expect(403);
      await como(outro).get("/avisos/comunicados/destinatarios").expect(403);
      expect(await prisma.notification.count()).toBe(0);
    });

    test("para todos, para perfil e para usuário, com contagem de leitura", async () => {
      expect((await como(admin).post("/avisos/comunicados", corpo).expect(201)).body.destinatarios).toBe(2);
      expect((await como(admin).post("/avisos/comunicados", { ...corpo, destino: { tipo: "perfis", perfis: ["ESTOQUISTA"] } }).expect(201)).body.destinatarios).toBe(1);
      expect((await como(admin).post("/avisos/comunicados", { ...corpo, destino: { tipo: "usuarios", userIds: [admin.id] } }).expect(201)).body.destinatarios).toBe(1);

      await como(operador).patch("/avisos/read-all").expect(200);
      const historico = (await como(admin).get("/avisos/comunicados").expect(200)).body.itens;
      expect(historico.map((i: { total: number; lidos: number }) => `${i.lidos}/${i.total}`)).toEqual(["0/1", "1/1", "1/2"]);
    });

    test("clique repetido não publica duas vezes; destino vazio e link externo são recusados", async () => {
      const unico = { ...corpo, chave: "envio-0001" };
      await como(admin).post("/avisos/comunicados", unico).expect(201);
      await como(admin).post("/avisos/comunicados", unico).expect(409);
      await como(admin).post("/avisos/comunicados", { ...corpo, destino: { tipo: "usuarios", userIds: ["ninguem"] } }).expect(400);
      await como(admin).post("/avisos/comunicados", { ...corpo, link: "//outro.site" }).expect(400);
      expect(await prisma.notification.count()).toBe(1);
    });

    test("comunicado vencido some da lista e da contagem", async () => {
      await como(admin).post("/avisos/comunicados", corpo).expect(201);
      await prisma.notification.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
      expect((await como(operador).get("/avisos")).body.itens).toEqual([]);
      expect((await como(operador).get("/avisos/unread-count")).body.total).toBe(0);
    });
  });

  describe("módulo novo no deploy", () => {
    test("a primeira execução só registra; depois avisa quem passou a ver, uma vez", async () => {
      await registrarModulosNovos();
      expect(await prisma.notification.count()).toBe(0);
      expect(await prisma.systemModule.count()).toBe(menuCatalog.length);

      await prisma.systemModule.delete({ where: { menuId: "calendar" } });
      await registrarModulosNovos();
      await registrarModulosNovos();

      expect(await tipos(outro)).toEqual(["MODULE_RELEASED"]); // o padrão do perfil dá o calendário
      expect(await tipos(operador)).toEqual([]); // ajuste individual sem o calendário
      expect(await tipos(admin)).toEqual([]);
    });
  });

  describe("alterações simultâneas de usuários", () => {
    const rebaixar = (pessoa: Pessoa) => como(pessoa).put(`/users/${pessoa.id}`, { name: pessoa.email, email: pessoa.email, role: "VISUALIZACAO", mustChangePassword: false });
    const adminsAtivos = () => prisma.user.count({ where: { role: "ADMIN", isActive: true, temporaryPasswordExpiresAt: null } });

    test("dois ADMIN que rebaixam a si mesmos juntos: um passa e sobra um ADMIN ativo", async () => {
      const segundo = await criar("segundo-admin", "ADMIN");
      const respostas = await Promise.all([rebaixar(admin), rebaixar(segundo)]);
      expect(respostas.map((resposta) => resposta.status).sort()).toEqual([200, 400]);
      expect(await adminsAtivos()).toBe(1);
    });

    test("dois ADMIN que se inativam juntos: um passa e sobra um ADMIN ativo", async () => {
      const segundo = await criar("segundo-admin", "ADMIN");
      const respostas = await Promise.all([
        como(admin).patch(`/users/${segundo.id}/status`, { isActive: false }),
        como(segundo).patch(`/users/${admin.id}/status`, { isActive: false }),
      ]);
      expect(respostas.filter((resposta) => resposta.status === 200)).toHaveLength(1);
      expect(await adminsAtivos()).toBe(1);
    });

    test("reativações simultâneas pelo botão entram uma só vez no histórico", async () => {
      await prisma.user.update({ where: { id: operador.id }, data: { isActive: false } });
      const respostas = await Promise.all(Array.from({ length: 6 }, () => como(admin).patch(`/users/${operador.id}/status`, { isActive: true })));
      expect(respostas.every((resposta) => resposta.status === 200)).toBe(true);
      expect(await prisma.auditLog.count({ where: { action: "REACTIVATE", entityId: operador.id } })).toBe(1);
    });

    test("objeto de permissões vazio é recusado e não retira o acesso", async () => {
      const antes = await prisma.userMenuPermission.count({ where: { userId: operador.id } });
      await como(admin).put(`/users/${operador.id}/menu-permissions`, { permissions: {} }).expect(400);
      await como(admin).put("/users/roles/ESTOQUISTA/menu-permissions", { permissions: {} }).expect(400);
      expect(await prisma.userMenuPermission.count({ where: { userId: operador.id } })).toBe(antes);
    });
  });
});
