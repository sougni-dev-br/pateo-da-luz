// Quem vê cada anotação (pública, de grupo, só do autor). Dados sempre fictícios (repositório público).
import { Prisma } from "@prisma/client";
import express from "express";
import "express-async-errors";
import request from "supertest";
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../../config/database.js", () => {
  const prisma: Record<string, unknown> = {
    calendarCategory: { findMany: vi.fn(), findUnique: vi.fn() },
    calendarNote: { findMany: vi.fn(), findFirst: vi.fn(), count: vi.fn(), create: vi.fn(), update: vi.fn() },
    calendarNoteCompletion: { upsert: vi.fn(), deleteMany: vi.fn(), findUnique: vi.fn() },
    calendarGroup: { findMany: vi.fn(), findUnique: vi.fn(), count: vi.fn(), create: vi.fn(), update: vi.fn() },
    calendarDate: { findMany: vi.fn(async () => []) },
    user: { findMany: vi.fn() },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(async (acao: (tx: unknown) => unknown) => acao(prisma)),
  };
  return { prisma };
});
vi.mock("../../security/security-utils.js", () => ({
  getSessionUser: vi.fn(), auditLog: vi.fn(), requestIp: vi.fn(() => "127.0.0.1"),
}));

import { prisma } from "../../../config/database.js";
import { requireMenuAccess } from "../../security/menu-permissions.js";
import { auditLog, getSessionUser } from "../../security/security-utils.js";
import { anotacoesAdapter } from "../adapters/anotacoes.js";
import { calendarioRouter } from "../calendario.routes.js";
import { visiveisPara } from "../visibilidade.js";
import { categoria, corpo, registro } from "./apoio.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = express();
app.use(express.json());
app.use(requireMenuAccess);
app.use("/calendario", calendarioRouter);
app.use((_e: unknown, _q: express.Request, res: express.Response, _n: express.NextFunction) => { res.status(500).json({ message: "erro" }); });

type Poderes = { canView?: boolean; canCreate?: boolean; canEdit?: boolean; canDelete?: boolean; canAdmin?: boolean };
const entrarComo = (poderes: Poderes, userId = "u1") => {
  vi.mocked(getSessionUser).mockResolvedValue({ id: userId, name: "Operador", email: "o@x", role: "VISUALIZACAO", mustChangePassword: false } as never);
  const linha = { menuId: "calendar", accessLevel: "NONE", canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAdmin: false, ...poderes };
  db.$queryRaw.mockImplementation(async (sql: TemplateStringsArray) => (sql.join(" ").includes("RoleMenuPermission") ? [linha] : []));
};
const soVer = { canView: true };
const anota = { canView: true, canCreate: true, canEdit: true, canDelete: true };
const gestor = { ...anota, canAdmin: true };

const privada = (campos: Record<string, unknown> = {}) => registro({ visibility: "PRIVADA", sharedGroups: [], sharedUsers: [], ...campos });
const doGrupo = (campos: Record<string, unknown> = {}) => registro({ visibility: "GRUPO", sharedGroups: [{ groupId: "g1" }], sharedUsers: [], ...campos });
const publica = (campos: Record<string, unknown> = {}) => registro({ visibility: "PUBLICA", sharedGroups: [], sharedUsers: [], ...campos });

beforeEach(() => {
  vi.clearAllMocks();
  entrarComo(anota);
  db.calendarCategory.findUnique.mockResolvedValue(categoria);
  db.calendarCategory.findMany.mockResolvedValue([categoria]);
  db.calendarNote.findMany.mockResolvedValue([]);
  db.calendarNote.count.mockResolvedValue(0);
  db.calendarNote.findFirst.mockResolvedValue(publica());
  db.calendarNote.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => publica({ visibility: data.visibility }));
  db.calendarNote.update.mockImplementation(async () => publica());
  db.calendarGroup.findMany.mockResolvedValue([{ id: "g1", name: "Cozinha", isActive: true, members: [{ userId: "u2" }] }]);
  db.calendarGroup.count.mockResolvedValue(0);
  db.user.findMany.mockResolvedValue([{ id: "u1", name: "Operador" }, { id: "u2", name: "Usuário Dois" }]);
});

