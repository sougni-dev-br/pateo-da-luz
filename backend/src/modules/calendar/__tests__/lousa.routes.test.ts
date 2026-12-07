import crypto from "node:crypto";
import express from "express";
import "express-async-errors";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../../config/database.js", () => {
  const lista = () => ({ findMany: vi.fn(), findUnique: vi.fn() });
  const prisma = {
    calendarNote: lista(), calendarDate: lista(), calendarCategory: lista(),
    calendarBoardAccess: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), count: vi.fn(), updateMany: vi.fn() },
    eventEdition: lista(), revenueEntry: lista(), operationDay: lista(), eventSettings: lista(),
    employee: lista(), employeeScheduleDay: lista(), scheduleDayEvent: lista(), payrollItem: lista(), feriasProgramacao: lista(),
    user: lista(),
    $queryRaw: vi.fn(),
  };
  return { prisma };
});
vi.mock("../../security/security-utils.js", () => ({ getSessionUser: vi.fn(), auditLog: vi.fn(), requestIp: vi.fn(() => "127.0.0.1") }));

import { prisma } from "../../../config/database.js";
import { requireMenuAccess } from "../../security/menu-permissions.js";
import { auditLog, getSessionUser } from "../../security/security-utils.js";
import { calendarioRouter } from "../calendario.routes.js";
import { lousaPublicaRouter } from "../lousa-publica.routes.js";
import { dia, registro } from "./apoio.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = express();
app.use("/public/calendario", lousaPublicaRouter);
app.use(requireMenuAccess);
app.use(express.json());
app.use("/calendario", calendarioRouter);
app.use((_e: unknown, _q: express.Request, res: express.Response, _n: express.NextFunction) => { res.status(500).json({ message: "erro" }); });

const CODIGO = "a".repeat(43);
const hashDe = (codigo: string) => crypto.createHash("sha256").update(codigo).digest("hex");
const AGORA = new Date("2026-12-10T15:00:00Z");
const acesso = (campos: Record<string, unknown> = {}) => ({
  id: "acc1", label: "TV da cozinha", tokenHash: hashDe(CODIGO), createdById: "u1",
  expiresAt: new Date("2027-03-01T00:00:00Z"), revokedAt: null, lastSeenAt: null, createdAt: new Date("2026-12-01T12:00:00Z"), ...campos,
});

const entrarComo = (role: string, menus: string[] = []) => {
  vi.mocked(getSessionUser).mockResolvedValue({ id: "u1", name: "Operador", email: "o@x", role, mustChangePassword: false } as never);
  db.$queryRaw.mockImplementation(async (sql: TemplateStringsArray) => (sql.join(" ").includes("RoleMenuPermission")
    ? menus.map((menuId) => ({ menuId, accessLevel: "NONE", canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAdmin: false }))
    : []));
};
const semSessao = () => vi.mocked(getSessionUser).mockResolvedValue(null as never);

let ip = 0;
/** Cada teste sai de um endereço próprio: o limite de requisições não vaza entre eles. */
const daTv = (query = "", codigo: string | null = CODIGO) => {
  const pedido = request(app).get(`/public/calendario/lousa${query}`).set("cf-connecting-ip", `10.0.0.${ip}`);
  return codigo === null ? pedido : pedido.set("x-lousa-codigo", codigo);
};

const edicao = {
  id: "ed1", title: "Feira Exemplo 2026", coalitionId: null, series: { id: "s1", name: "Feira Exemplo", origin: "CENTRO_CONVENCOES" },
  days: [{ date: dia("2026-12-10"), startTime: "09:00", endTime: "18:00" }],
};

