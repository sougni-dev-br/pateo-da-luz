// Falhas de baixa gravidade da auditoria do Calendário. Dados sempre fictícios (repositório público).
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
    calendarGroup: { findMany: vi.fn(), findUnique: vi.fn(), count: vi.fn() },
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
import { getSessionUser } from "../../security/security-utils.js";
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

type Poderes = { canView?: boolean; canCreate?: boolean; canEdit?: boolean; canDelete?: boolean };
const entrarComo = (poderes: Poderes, userId = "u1") => {
  vi.mocked(getSessionUser).mockResolvedValue({ id: userId, name: "Operador", email: "o@x", role: "VISUALIZACAO", mustChangePassword: false } as never);
  const linha = { menuId: "calendar", accessLevel: "NONE", canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAdmin: false, ...poderes };
  db.$queryRaw.mockImplementation(async (sql: TemplateStringsArray) => (sql.join(" ").includes("RoleMenuPermission") ? [linha] : []));
};
const anota = { canView: true, canCreate: true, canEdit: true, canDelete: true };
const semExcluir = { canView: true, canCreate: true, canEdit: true };
const erroPrisma = (code: string) => new Prisma.PrismaClientKnownRequestError("x", { code, clientVersion: "5" });

const publica = (campos: Record<string, unknown> = {}) => registro({ visibility: "PUBLICA", sharedGroups: [], sharedUsers: [], ...campos });
const doGrupo = (campos: Record<string, unknown> = {}) => registro({ visibility: "GRUPO", sharedGroups: [{ groupId: "g1" }], sharedUsers: [], ...campos });
const grupo = (id: string, membros: string[], isActive = true) => ({ id, name: id, isActive, members: membros.map((userId) => ({ userId })) });

beforeEach(() => {
  vi.clearAllMocks();
  entrarComo(anota);
  db.calendarCategory.findUnique.mockResolvedValue(categoria);
  db.calendarNote.count.mockResolvedValue(0);
  db.calendarNote.findFirst.mockResolvedValue(publica());
  db.calendarNote.update.mockImplementation(async () => publica());
  db.calendarGroup.findMany.mockResolvedValue([grupo("g1", ["u2"])]);
  db.user.findMany.mockResolvedValue([{ id: "u2", name: "Usuário Dois" }]);
});

describe("data que não existe numa série semanal", () => {
  test.each([
    ["no início", { startDate: "2026-02-30", endDate: "2026-02-30" }],
    ["no fim da série", { recurrenceUntil: "2026-02-31" }],
    ["no fim da anotação", { endDate: "2026-12-32" }],
  ])("recusa com 400 (e não 500) %s", async (_nome, campos) => {
    await request(app).post("/calendario/anotacoes").send(corpo({ recurrence: "SEMANAL", weekdays: [1, 4], ...campos })).expect(400);
    await request(app).put("/calendario/anotacoes/n1").send(corpo({ recurrence: "SEMANAL", weekdays: [1, 4], ...campos })).expect(400);
    expect(db.calendarNote.create).not.toHaveBeenCalled();
    expect(db.calendarNote.update).not.toHaveBeenCalled();
  });
});

describe("edição simultânea", () => {
  const lida = "2026-12-01T12:00:00.000Z";

  test("grava só se a anotação continua como a pessoa a leu", async () => {
    await request(app).put("/calendario/anotacoes/n1").send(corpo({ updatedAt: lida })).expect(200);
    expect(db.calendarNote.update.mock.calls[0][0].where).toMatchObject({ id: "n1", updatedAt: new Date(lida) });
    // A data lida nunca vai para o registro como valor novo.
    expect(db.calendarNote.update.mock.calls[0][0].data).not.toHaveProperty("updatedAt");
  });

  test("alguém gravou antes: 409, sem escrever", async () => {
    db.calendarNote.findFirst.mockResolvedValue(publica({ updatedAt: new Date("2026-12-02T09:00:00Z") }));
    const { body } = await request(app).put("/calendario/anotacoes/n1").send(corpo({ updatedAt: lida })).expect(409);
    expect(body.message).toContain("mudou");
    expect(db.calendarNote.update).not.toHaveBeenCalled();
  });

  test("alguém grava entre a leitura e a escrita: 409", async () => {
    db.calendarNote.update.mockRejectedValue(erroPrisma("P2025"));
    await request(app).put("/calendario/anotacoes/n1").send(corpo({ updatedAt: lida })).expect(409);
  });

  test("a tela antiga, sem a data lida, continua gravando", async () => {
    await request(app).put("/calendario/anotacoes/n1").send(corpo()).expect(200);
    expect(db.calendarNote.update.mock.calls[0][0].where).not.toHaveProperty("updatedAt");
  });

  test.each(["ontem", "2026-12-01", 12345, null])("recusa data lida inválida: %j", async (invalida) => {
    await request(app).put("/calendario/anotacoes/n1").send(corpo({ updatedAt: invalida })).expect(400);
    expect(db.calendarNote.update).not.toHaveBeenCalled();
  });

  test("criar não aceita a data lida", async () => {
    await request(app).post("/calendario/anotacoes").send(corpo({ updatedAt: lida })).expect(400);
  });
});