describe("o que cada um enxerga", () => {
  test("sem usuário (TV), só as públicas", () => {
    expect(visiveisPara(null)).toEqual({ visibility: "PUBLICA" });
  });

  test("com usuário: públicas, as que criou e as compartilhadas com ele ou com um grupo ativo dele", () => {
    expect(visiveisPara("u7")).toEqual({
      OR: [
        { visibility: "PUBLICA" },
        { createdById: "u7" },
        { visibility: "GRUPO", sharedUsers: { some: { userId: "u7" } } },
        { visibility: "GRUPO", sharedGroups: { some: { group: { isActive: true, members: { some: { userId: "u7" } } } } } },
      ],
    });
  });

  test.each([
    "/calendario/anotacoes?inicio=2026-12-01&fim=2026-12-31",
    "/calendario?inicio=2026-12-01&fim=2026-12-31&camadas=anotacoes",
    "/calendario/dia/2026-12-07?camadas=anotacoes",
  ])("a consulta de %s filtra pelo usuário da sessão", async (rota) => {
    await request(app).get(rota).expect(200);
    expect(db.calendarNote.findMany.mock.calls[0][0].where.AND).toContainEqual(visiveisPara("u1"));
  });

  test("o adaptador sem usuário consulta só as públicas", async () => {
    await anotacoesAdapter.carregar({ inicio: "2026-12-01", fim: "2026-12-31" });
    expect(db.calendarNote.findMany.mock.calls[0][0].where.AND).toContainEqual({ visibility: "PUBLICA" });
  });

  test("anotação não pública nunca vai para a lousa nem fecha o dia", async () => {
    db.calendarNote.findMany.mockResolvedValue([privada({ showOnBoard: true, category: { ...categoria, effect: "DIA_FECHADO" } })]);
    const { itens } = await anotacoesAdapter.carregar({ inicio: "2026-12-01", fim: "2026-12-31" }, { usuarioId: "u1" });
    expect(itens[0]).toMatchObject({ sensivel: true, efeito: "NENHUM", visibilidade: "PRIVADA" });
  });

  test("quem não enxerga recebe 404 em abrir, editar, excluir e concluir", async () => {
    db.calendarNote.findFirst.mockResolvedValue(null);
    await request(app).get("/calendario/anotacoes/n1").expect(404);
    await request(app).put("/calendario/anotacoes/n1").send(corpo()).expect(404);
    await request(app).delete("/calendario/anotacoes/n1").expect(404);
    await request(app).post("/calendario/anotacoes/n1/conclusao").send({ done: true }).expect(404);
    for (const [consulta] of db.calendarNote.findFirst.mock.calls) expect(consulta.where.AND).toContainEqual(visiveisPara("u1"));
    expect(db.calendarNote.update).not.toHaveBeenCalled();
  });
});

