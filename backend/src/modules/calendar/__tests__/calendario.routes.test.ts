import { Prisma } from "@prisma/client";
import express from "express";
import "express-async-errors";
import request from "supertest";
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../../config/database.js", () => {
  const prisma: Record<string, unknown> = {
    calendarCategory: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    calendarNote: { findMany: vi.fn(), findFirst: vi.fn(), count: vi.fn(), create: vi.fn(), update: vi.fn() },
    reservationArea: { findMany: vi.fn(), findUnique: vi.fn() },
    calendarNoteCompletion: { upsert: vi.fn(), deleteMany: vi.fn(), findUnique: vi.fn() },
    calendarDate: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    user: { findMany: vi.fn(async () => [{ id: "u1", name: "Operador" }]) },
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
import { calendarioRouter } from "../calendario.routes.js";
import { categoria, corpo, dia, registro } from "./apoio.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = express();
app.use(express.json());
app.use(requireMenuAccess);
app.use("/calendario", calendarioRouter);
app.use((_e: unknown, _q: express.Request, res: express.Response, _n: express.NextFunction) => { res.status(500).json({ message: "erro" }); });

type Linha = { menuId: string; canView?: boolean; canCreate?: boolean; canEdit?: boolean; canDelete?: boolean; canAdmin?: boolean };
const linha = ({ menuId, ...f }: Linha) => ({
  menuId, accessLevel: "NONE", canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAdmin: false, ...f,
});
const entrarComo = (role: string, permissoes: Linha[] = []) => {
  vi.mocked(getSessionUser).mockResolvedValue({ id: "u1", name: "Operador", email: "o@x", role, mustChangePassword: false } as never);
  db.$queryRaw.mockImplementation(async (sql: TemplateStringsArray) => (sql.join(" ").includes("RoleMenuPermission") ? permissoes.map(linha) : []));
};
const erroPrisma = (code: string) => new Prisma.PrismaClientKnownRequestError("x", { code, clientVersion: "5" });

beforeEach(() => {
  vi.clearAllMocks();
  entrarComo("ADMIN");
  db.calendarCategory.findUnique.mockResolvedValue(categoria);
  db.calendarCategory.findMany.mockResolvedValue([categoria]);
  db.calendarDate.findMany.mockResolvedValue([]);
  db.reservationArea.findMany.mockResolvedValue([{ id: "a1", name: "Varanda", isActive: true }]);
  db.reservationArea.findUnique.mockResolvedValue({ id: "a1", isActive: true });
  db.calendarNote.findMany.mockResolvedValue([]);
  db.calendarNote.count.mockResolvedValue(0);
  db.calendarNote.findFirst.mockResolvedValue(registro());
  db.calendarNote.create.mockImplementation(async ({ data }: { data: object }) => registro(data as Record<string, unknown>));
  db.calendarNote.update.mockImplementation(async ({ data }: { data: object }) => registro(data as Record<string, unknown>));
});

describe("acesso", () => {
  test.each(["/calendario/anotacoes?inicio=2026-12-01&fim=2026-12-31", "/calendario/opcoes", "/calendario/datas"])("sem sessão: 401 em %s", async (rota) => {
    vi.mocked(getSessionUser).mockResolvedValue(null as never);
    await request(app).get(rota).expect(401);
  });

  test("sem permissão no módulo: 403", async () => {
    entrarComo("VISUALIZACAO");
    await request(app).get("/calendario/opcoes").expect(403);
  });

  test("só ver: lê, mas não anota", async () => {
    entrarComo("VISUALIZACAO", [{ menuId: "calendar", canView: true }]);
    await request(app).get("/calendario/opcoes").expect(200);
    await request(app).post("/calendario/anotacoes").send(corpo()).expect(403);
    await request(app).delete("/calendario/anotacoes/n1").expect(403);
    expect(db.calendarNote.create).not.toHaveBeenCalled();
  });

  test("quem anota não mexe em categorias nem datas", async () => {
    entrarComo("GESTAO_COMPLETA", [{ menuId: "calendar", canView: true, canCreate: true, canEdit: true, canDelete: true }]);
    await request(app).post("/calendario/anotacoes").send(corpo()).expect(201);
    await request(app).post("/calendario/categorias").send({}).expect(403);
    await request(app).put("/calendario/datas/d1").send({}).expect(403);
  });
});

describe("anotações", () => {
  test("cria registrando o autor e a auditoria sem o texto livre", async () => {
    const resposta = await request(app).post("/calendario/anotacoes").send(corpo({ description: "texto livre", title: "  Dedetização  " })).expect(201);
    expect(db.calendarNote.create.mock.calls[0][0].data).toMatchObject({ title: "Dedetização", createdById: "u1", startDate: dia("2026-12-07") });
    expect(resposta.body).toMatchObject({ id: "n1", startDate: "2026-12-07", createdByName: "Operador" });
    expect(JSON.stringify(vi.mocked(auditLog).mock.calls[0][0])).not.toContain("texto livre");
  });

  test("criação rápida: só título, categoria e data", async () => {
    await request(app).post("/calendario/anotacoes").send({ title: "Reunião", categoryId: "cat1", startDate: "2026-12-07" }).expect(201);
    expect(db.calendarNote.create.mock.calls[0][0].data).toMatchObject({
      endDate: dia("2026-12-07"), allDay: true, shift: "DIA_TODO", priority: "NORMAL", recurrence: "NENHUMA", showOnBoard: false,
    });
  });

  test("item das 23h30 é gravado no próprio dia", async () => {
    await request(app).post("/calendario/anotacoes").send(corpo({ allDay: false, startTime: "23:30", endTime: "23:59", startDate: "2026-12-31", endDate: "2026-12-31" })).expect(201);
    expect(db.calendarNote.create.mock.calls[0][0].data).toMatchObject({ startDate: dia("2026-12-31"), startTime: "23:30" });
  });

  test.each([
    ["sem título", { title: " " }],
    ["data que não existe", { startDate: "2026-02-30", endDate: "2026-02-30" }],
    ["fim antes do início", { endDate: "2026-12-06" }],
    ["período longo demais", { endDate: "2028-01-01" }],
    ["horário inválido", { allDay: false, startTime: "24:00" }],
    ["fim do horário antes do início no mesmo dia", { allDay: false, startTime: "15:00", endTime: "14:00" }],
    ["sem horário quando não é o dia inteiro", { allDay: false, startTime: null }],
    ["dias da semana fora da recorrência semanal", { weekdays: [1] }],
    ["data final de recorrência antes do início", { recurrence: "SEMANAL", recurrenceUntil: "2026-12-01" }],
    ["semanal que dura mais de uma semana", { recurrence: "SEMANAL", endDate: "2026-12-14" }],
    ["campo desconhecido", { createdById: "outro" }],
    ["caractere nulo no título", { title: "ab\u0000c" }],
    ["caractere de controle na descrição", { description: "ab\u0007c" }],
    ["série semanal sem nenhuma ocorrência", { recurrence: "SEMANAL", weekdays: [5], recurrenceUntil: "2026-12-09" }],
    ["semanal que se sobrepõe a si mesma", { recurrence: "SEMANAL", weekdays: [1, 2], endDate: "2026-12-09" }],
    ["semanal que se sobrepõe na virada da semana", { recurrence: "SEMANAL", weekdays: [1, 6], endDate: "2026-12-09" }],
  ])("recusa %s", async (_nome, campos) => {
    await request(app).post("/calendario/anotacoes").send(corpo(campos)).expect(400);
    expect(db.calendarNote.create).not.toHaveBeenCalled();
  });

  test("semanal de dois dias com intervalo que não se sobrepõe é aceita", async () => {
    await request(app).post("/calendario/anotacoes").send(corpo({ recurrence: "SEMANAL", weekdays: [1, 4], endDate: "2026-12-09" })).expect(201);
  });

  test("virar recorrente apaga a conclusão antiga, e a ficha de uma série não aparece concluída", async () => {
    db.calendarNote.findFirst.mockResolvedValue(registro({ recurrence: "SEMANAL", doneAt: new Date(), doneById: "u1" }));
    const { body } = await request(app).get("/calendario/anotacoes/n1").expect(200);
    expect(body).toMatchObject({ done: false, doneByName: null });
    await request(app).put("/calendario/anotacoes/n1").send(corpo({ recurrence: "SEMANAL" })).expect(200);
    expect(db.calendarNote.update.mock.calls[0][0].data).toMatchObject({ doneAt: null, doneById: null });
  });

  test("editar sem recorrência preserva a conclusão", async () => {
    await request(app).put("/calendario/anotacoes/n1").send(corpo()).expect(200);
    expect(db.calendarNote.update.mock.calls[0][0].data).not.toHaveProperty("doneAt");
  });

  test("descrição com quebra de linha e tabulação é aceita", async () => {
    await request(app).post("/calendario/anotacoes").send(corpo({ description: "linha 1\nlinha 2\tfim" })).expect(201);
  });

  test("a listagem não repete a descrição a cada ocorrência; só avisa que há", async () => {
    db.calendarNote.findMany.mockResolvedValue([registro({ recurrence: "SEMANAL", description: "texto longo" })]);
    const { body } = await request(app).get("/calendario/anotacoes?inicio=2026-12-07&fim=2026-12-20").expect(200);
    expect(body.itens).toHaveLength(2);
    expect(body.itens[0]).toMatchObject({ hasDescription: true });
    expect(JSON.stringify(body)).not.toContain("texto longo");
  });

  test("há um teto de séries recorrentes ativas", async () => {
    db.calendarNote.count.mockResolvedValue(200);
    const { body } = await request(app).post("/calendario/anotacoes").send(corpo({ recurrence: "SEMANAL" })).expect(409);
    expect(body.message).toContain("200");
    await request(app).put("/calendario/anotacoes/n1").send(corpo({ recurrence: "SEMANAL" })).expect(409);
    await request(app).post("/calendario/anotacoes").send(corpo()).expect(201);
  });

  test("editar uma série já ativa não esbarra no teto", async () => {
    db.calendarNote.count.mockResolvedValue(200);
    db.calendarNote.findFirst.mockResolvedValue(registro({ recurrence: "SEMANAL" }));
    await request(app).put("/calendario/anotacoes/n1").send(corpo({ recurrence: "SEMANAL" })).expect(200);
  });

  test("a ficha traz só as conclusões mais recentes", async () => {
    await request(app).get("/calendario/anotacoes/n1").expect(200);
    expect(db.calendarNote.findFirst.mock.calls[0][0].include.completions).toEqual({ orderBy: { date: "desc" }, take: 100 });
  });

  test("a ocorrência pedida entra na ficha mesmo fora das conclusões mais recentes", async () => {
    db.calendarNote.findFirst.mockResolvedValue(registro({ recurrence: "SEMANAL", completions: [{ date: dia("2026-12-14"), userId: "u1" }] }));
    db.calendarNoteCompletion.findUnique.mockResolvedValue({ date: dia("2026-03-02") });
    const { body } = await request(app).get("/calendario/anotacoes/n1?ocorrencia=2026-03-02").expect(200);
    expect(body.completedDates).toEqual(["2026-03-02", "2026-12-14"]);
    expect(db.calendarNoteCompletion.findUnique.mock.calls[0][0].where).toEqual({ noteId_date: { noteId: "n1", date: dia("2026-03-02") } });
  });

  test("ocorrência mal escrita é ignorada, sem consultar", async () => {
    await request(app).get("/calendario/anotacoes/n1?ocorrencia=ontem").expect(200);
    expect(db.calendarNoteCompletion.findUnique).not.toHaveBeenCalled();
  });

  test("categoria inexistente ou desativada não recebe anotação nova", async () => {
    db.calendarCategory.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...categoria, isActive: false });
    await request(app).post("/calendario/anotacoes").send(corpo()).expect(400);
    await request(app).post("/calendario/anotacoes").send(corpo()).expect(400);
  });

  test("lista as ocorrências do período, com a conclusão de cada uma, sem as excluídas", async () => {
    db.calendarNote.findMany.mockResolvedValue([
      registro({ recurrence: "SEMANAL", completions: [{ date: dia("2026-12-14"), userId: "u1" }] }),
    ]);
    const { body } = await request(app).get("/calendario/anotacoes?inicio=2026-12-07&fim=2026-12-20").expect(200);
    expect(db.calendarNote.findMany.mock.calls[0][0].where.deletedAt).toBeNull();
    expect(body.itens.map((i: { date: string; done: boolean }) => [i.date, i.done])).toEqual([["2026-12-07", false], ["2026-12-14", true]]);
  });

  test.each(["", "?inicio=2026-12-01", "?inicio=2026-12-01&fim=2027-02-01", "?inicio=2026-12-31&fim=2026-12-01"])("período inválido (%s): 400", async (query) => {
    await request(app).get(`/calendario/anotacoes${query}`).expect(400);
  });

  test("aceita 62 dias", async () => {
    await request(app).get("/calendario/anotacoes?inicio=2026-12-01&fim=2027-01-31").expect(200);
  });

  test("edição pede a anotação inteira, para campo esquecido não apagar dado", async () => {
    const { description: _fora, ...faltando } = corpo();
    await request(app).put("/calendario/anotacoes/n1").send(faltando).expect(400);
    await request(app).put("/calendario/anotacoes/n1").send(corpo({ title: "Novo" })).expect(200);
    expect(db.calendarNote.update.mock.calls[0][0].data).toMatchObject({ title: "Novo", updatedById: "u1" });
  });

  test("categoria desativada não impede editar a anotação que já a usa", async () => {
    db.calendarCategory.findUnique.mockResolvedValue({ ...categoria, isActive: false });
    await request(app).put("/calendario/anotacoes/n1").send(corpo()).expect(200);
  });

  test("excluir só marca; a excluída vira 404", async () => {
    await request(app).delete("/calendario/anotacoes/n1").expect(200);
    expect(db.calendarNote.update.mock.calls[0][0].data).toMatchObject({ deletedById: "u1", deletedAt: expect.any(Date) });
    db.calendarNote.findFirst.mockResolvedValue(null);
    await request(app).get("/calendario/anotacoes/n1").expect(404);
    await request(app).put("/calendario/anotacoes/n1").send(corpo()).expect(404);
    await request(app).delete("/calendario/anotacoes/n1").expect(404);
  });

  test("conclui uma anotação sem recorrência", async () => {
    await request(app).post("/calendario/anotacoes/n1/conclusao").send({ done: true }).expect(200);
    expect(db.calendarNote.update.mock.calls[0][0].data).toMatchObject({ doneById: "u1", doneAt: expect.any(Date) });
    await request(app).post("/calendario/anotacoes/n1/conclusao").send({ done: false }).expect(200);
    expect(db.calendarNote.update.mock.calls[1][0].data).toMatchObject({ doneById: null, doneAt: null });
  });

  test("recorrente: conclui só a ocorrência informada, e só se ela existir", async () => {
    db.calendarNote.findFirst.mockResolvedValue(registro({ recurrence: "SEMANAL" }));
    await request(app).post("/calendario/anotacoes/n1/conclusao").send({ done: true }).expect(400);
    await request(app).post("/calendario/anotacoes/n1/conclusao").send({ done: true, date: "2026-12-08" }).expect(400);
    await request(app).post("/calendario/anotacoes/n1/conclusao").send({ done: true, date: "2026-12-14" }).expect(200);
    expect(db.calendarNoteCompletion.upsert.mock.calls[0][0].create).toEqual({ noteId: "n1", date: dia("2026-12-14"), userId: "u1" });
    await request(app).post("/calendario/anotacoes/n1/conclusao").send({ done: false, date: "2026-12-14" }).expect(200);
    expect(db.calendarNoteCompletion.deleteMany).toHaveBeenCalledWith({ where: { noteId: "n1", date: dia("2026-12-14") } });
    expect(db.calendarNote.update).not.toHaveBeenCalled();
  });

  test("id estranho nem chega ao banco", async () => {
    await request(app).get("/calendario/anotacoes/a%27b").expect(404);
    expect(db.calendarNote.findFirst).not.toHaveBeenCalled();
  });
});