describe("concluir revalida quem vê", () => {
  const filtro = { id: "n1", deletedAt: null, visibility: "GRUPO", AND: [visiveisPara("u2")] };

  test("sem série: a gravação só vale se a anotação continua visível para quem conclui", async () => {
    entrarComo({ canView: true }, "u2");
    db.calendarNote.findFirst.mockResolvedValue(doGrupo());
    await request(app).post("/calendario/anotacoes/n1/conclusao").send({ done: true }).expect(200);
    expect(db.calendarNote.update.mock.calls[0][0].where).toEqual(filtro);
  });

  test("sem série: recolhida no meio, responde 409 e não conclui", async () => {
    entrarComo({ canView: true }, "u2");
    db.calendarNote.findFirst.mockResolvedValue(doGrupo());
    db.calendarNote.update.mockRejectedValue(erroPrisma("P2025"));
    const { body } = await request(app).post("/calendario/anotacoes/n1/conclusao").send({ done: true }).expect(409);
    expect(body.message).toContain("mudou");
  });

  test.each([[true, "upsert"], [false, "deleteMany"]])("série (done=%s): recolhida ou excluída no meio, 409 sem mexer na conclusão", async (done, escrita) => {
    entrarComo({ canView: true }, "u2");
    const serie = doGrupo({ recurrence: "SEMANAL", weekdays: [1] });
    db.calendarNote.findFirst.mockResolvedValueOnce(serie).mockResolvedValueOnce(null);
    await request(app).post("/calendario/anotacoes/n1/conclusao").send({ done, date: "2026-12-14" }).expect(409);
    expect(db.calendarNoteCompletion[escrita]).not.toHaveBeenCalled();
  });

  test("série que continua visível conclui normalmente", async () => {
    entrarComo({ canView: true }, "u2");
    db.calendarNote.findFirst.mockResolvedValue(doGrupo({ recurrence: "SEMANAL", weekdays: [1] }));
    await request(app).post("/calendario/anotacoes/n1/conclusao").send({ done: true, date: "2026-12-14" }).expect(200);
    expect(db.calendarNote.findFirst.mock.calls[1][0].where).toEqual({ ...filtro });
    expect(db.calendarNoteCompletion.upsert).toHaveBeenCalledTimes(1);
  });
});

describe("recolher por grupo vazio", () => {
  const editar = (corpoDaEdicao: Record<string, unknown>) => request(app).put("/calendario/anotacoes/n1").send(corpo({ visibility: "GRUPO", ...corpoDaEdicao }));

  beforeEach(() => db.calendarNote.findFirst.mockResolvedValue(doGrupo()));

  test("sem poder excluir, não troca os destinatários por um grupo sem membros", async () => {
    entrarComo(semExcluir);
    db.calendarGroup.findMany.mockImplementation(async ({ where }: { where: { id: { in: string[] } } }) => (where.id.in.includes("g-vazio") ? [grupo("g-vazio", [])] : [grupo("g1", ["u2"])]));
    await editar({ groupIds: ["g-vazio"] }).expect(403);
    expect(db.calendarNote.update).not.toHaveBeenCalled();
  });

  test("nem por um grupo em que só o próprio autor é membro", async () => {
    entrarComo(semExcluir);
    db.calendarGroup.findMany.mockImplementation(async ({ where }: { where: { id: { in: string[] } } }) => (where.id.in.includes("g2") ? [grupo("g2", ["u1"])] : [grupo("g1", ["u2"])]));
    await editar({ groupIds: ["g2"] }).expect(403);
    expect(db.calendarNote.update).not.toHaveBeenCalled();
  });

  test("grupo que foi desativado depois não conta como alcance", async () => {
    entrarComo(semExcluir);
    // O grupo antigo (g1) está inativo: a consulta de alcance só traz grupos ativos, então não traz nenhum.
    db.calendarGroup.findMany.mockImplementation(async ({ where }: { where: { id: { in: string[] }; isActive?: boolean } }) => {
      if (where.id.in.includes("g1")) return where.isActive ? [] : [grupo("g1", ["u2"], false)];
      return [grupo("g3", [])];
    });
    await editar({ groupIds: ["g3"] }).expect(200);
  });

  test("com poder excluir, ou ainda alcançando alguém, grava", async () => {
    db.calendarGroup.findMany.mockImplementation(async ({ where }: { where: { id: { in: string[] } } }) => (where.id.in.includes("g-vazio") ? [grupo("g-vazio", [])] : [grupo("g1", ["u2"])]));
    await editar({ groupIds: ["g-vazio"] }).expect(200);
    entrarComo(semExcluir);
    db.calendarGroup.findMany.mockResolvedValue([grupo("g1", ["u2"])]);
    await editar({ groupIds: ["g1"], title: "Novo título" }).expect(200);
    expect(db.calendarNote.update).toHaveBeenCalledTimes(2);
  });

  test("quem já não alcançava ninguém segue editando o texto", async () => {
    entrarComo(semExcluir);
    db.calendarGroup.findMany.mockResolvedValue([grupo("g1", [])]);
    await editar({ groupIds: ["g1"], title: "Só o texto" }).expect(200);
  });
});