describe("quem cria", () => {
  test("quem só vê cria o que é só dele", async () => {
    entrarComo(soVer);
    await request(app).post("/calendario/anotacoes").send(corpo({ visibility: "PRIVADA" })).expect(201);
    expect(db.calendarNote.create.mock.calls[0][0].data).toMatchObject({ visibility: "PRIVADA", createdById: "u1" });
  });

  test.each([["pública", { visibility: "PUBLICA" }], ["sem dizer", {}], ["de grupo", { visibility: "GRUPO", groupIds: ["g1"] }]])(
    "quem só vê não cria anotação %s", async (_nome, campos) => {
      entrarComo(soVer);
      await request(app).post("/calendario/anotacoes").send(corpo(campos)).expect(403);
      expect(db.calendarNote.create).not.toHaveBeenCalled();
    });

  test("sem acesso ao Calendário não cria nem a privada", async () => {
    entrarComo({});
    await request(app).post("/calendario/anotacoes").send(corpo({ visibility: "PRIVADA" })).expect(403);
  });

  test("de grupo grava os grupos e as pessoas, sem repetir o autor", async () => {
    await request(app).post("/calendario/anotacoes").send(corpo({ visibility: "GRUPO", groupIds: ["g1", "g1"], userIds: ["u2", "u1"] })).expect(201);
    expect(db.calendarNote.create.mock.calls[0][0].data).toMatchObject({
      visibility: "GRUPO", sharedGroups: { create: [{ groupId: "g1" }] }, sharedUsers: { create: [{ userId: "u2" }] },
    });
  });

  test.each([
    ["grupo sem ninguém", { visibility: "GRUPO" }],
    ["grupo só com o próprio autor", { visibility: "GRUPO", userIds: ["u1"] }],
    ["pública com destinatários", { visibility: "PUBLICA", userIds: ["u2"] }],
    ["privada com destinatários", { visibility: "PRIVADA", groupIds: ["g1"] }],
    ["privada na lousa", { visibility: "PRIVADA", showOnBoard: true }],
    ["grupo na lousa", { visibility: "GRUPO", groupIds: ["g1"], showOnBoard: true }],
    ["visibilidade desconhecida", { visibility: "SECRETA" }],
  ])("recusa %s", async (_nome, campos) => {
    await request(app).post("/calendario/anotacoes").send(corpo(campos)).expect(400);
    expect(db.calendarNote.create).not.toHaveBeenCalled();
  });

  test("recusa grupo ou pessoa que não existe ou está inativa", async () => {
    db.calendarGroup.findMany.mockResolvedValue([]);
    await request(app).post("/calendario/anotacoes").send(corpo({ visibility: "GRUPO", groupIds: ["gx"] })).expect(400);
    db.user.findMany.mockResolvedValue([]);
    await request(app).post("/calendario/anotacoes").send(corpo({ visibility: "GRUPO", userIds: ["ux"] })).expect(400);
    expect(db.calendarNote.create).not.toHaveBeenCalled();
  });

  test.each(["PRIVADA", "GRUPO"])("categoria que fecha o dia não vale em anotação %s", async (visibility) => {
    db.calendarCategory.findUnique.mockResolvedValue({ ...categoria, effect: "DIA_FECHADO" });
    const campos = visibility === "GRUPO" ? { visibility, groupIds: ["g1"] } : { visibility };
    const { body } = await request(app).post("/calendario/anotacoes").send(corpo(campos)).expect(400);
    expect(body.message).toContain("pública");
  });

  test("há um teto de anotações privadas por pessoa", async () => {
    db.calendarNote.count.mockResolvedValue(500);
    await request(app).post("/calendario/anotacoes").send(corpo({ visibility: "PRIVADA" })).expect(409);
    expect(db.calendarNote.count.mock.calls[0][0].where).toMatchObject({ createdById: "u1", visibility: "PRIVADA" });
  });

  test("as séries privadas não gastam o teto das compartilhadas", async () => {
    await request(app).post("/calendario/anotacoes").send(corpo({ recurrence: "SEMANAL" })).expect(201);
    expect(db.calendarNote.count.mock.calls[0][0].where.visibility).toEqual({ not: "PRIVADA" });
  });
});