describe("categorias", () => {
  const nova = { name: "Vistoria", color: "#123456", icon: "wrench", effect: "NENHUM", isActive: true, sortOrder: 11 };

  test("cria com a chave do nome sem acento", async () => {
    db.calendarCategory.create.mockImplementation(async ({ data }: { data: object }) => ({ ...categoria, ...data }));
    const { body } = await request(app).post("/calendario/categorias").send({ ...nova, name: "Inspeção" }).expect(201);
    expect(db.calendarCategory.create.mock.calls[0][0].data.nameKey).toBe("inspecao");
    expect(body.nameKey).toBeUndefined();
  });

  test.each([["cor", { color: "azul" }], ["ícone fora da lista", { icon: "<svg>" }], ["efeito", { effect: "APAGAR" }]])("recusa %s inválido(a)", async (_n, campos) => {
    await request(app).post("/calendario/categorias").send({ ...nova, ...campos }).expect(400);
  });

  test("recusa nome sem nenhuma letra ou número", async () => {
    await request(app).post("/calendario/categorias").send({ ...nova, name: "!!" }).expect(400);
  });

  test("a auditoria da edição guarda o que havia antes", async () => {
    db.calendarCategory.update.mockImplementation(async ({ data }: { data: object }) => ({ ...categoria, ...data }));
    await request(app).put("/calendario/categorias/cat1").send({ ...nova, effect: "DIA_FECHADO" }).expect(200);
    expect(vi.mocked(auditLog).mock.calls[0][0]).toMatchObject({ previousValue: { name: "Lembrete", effect: "NENHUM" }, newValue: { effect: "DIA_FECHADO" } });
  });

  test("nome repetido: 409; inexistente: 404", async () => {
    db.calendarCategory.create.mockRejectedValue(erroPrisma("P2002"));
    await request(app).post("/calendario/categorias").send(nova).expect(409);
    db.calendarCategory.update.mockRejectedValue(erroPrisma("P2025"));
    await request(app).put("/calendario/categorias/zzz").send(nova).expect(404);
  });
});