beforeEach(() => {
  ip += 1;
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AGORA);
  semSessao();
  db.$queryRaw.mockResolvedValue([]);
  for (const modelo of Object.values(db) as Array<{ findMany?: ReturnType<typeof vi.fn> }>) modelo.findMany?.mockResolvedValue([]);
  db.eventSettings.findUnique.mockResolvedValue(null);
  db.user.findUnique.mockResolvedValue({ isActive: true, role: "ADMIN" });
  db.calendarBoardAccess.findUnique.mockResolvedValue(acesso());
  db.calendarBoardAccess.updateMany.mockResolvedValue({ count: 1 });
  db.calendarBoardAccess.count.mockResolvedValue(0);
  db.calendarBoardAccess.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => acesso(data));
});
afterEach(() => vi.useRealTimers());

describe("lousa pela TV (código de exibição)", () => {
  test("sem código ou malformado: 401 sem consultar o banco", async () => {
    await daTv("", null).expect(401);
    await daTv("", "curto").expect(401);
    await daTv("", `${"a".repeat(42)}!`).expect(401);
    expect(db.calendarBoardAccess.findUnique).not.toHaveBeenCalled();
  });

  test.each([
    ["desconhecido", null],
    ["revogado", acesso({ revokedAt: new Date("2026-12-09T00:00:00Z") })],
    ["vencido", acesso({ expiresAt: new Date("2026-12-10T14:59:59Z") })],
  ])("código %s: 401, com a mesma resposta", async (_nome, linha) => {
    db.calendarBoardAccess.findUnique.mockResolvedValue(linha);
    const { body } = await daTv().expect(401);
    expect(body).toEqual({ message: "Acesso da lousa inválido ou encerrado." });
    expect(db.calendarNote.findMany).not.toHaveBeenCalled();
  });

  test.each([["desativado", { isActive: false }], ["que não existe mais", null]])("código de quem foi %s: 401", async (_nome, criador) => {
    db.user.findUnique.mockResolvedValue(criador);
    await daTv().expect(401);
    expect(db.user.findUnique).toHaveBeenCalledWith({ where: { id: "u1" }, select: { isActive: true, role: true } });
    expect(db.calendarNote.findMany).not.toHaveBeenCalled();
  });

  test("código de quem perdeu o acesso ao Modo Lousa: 401; com o acesso, 200", async () => {
    db.user.findUnique.mockResolvedValue({ isActive: true, role: "VISUALIZACAO" });
    db.$queryRaw.mockImplementation(async (sql: TemplateStringsArray) => (sql.join(" ").includes("RoleMenuPermission")
      ? [{ menuId: "calendar", accessLevel: "NONE", canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: false, canAdmin: false }]
      : []));
    await daTv().expect(401);
    expect(db.calendarNote.findMany).not.toHaveBeenCalled();
    db.$queryRaw.mockImplementation(async (sql: TemplateStringsArray) => (sql.join(" ").includes("RoleMenuPermission")
      ? [{ menuId: "calendar-board", accessLevel: "NONE", canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAdmin: false }]
      : []));
    ip += 1;
    await daTv().expect(200);
  });

  test("procura pelo hash, nunca pelo código; sem cache", async () => {
    const resposta = await daTv().expect(200);
    expect(db.calendarBoardAccess.findUnique).toHaveBeenCalledWith({ where: { tokenHash: hashDe(CODIGO) } });
    expect(resposta.headers["cache-control"]).toBe("no-store");
  });

  test("anota o último uso no máximo uma vez por minuto", async () => {
    await daTv().expect(200);
    expect(db.calendarBoardAccess.updateMany).toHaveBeenCalledWith({ where: { id: "acc1" }, data: { lastSeenAt: AGORA } });
    db.calendarBoardAccess.updateMany.mockClear();
    db.calendarBoardAccess.findUnique.mockResolvedValue(acesso({ lastSeenAt: new Date("2026-12-10T14:59:30Z") }));
    await daTv().expect(200);
    expect(db.calendarBoardAccess.updateMany).not.toHaveBeenCalled();
  });

  test("muitas tentativas do mesmo endereço: 429", async () => {
    for (let i = 0; i < 60; i += 1) await daTv("", null).expect(401);
    await daTv().expect(429);
  });

  test("o código não abre nenhuma outra rota", async () => {
    await request(app).get("/calendario?inicio=2026-12-01&fim=2026-12-31").set("x-lousa-codigo", CODIGO).expect(401);
    await request(app).get("/calendario/lousa").set("x-lousa-codigo", CODIGO).expect(401);
    await request(app).get("/calendario/lousa/acessos").set("x-lousa-codigo", CODIGO).expect(401);
  });
});