describe("quem altera", () => {
  test("quem só vê edita, conclui e exclui o que é só dele", async () => {
    entrarComo(soVer);
    db.calendarNote.findFirst.mockResolvedValue(privada());
    await request(app).put("/calendario/anotacoes/n1").send(corpo({ visibility: "PRIVADA" })).expect(200);
    await request(app).post("/calendario/anotacoes/n1/conclusao").send({ done: true }).expect(200);
    await request(app).delete("/calendario/anotacoes/n1").expect(200);
  });

  test("quem só vê não altera anotação pública", async () => {
    entrarComo(soVer);
    await request(app).put("/calendario/anotacoes/n1").send(corpo()).expect(403);
    await request(app).delete("/calendario/anotacoes/n1").expect(403);
    await request(app).post("/calendario/anotacoes/n1/conclusao").send({ done: true }).expect(403);
    expect(db.calendarNote.update).not.toHaveBeenCalled();
  });

  test("quem só vê não publica o próprio lembrete", async () => {
    entrarComo(soVer);
    db.calendarNote.findFirst.mockResolvedValue(privada());
    await request(app).put("/calendario/anotacoes/n1").send(corpo({ visibility: "PUBLICA" })).expect(403);
    expect(db.calendarNote.update).not.toHaveBeenCalled();
  });

  test("de grupo: só o autor edita e exclui, mesmo que outro tenha a permissão", async () => {
    entrarComo(gestor, "u2");
    db.calendarNote.findFirst.mockResolvedValue(doGrupo());
    await request(app).put("/calendario/anotacoes/n1").send(corpo({ visibility: "GRUPO", groupIds: ["g1"] })).expect(403);
    await request(app).delete("/calendario/anotacoes/n1").expect(403);
    expect(db.calendarNote.update).not.toHaveBeenCalled();
  });

  test("de grupo: um membro que só vê marca como concluída", async () => {
    entrarComo(soVer, "u2");
    db.calendarNote.findFirst.mockResolvedValue(doGrupo());
    await request(app).post("/calendario/anotacoes/n1/conclusao").send({ done: true }).expect(200);
    expect(db.calendarNote.update.mock.calls[0][0].data).toMatchObject({ doneById: "u2" });
  });

  test("só o autor tira uma anotação do público", async () => {
    entrarComo(gestor, "u2");
    await request(app).put("/calendario/anotacoes/n1").send(corpo({ visibility: "PRIVADA" })).expect(403);
    expect(db.calendarNote.update).not.toHaveBeenCalled();
  });

  test("a tela antiga, que não manda a visibilidade, não muda quem vê", async () => {
    db.calendarNote.findFirst.mockResolvedValue(doGrupo());
    await request(app).put("/calendario/anotacoes/n1").send(corpo()).expect(200);
    const gravado = db.calendarNote.update.mock.calls[0][0].data;
    expect(gravado).toMatchObject({ visibility: "GRUPO", sharedGroups: { deleteMany: {}, create: [{ groupId: "g1" }] } });
  });

  test("a ficha diz o que a pessoa pode fazer", async () => {
    entrarComo(soVer, "u2");
    db.calendarNote.findFirst.mockResolvedValue(doGrupo());
    const { body } = await request(app).get("/calendario/anotacoes/n1").expect(200);
    expect(body).toMatchObject({ visibility: "GRUPO", mine: false, can: { edit: false, remove: false, complete: true } });
    expect(body.sharedGroups).toEqual([{ id: "g1", name: "Cozinha" }]);
  });
});

describe("contornos", () => {
  const semExcluir = { canView: true, canCreate: true, canEdit: true };

  test("sem poder excluir, o autor não recolhe para \"só eu\" o que era compartilhado (para depois apagar)", async () => {
    entrarComo(semExcluir);
    for (const nota of [publica(), doGrupo()]) {
      db.calendarNote.findFirst.mockResolvedValue(nota);
      await request(app).put("/calendario/anotacoes/n1").send(corpo({ visibility: "PRIVADA" })).expect(403);
    }
    expect(db.calendarNote.update).not.toHaveBeenCalled();
  });

  test("série encerrada que volta a ficar ativa conta no teto", async () => {
    entrarComo(soVer);
    db.calendarNote.findFirst.mockResolvedValue(privada({ recurrence: "SEMANAL", recurrenceUntil: new Date("2020-01-31T00:00:00Z") }));
    db.calendarNote.count.mockResolvedValue(50);
    await request(app).put("/calendario/anotacoes/n1").send(corpo({ visibility: "PRIVADA", recurrence: "SEMANAL" })).expect(409);
    expect(db.calendarNote.update).not.toHaveBeenCalled();
  });

  test("editar e excluir só valem se quem vê continua o mesmo de quando foi lida", async () => {
    await request(app).put("/calendario/anotacoes/n1").send(corpo()).expect(200);
    await request(app).delete("/calendario/anotacoes/n1").expect(200);
    for (const [chamada] of db.calendarNote.update.mock.calls) expect(chamada.where).toMatchObject({ visibility: "PUBLICA", deletedAt: null });
    db.calendarNote.update.mockRejectedValue(new Prisma.PrismaClientKnownRequestError("x", { code: "P2025", clientVersion: "5" }));
    for (const pedido of [request(app).put("/calendario/anotacoes/n1").send(corpo()), request(app).delete("/calendario/anotacoes/n1")]) {
      const { body } = await pedido.expect(409);
      expect(body.message).toContain("mudou");
    }
  });
});