describe("datas", () => {
  const regra = { name: "Festa da casa", scope: "INTERNA", rule: "FIXA", month: 3, day: 15, isHoliday: false, highDemand: true, isActive: true };
  const gravada = { id: "d1", nameKey: "festa da casa", weekday: null, nth: null, offsetDays: 0, date: null, ...regra };

  test("lista as regras e, com período, as datas resolvidas junto dos feriados", async () => {
    db.calendarDate.findMany.mockResolvedValue([gravada]);
    const semPeriodo = await request(app).get("/calendario/datas").expect(200);
    expect(semPeriodo.body.regras).toHaveLength(1);
    expect(semPeriodo.body.datas).toBeUndefined();
    const { body } = await request(app).get("/calendario/datas?inicio=2027-03-01&fim=2027-03-31").expect(200);
    expect(body.datas.map((d: { data: string; nome: string }) => `${d.data} ${d.nome}`)).toEqual(["2027-03-15 Festa da casa", "2027-03-26 Sexta-feira Santa"]);
  });

  test("a auditoria da edição de uma data guarda o que havia antes", async () => {
    db.calendarDate.findUnique.mockResolvedValue(gravada);
    db.calendarDate.update.mockImplementation(async ({ data }: { data: object }) => ({ ...gravada, ...data }));
    await request(app).put("/calendario/datas/d1").send({ ...regra, isActive: false }).expect(200);
    expect(vi.mocked(auditLog).mock.calls[0][0]).toMatchObject({ previousValue: { isActive: true }, newValue: { isActive: false } });
  });

  test("grava só os campos da regra escolhida", async () => {
    db.calendarDate.create.mockImplementation(async ({ data }: { data: object }) => ({ ...gravada, ...data }));
    await request(app).post("/calendario/datas").send({ ...regra, weekday: 3, nth: 2, date: "2026-01-01" }).expect(201);
    expect(db.calendarDate.create.mock.calls[0][0].data).toMatchObject({ month: 3, day: 15, weekday: null, nth: null, date: null, offsetDays: 0 });
  });

  test.each([
    ["31 de fevereiro", { month: 2, day: 31 }],
    ["fixa sem dia", { day: null }],
    ["dia da semana sem ordem", { rule: "DIA_DA_SEMANA_NO_MES", weekday: 0 }],
    ["única sem data", { rule: "UNICA" }],
  ])("recusa %s", async (_nome, campos) => {
    await request(app).post("/calendario/datas").send({ ...regra, ...campos }).expect(400);
  });
});