describe("o que a lousa mostra", () => {
  beforeEach(() => {
    db.calendarNote.findMany.mockResolvedValue([
      registro({ id: "n1", title: "Entrega liberada", showOnBoard: true, startDate: dia("2026-12-10"), endDate: dia("2026-12-10"), areaId: "area-interna" }),
      registro({ id: "n2", title: "Anotação reservada", showOnBoard: false, startDate: dia("2026-12-10"), endDate: dia("2026-12-10") }),
    ]);
    db.eventEdition.findMany.mockResolvedValue([edicao]);
    db.employee.findMany.mockResolvedValue([{ id: "e1", firstName: "Pessoa", lastName: "Fictícia", displayName: null, terminationDate: null }]);
    db.employeeScheduleDay.findMany.mockResolvedValue([{ employeeId: "e1", date: dia("2026-12-10"), type: "FOLGA" }]);
    db.scheduleDayEvent.findMany.mockResolvedValue([{ date: dia("2026-12-10"), size: "GRANDE" }]);
  });

  test("só anotações liberadas, eventos, datas e o porte; sem pessoas, links, ids, alertas ou previsão", async () => {
    const { body } = await daTv().expect(200);
    expect(Object.keys(body).sort()).toEqual(["falhas", "fim", "geradoEm", "hoje", "inicio", "itens", "porte", "visao"]);
    expect(body.itens.map((i: { titulo: string }) => i.titulo)).toEqual(["Entrega liberada", "Feira Exemplo"]);
    for (const item of body.itens) {
      expect(Object.keys(item).sort()).toEqual(["cor", "diaInteiro", "fim", "inicio", "origem", "prioridade", "status", "tipo", "titulo", "turno"]);
    }
    expect(body.porte).toEqual([{ data: "2026-12-10", tamanho: "GRANDE" }]);
    expect(body.falhas).toEqual([]);
    const texto = JSON.stringify(body);
    for (const proibido of ["Anotação reservada", "Pessoa", "Folga", "area-interna", "/rh/", "/calendario?"]) expect(texto).not.toContain(proibido);
    expect(db.employee.findMany).not.toHaveBeenCalled();
    expect(db.payrollItem.findMany).not.toHaveBeenCalled();
  });

  test("não calcula a previsão de almoço, que a TV descarta: só a consulta dos eventos do período", async () => {
    await daTv().expect(200);
    expect(db.eventSettings.findUnique).not.toHaveBeenCalled();
    expect(db.eventEdition.findMany).toHaveBeenCalledTimes(1);
  });

  test("grupo com pacote aparece com o nome cadastrado, como no Calendário", async () => {
    db.eventEdition.findMany.mockResolvedValue([{ ...edicao, series: { id: "s2", name: "Associação Fictícia", origin: "GRUPO" } }]);
    const { body } = await daTv().expect(200);
    expect(body.itens.map((i: { titulo: string }) => i.titulo)).toEqual(["Entrega liberada", "Associação Fictícia"]);
  });

  test("data interna não vai para a TV; as comemorativas vão", async () => {
    const regra = { rule: "UNICA", month: null, day: null, weekday: null, nth: null, offsetDays: null, date: dia("2026-12-10"), isHoliday: false, highDemand: false, isActive: true };
    db.calendarDate.findMany.mockResolvedValue([
      { ...regra, id: "d1", name: "Reunião reservada", scope: "INTERNA" },
      { ...regra, id: "d2", name: "Dia comemorativo fictício", scope: "COMEMORATIVA" },
    ]);
    const { body } = await daTv().expect(200);
    const titulos = body.itens.map((i: { titulo: string }) => i.titulo);
    expect(titulos).toContain("Dia comemorativo fictício");
    expect(titulos).not.toContain("Reunião reservada");
  });

  test("o período é o servidor que escolhe: semana de hoje, ou a grade do mês", async () => {
    const semana = await daTv("?inicio=2020-01-01&fim=2030-01-01").expect(200);
    expect([semana.body.visao, semana.body.inicio, semana.body.fim]).toEqual(["semana", "2026-12-06", "2026-12-12"]);
    const mes = await daTv("?visao=mes").expect(200);
    expect([mes.body.visao, mes.body.inicio, mes.body.fim]).toEqual(["mes", "2026-11-29", "2027-01-02"]);
    await daTv("?visao=ano").expect(400);
  });

  test("à noite, hoje continua sendo o dia de São Paulo", async () => {
    vi.setSystemTime(new Date("2026-12-13T01:30:00Z"));
    const { body } = await daTv().expect(200);
    expect([body.hoje, body.inicio, body.fim]).toEqual(["2026-12-12", "2026-12-06", "2026-12-12"]);
  });

  test("uma fonte com defeito é avisada e as outras seguem", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    db.eventEdition.findMany.mockRejectedValue(new Error("coluna secreta"));
    const { body } = await daTv().expect(200);
    expect(body.falhas).toEqual(["Painel de eventos"]);
    expect(body.itens.map((i: { titulo: string }) => i.titulo)).toEqual(["Entrega liberada"]);
    expect(JSON.stringify(body)).not.toContain("secreta");
    log.mockRestore();
  });
});