describe("auditoria", () => {
  test("lembrete só meu: o histórico não guarda título, categoria nem datas", async () => {
    db.calendarNote.create.mockImplementation(async () => privada({ title: "Assunto reservado" }));
    db.calendarNote.findFirst.mockResolvedValue(privada({ title: "Assunto reservado" }));
    db.calendarNote.update.mockImplementation(async () => privada({ title: "Assunto reservado" }));
    await request(app).post("/calendario/anotacoes").send(corpo({ visibility: "PRIVADA", title: "Assunto reservado" })).expect(201);
    await request(app).put("/calendario/anotacoes/n1").send(corpo({ visibility: "PRIVADA", title: "Assunto reservado" })).expect(200);
    await request(app).delete("/calendario/anotacoes/n1").expect(200);
    const tudo = JSON.stringify(vi.mocked(auditLog).mock.calls.map((c) => c[0]));
    expect(vi.mocked(auditLog)).toHaveBeenCalledTimes(3);
    expect(tudo).not.toContain("Assunto reservado");
    expect(tudo).not.toContain("cat1");
    expect(tudo).not.toContain("2026-12-07");
  });
  test("anotação de grupo: o histórico guarda só quem vê, sem título, categoria nem datas", async () => {
    const reservada = () => doGrupo({ title: "Assunto do grupo" });
    db.calendarNote.create.mockImplementation(async () => reservada());
    db.calendarNote.findFirst.mockResolvedValue(reservada());
    db.calendarNote.update.mockImplementation(async () => reservada());
    const envio = corpo({ visibility: "GRUPO", groupIds: ["g1"], title: "Assunto do grupo" });
    await request(app).post("/calendario/anotacoes").send(envio).expect(201);
    await request(app).put("/calendario/anotacoes/n1").send(envio).expect(200);
    await request(app).post("/calendario/anotacoes/n1/conclusao").send({ done: true }).expect(200);
    await request(app).delete("/calendario/anotacoes/n1").expect(200);
    const chamadas = vi.mocked(auditLog).mock.calls.map((c) => c[0]);
    expect(chamadas).toHaveLength(4);
    const tudo = JSON.stringify(chamadas);
    for (const texto of ["Assunto do grupo", "cat1", "2026-12-07"]) expect(tudo).not.toContain(texto);
    expect(chamadas[0].newValue).toEqual({ id: "n1", visibility: "GRUPO", groupIds: ["g1"], userIds: [] });
    expect(chamadas[2].newValue).toEqual({ done: true });
  });
});

describe("grupos e pessoas", () => {
  const grupo = { name: "Cozinha", isActive: true, userIds: ["u2"] };

  test("quem só vê não lista grupos nem pessoas", async () => {
    entrarComo(soVer);
    await request(app).get("/calendario/grupos").expect(403);
    await request(app).get("/calendario/pessoas").expect(403);
  });

  test("quem anota escolhe: pessoas ativas só com id e nome", async () => {
    const { body } = await request(app).get("/calendario/pessoas").expect(200);
    expect(db.user.findMany.mock.calls[0][0]).toMatchObject({ where: { isActive: true }, select: { id: true, name: true } });
    expect(Object.keys(body.pessoas[0]).sort()).toEqual(["id", "name"]);
    await request(app).get("/calendario/grupos").expect(200);
  });

  test("só quem administra o Calendário cria ou altera grupo", async () => {
    await request(app).post("/calendario/grupos").send(grupo).expect(403);
    await request(app).put("/calendario/grupos/g1").send(grupo).expect(403);
  });

  test("cria o grupo com a chave sem acento e os membros", async () => {
    entrarComo(gestor);
    db.calendarGroup.create.mockImplementation(async () => ({ id: "g2", name: "Salão", isActive: true, members: [{ userId: "u2" }] }));
    await request(app).post("/calendario/grupos").send({ ...grupo, name: "Salão" }).expect(201);
    expect(db.calendarGroup.create.mock.calls[0][0].data).toMatchObject({ name: "Salão", nameKey: "salao", members: { create: [{ userId: "u2" }] } });
  });

  test.each([["sem nome", { name: " " }], ["membro repetido em excesso", { userIds: Array.from({ length: 101 }, (_, i) => `u${i}`) }]])("recusa grupo %s", async (_n, campos) => {
    entrarComo(gestor);
    await request(app).post("/calendario/grupos").send({ ...grupo, ...campos }).expect(400);
  });
});