describe("ambiente da anotação", () => {
  test("as opções trazem os ambientes das Reservas", async () => {
    const { body } = await request(app).get("/calendario/opcoes").expect(200);
    expect(body.ambientes).toEqual([{ id: "a1", name: "Varanda", isActive: true }]);
  });

  test("grava o ambiente escolhido", async () => {
    await request(app).post("/calendario/anotacoes").send(corpo({ areaId: "a1" })).expect(201);
    expect(db.calendarNote.create.mock.lastCall[0].data).toMatchObject({ areaId: "a1" });
  });

  test.each([["inexistente", null], ["desativado", { id: "a9", isActive: false }]])("recusa ambiente %s", async (_caso, achado) => {
    db.reservationArea.findUnique.mockResolvedValue(achado);
    const { body } = await request(app).post("/calendario/anotacoes").send(corpo({ areaId: "a9" })).expect(400);
    expect(body.message).toBe("Escolha um ambiente ativo.");
    expect(db.calendarNote.create).not.toHaveBeenCalled();
  });

  test("a edição mantém o ambiente que foi desativado depois", async () => {
    db.calendarNote.findFirst.mockResolvedValue(registro({ areaId: "a9" }));
    db.reservationArea.findUnique.mockResolvedValue({ id: "a9", isActive: false });
    await request(app).put("/calendario/anotacoes/n1").send(corpo({ areaId: "a9" })).expect(200);
  });
});