describe("lousa e acessos para quem está logado", () => {
  test("ver a lousa pede o módulo da lousa", async () => {
    entrarComo("VISUALIZACAO", ["calendar"]);
    await request(app).get("/calendario/lousa").expect(403);
    entrarComo("VISUALIZACAO", ["calendar-board"]);
    await request(app).get("/calendario/lousa").expect(200);
    await request(app).get("/calendario/lousa/acessos").expect(403);
    await request(app).post("/calendario/lousa/acessos").send({ label: "TV" }).expect(403);
    await request(app).post("/calendario/lousa/acessos/acc1/revogar").send({}).expect(403);
    expect(db.calendarBoardAccess.create).not.toHaveBeenCalled();
  });

  test("gerar: devolve o código uma vez, grava só o hash e vale 90 dias", async () => {
    entrarComo("ADMIN");
    const { body, headers } = await request(app).post("/calendario/lousa/acessos").send({ label: "  TV da cozinha  " }).expect(201);
    expect(body.codigo).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const gravado = db.calendarBoardAccess.create.mock.calls[0][0].data;
    expect(gravado.tokenHash).toBe(hashDe(body.codigo));
    expect(gravado.label).toBe("TV da cozinha");
    expect(gravado.expiresAt).toEqual(new Date("2027-03-10T15:00:00Z"));
    expect(JSON.stringify(gravado)).not.toContain(body.codigo);
    expect(JSON.stringify(body.acesso)).not.toContain(gravado.tokenHash);
    expect(headers["cache-control"]).toBe("no-store");
    const auditoria = JSON.stringify(vi.mocked(auditLog).mock.calls);
    expect(auditoria).not.toContain(body.codigo);
    expect(auditoria).not.toContain(gravado.tokenHash);
  });

  test.each([{}, { label: "" }, { label: "x".repeat(61) }, { label: "TV", expiresAt: "2099-01-01" }])("recusa gerar com %j", async (corpoRuim) => {
    entrarComo("ADMIN");
    await request(app).post("/calendario/lousa/acessos").send(corpoRuim).expect(400);
    expect(db.calendarBoardAccess.create).not.toHaveBeenCalled();
  });

  test("no máximo 10 acessos ativos", async () => {
    entrarComo("ADMIN");
    db.calendarBoardAccess.count.mockResolvedValue(10);
    await request(app).post("/calendario/lousa/acessos").send({ label: "TV" }).expect(409);
    expect(db.calendarBoardAccess.create).not.toHaveBeenCalled();
  });

  test("link de quem foi desativado aparece como parado", async () => {
    entrarComo("ADMIN");
    db.calendarBoardAccess.findMany.mockResolvedValueOnce([acesso()]).mockResolvedValueOnce([]);
    db.user.findMany.mockResolvedValue([{ id: "u1", isActive: false, role: "ADMIN" }]);
    const { body } = await request(app).get("/calendario/lousa/acessos").expect(200);
    expect(body.acessos[0].situacao).toBe("sem-responsavel");
  });

  test("link de quem perdeu o acesso ao Modo Lousa também aparece como parado", async () => {
    entrarComo("ADMIN");
    db.calendarBoardAccess.findMany.mockResolvedValueOnce([acesso(), acesso({ id: "acc2", createdById: "u2" })]).mockResolvedValueOnce([]);
    db.user.findMany.mockResolvedValue([{ id: "u1", isActive: true, role: "ADMIN" }, { id: "u2", isActive: true, role: "VISUALIZACAO" }]);
    const { body } = await request(app).get("/calendario/lousa/acessos").expect(200);
    expect(body.acessos.map((a: { situacao: string }) => a.situacao)).toEqual(["ativo", "sem-responsavel"]);
  });

  test("listar não devolve o hash e diz a situação", async () => {
    entrarComo("ADMIN");
    db.user.findMany.mockResolvedValue([{ id: "u1", isActive: true, role: "ADMIN" }]);
    db.calendarBoardAccess.findMany.mockResolvedValueOnce([acesso()]).mockResolvedValueOnce([
      acesso({ id: "acc2", revokedAt: new Date("2026-12-05T00:00:00Z") }), acesso({ id: "acc3", expiresAt: new Date("2026-12-01T00:00:00Z") }),
    ]);
    const { body } = await request(app).get("/calendario/lousa/acessos").expect(200);
    expect(body.acessos.map((a: { situacao: string }) => a.situacao)).toEqual(["ativo", "revogado", "vencido"]);
    expect(JSON.stringify(body)).not.toContain(hashDe(CODIGO));
    // Os ativos vêm todos: um link que ainda vale nunca some da lista por causa do histórico.
    const [ativos, encerrados] = db.calendarBoardAccess.findMany.mock.calls.map((c: unknown[]) => c[0]);
    expect(ativos.where).toEqual({ revokedAt: null, expiresAt: { gt: AGORA } });
    expect(ativos.take).toBeUndefined();
    expect(encerrados.where).toEqual({ OR: [{ revokedAt: { not: null } }, { expiresAt: { lte: AGORA } }] });
    expect(encerrados.take).toBe(20);
  });

  test("revogar marca a hora uma vez só; desconhecido é 404", async () => {
    entrarComo("ADMIN");
    await request(app).post("/calendario/lousa/acessos/acc1/revogar").send({}).expect(200);
    expect(db.calendarBoardAccess.updateMany).toHaveBeenCalledWith({ where: { id: "acc1", revokedAt: null }, data: { revokedAt: AGORA } });
    expect(auditLog).toHaveBeenCalledTimes(1);
    db.calendarBoardAccess.updateMany.mockResolvedValue({ count: 0 });
    db.calendarBoardAccess.findUnique.mockResolvedValue(acesso({ revokedAt: AGORA }));
    await request(app).post("/calendario/lousa/acessos/acc1/revogar").send({}).expect(200);
    expect(auditLog).toHaveBeenCalledTimes(1);
    db.calendarBoardAccess.findUnique.mockResolvedValue(null);
    await request(app).post("/calendario/lousa/acessos/nao-existe/revogar").send({}).expect(404);
  });
});
