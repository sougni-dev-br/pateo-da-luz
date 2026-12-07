import express from "express";
import "express-async-errors";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../../config/database.js", () => {
  const lista = () => ({ findMany: vi.fn(), findUnique: vi.fn() });
  const prisma = {
    calendarNote: lista(), calendarDate: lista(), calendarCategory: lista(),
    eventEdition: lista(), revenueEntry: lista(), operationDay: lista(), eventSettings: lista(),
    reservation: lista(), reservationEvent: lista(), reservationEventInstallment: lista(), reservationSettings: lista(),
    employee: lista(), employeeScheduleDay: lista(), scheduleDayEvent: lista(), payrollItem: lista(), feriasProgramacao: lista(),
    $queryRaw: vi.fn(),
  };
  return { prisma };
});
vi.mock("../../security/security-utils.js", () => ({ getSessionUser: vi.fn(), auditLog: vi.fn(), requestIp: vi.fn(() => "127.0.0.1") }));

import { Prisma } from "@prisma/client";

import { prisma } from "../../../config/database.js";
import { requireMenuAccess } from "../../security/menu-permissions.js";
import { getSessionUser } from "../../security/security-utils.js";
import { calendarioRouter } from "../calendario.routes.js";
import { categoria, dia, registro } from "./apoio.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = express();
app.use(requireMenuAccess);
app.use("/calendario", calendarioRouter);
app.use((_e: unknown, _q: express.Request, res: express.Response, _n: express.NextFunction) => { res.status(500).json({ message: "erro" }); });

const entrarComo = (role: string, menus: string[] = []) => {
  vi.mocked(getSessionUser).mockResolvedValue({ id: "u1", name: "Operador", email: "o@x", role, mustChangePassword: false } as never);
  db.$queryRaw.mockImplementation(async (sql: TemplateStringsArray) => (sql.join(" ").includes("RoleMenuPermission")
    ? menus.map((menuId) => ({ menuId, accessLevel: "NONE", canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAdmin: false }))
    : []));
};

const edicao = {
  id: "ed1", title: "Feira Exemplo 2026", coalitionId: null, series: { id: "s1", name: "Feira Exemplo", origin: "CENTRO_CONVENCOES" },
  days: [{ date: dia("2026-12-10"), startTime: "09:00", endTime: "23:30" }, { date: dia("2026-12-11"), startTime: null, endTime: null }],
};
const pessoa = (id: string, nome: string, campos: Record<string, unknown> = {}) =>
  ({ id, firstName: nome, lastName: "", displayName: null, terminationDate: null, ...campos });
const marca = (employeeId: string, data: string, type: string) => ({ employeeId, date: dia(data), type });
const periodo = "inicio=2026-12-01&fim=2026-12-31";
const ver = (query = periodo) => request(app).get(`/calendario?${query}`);
type Corpo = { itens: Array<Record<string, unknown>>; fontes: Array<{ camada: string; estado: string; motivo?: string }> };
const daOrigem = (corpo: Corpo, origem: string) => corpo.itens.filter((i) => i.origem === origem);
const estados = (corpo: Corpo) => Object.fromEntries(corpo.fontes.map((f) => [f.camada, f.estado]));

beforeEach(() => {
  vi.clearAllMocks();
  entrarComo("ADMIN");
  for (const modelo of Object.values(db) as Array<{ findMany?: ReturnType<typeof vi.fn> }>) modelo.findMany?.mockResolvedValue([]);
  db.eventSettings.findUnique.mockResolvedValue(null);
});
afterEach(() => vi.useRealTimers());

describe("acesso e validação", () => {
  test("sem sessão: 401; sem o módulo: 403", async () => {
    vi.mocked(getSessionUser).mockResolvedValue(null as never);
    await ver().expect(401);
    await request(app).get("/calendario/dia/2026-12-10").expect(401);
    entrarComo("VISUALIZACAO");
    await ver().expect(403);
    await request(app).get("/calendario/dia/2026-12-10").expect(403);
  });

  test.each(["", "inicio=2026-12-01", "inicio=2026-12-01&fim=2027-02-01", "inicio=2026-12-02&fim=2026-12-01", `${periodo}&camadas=segredos`])(
    "recusa %s", async (query) => { await ver(query).expect(400); });

  test("dia inválido: 400", async () => {
    await request(app).get("/calendario/dia/2026-02-30").expect(400);
  });
});

describe("permissão por camada", () => {
  test("quem só tem o Calendário não consulta Painel nem Escala, e é avisado", async () => {
    entrarComo("VISUALIZACAO", ["calendar"]);
    const { body } = await ver().expect(200);
    expect(estados(body)).toEqual({ anotacoes: "ok", datas: "ok", eventos: "sem_permissao", folgas: "sem_permissao", reservas: "sem_permissao", prazos: "sem_permissao" });
    expect(body.fontes.filter((f: { estado: string; motivo?: string }) => f.estado !== "ok" && !f.motivo)).toEqual([]);
    expect(db.eventEdition.findMany).not.toHaveBeenCalled();
    expect(db.employee.findMany).not.toHaveBeenCalled();
    expect(body.previsao).toEqual([]);
  });

  test("com a permissão da origem a camada abre", async () => {
    entrarComo("VISUALIZACAO", ["calendar", "events", "schedule"]);
    const { body } = await ver().expect(200);
    expect(estados(body)).toMatchObject({ eventos: "ok", folgas: "ok" });
  });

  test("camadas escolhidas: só elas são consultadas e listadas", async () => {
    const { body } = await ver(`${periodo}&camadas=datas`).expect(200);
    expect(estados(body)).toEqual({ datas: "ok" });
    expect(db.calendarNote.findMany).not.toHaveBeenCalled();
  });
});

describe("fonte com problema", () => {
  test("erro numa fonte não derruba as outras nem vaza a mensagem", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    db.eventEdition.findMany.mockRejectedValue(new Error("coluna interna xyz"));
    db.calendarNote.findMany.mockResolvedValue([registro()]);
    const { body } = await ver().expect(200);
    expect(estados(body)).toMatchObject({ eventos: "erro", anotacoes: "ok" });
    expect(daOrigem(body, "anotacoes")).toHaveLength(1);
    expect(JSON.stringify(body)).not.toContain("xyz");
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  test("tabela que ainda não existe: indisponível", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    db.employee.findMany.mockRejectedValue(new Prisma.PrismaClientKnownRequestError("x", { code: "P2021", clientVersion: "5" }));
    const { body } = await ver().expect(200);
    expect(estados(body).folgas).toBe("indisponivel");
    log.mockRestore();
  });
});

describe("anotações e datas", () => {
  test("anotação das 23h30 de 31/12 continua no dia, em texto local", async () => {
    db.calendarNote.findMany.mockResolvedValue([registro({ startDate: dia("2026-12-31"), endDate: dia("2026-12-31"), allDay: false, startTime: "23:30", endTime: "23:59", category: { ...categoria, effect: "DIA_FECHADO" } })]);
    const { body } = await ver().expect(200);
    expect(daOrigem(body, "anotacoes")).toEqual([expect.objectContaining({
      id: "anotacoes:n1:2026-12-31", tipo: "anotacao", inicio: "2026-12-31T23:30", fim: "2026-12-31T23:59", diaInteiro: false,
      efeito: "DIA_FECHADO", cor: categoria.color, linkOrigem: "/calendario?anotacao=n1&data=2026-12-31",
    })]);
  });

  test("feriados entram como itens", async () => {
    const { body } = await ver().expect(200);
    expect(daOrigem(body, "datas")).toContainEqual(expect.objectContaining({ tipo: "feriado", titulo: "Natal", inicio: "2026-12-25", sensivel: false }));
  });
});

describe("Painel de eventos", () => {
  test("um item por dia de evento, com a previsão de almoço e nenhum valor", async () => {
    db.eventEdition.findMany.mockResolvedValue([edicao]);
    db.revenueEntry.findMany.mockResolvedValue([{ date: new Date("2026-11-05T12:00:00Z"), peopleFirstShift: 100, salesFirstShift: 9999.99, shift1Service: 0, peopleSecondShift: 0, salesSecondShift: 0, shift2Service: 0 }]);
    db.operationDay.findMany.mockResolvedValue([]);
    const { body } = await ver().expect(200);
    expect(daOrigem(body, "eventos")).toEqual([
      expect.objectContaining({ id: "eventos:ed1:2026-12-10", titulo: "Feira Exemplo · dia 1 de 2", inicio: "2026-12-10T09:00", fim: "2026-12-10T23:30", diaInteiro: false, pessoas: null, linkOrigem: "/operacao/eventos?data=2026-12-10" }),
      expect.objectContaining({ id: "eventos:ed1:2026-12-11", inicio: "2026-12-11", diaInteiro: true }),
    ]);
    expect(JSON.stringify(body)).not.toContain("9999");
  });
});

describe("horários do Painel", () => {
  const com = async (startTime: string | null, endTime: string | null) => {
    db.eventEdition.findMany.mockResolvedValue([{ ...edicao, days: [{ date: dia("2026-12-10"), startTime, endTime }] }]);
    const { body } = await ver().expect(200);
    return daOrigem(body, "eventos")[0];
  };

  test("só o fim preenchido: fica como dia inteiro, sem hora", async () => {
    expect(await com(null, "18:00")).toMatchObject({ inicio: "2026-12-10", fim: "2026-12-10", diaInteiro: true });
  });

  test("termina depois da meia-noite: o fim não fica antes do início", async () => {
    expect(await com("22:00", "02:00")).toMatchObject({ inicio: "2026-12-10T22:00", fim: "2026-12-10", diaInteiro: false });
  });
});

describe("folgas e férias", () => {
  test("sem nome de exibição usa nome e sobrenome, para homônimos não se confundirem", async () => {
    db.employee.findMany.mockResolvedValue([pessoa("e1", "Pessoa", { lastName: "Alfa", displayName: "   " }), pessoa("e2", "Pessoa", { lastName: "Beta" })]);
    db.employeeScheduleDay.findMany.mockResolvedValue([marca("e1", "2026-12-07", "FOLGA"), marca("e2", "2026-12-07", "FOLGA")]);
    const { body } = await ver().expect(200);
    expect(daOrigem(body, "folgas").map((i) => i.titulo)).toEqual(["Pessoa Alfa · Folga", "Pessoa Beta · Folga"]);
  });

  test("junta Escala, folha e programação, sem repetir e sem dizer o motivo da ausência", async () => {
    db.employee.findMany.mockResolvedValue([pessoa("e1", "Pessoa Um", { displayName: "Um" }), pessoa("e2", "Pessoa Dois"), pessoa("e3", "Pessoa Três", { terminationDate: dia("2026-12-02") })]);
    db.employeeScheduleDay.findMany.mockResolvedValue([marca("e1", "2026-12-07", "FOLGA_BANCO_HORAS"), marca("e2", "2026-12-07", "ATESTADO"), marca("e1", "2026-12-08", "FOLGA"), marca("e3", "2026-12-03", "FOLGA")]);
    db.payrollItem.findMany.mockResolvedValue([{ employeeId: "e1", periodStart: dia("2026-12-08"), periodEnd: dia("2026-12-09") }]);
    db.feriasProgramacao.findMany.mockResolvedValue([{ employeeId: "e2", gozoInicio: dia("2026-11-30"), dias: 2 }]);
    const { body } = await ver().expect(200);
    expect(daOrigem(body, "folgas").map((i) => `${i.inicio} ${i.titulo}`)).toEqual([
      "2026-12-01 Pessoa Dois · Férias",
      "2026-12-07 Pessoa Dois · Ausente",
      "2026-12-07 Um · Folga",
      "2026-12-08 Um · Férias",
      "2026-12-09 Um · Férias",
    ]);
    expect(JSON.stringify(body)).not.toMatch(/ATESTADO|BANCO/i);
    expect(daOrigem(body, "folgas")[0]).toMatchObject({ sensivel: true, linkOrigem: "/rh/escala" });
    expect(db.payrollItem.findMany.mock.calls[0][0].where).toMatchObject({ type: "FERIAS", deletedAt: null, status: { not: "CANCELED" } });
  });
});

describe("porte do buffet marcado na Escala", () => {
  test("vem por data, do período pedido", async () => {
    db.scheduleDayEvent.findMany.mockResolvedValue([{ date: dia("2026-12-10"), size: "GRANDE" }, { date: dia("2026-12-11"), size: "PEQUENO" }]);
    const { body } = await ver().expect(200);
    expect(body.porte).toEqual([{ data: "2026-12-10", tamanho: "GRANDE" }, { data: "2026-12-11", tamanho: "PEQUENO" }]);
    expect(db.scheduleDayEvent.findMany.mock.calls[0][0].where).toEqual({ date: { gte: dia("2026-12-01"), lte: dia("2026-12-31") } });
  });

  test("quem não pode ver a Escala não recebe nem consulta", async () => {
    db.scheduleDayEvent.findMany.mockResolvedValue([{ date: dia("2026-12-10"), size: "GRANDE" }]);
    entrarComo("VISUALIZACAO", ["calendar"]);
    const { body } = await ver().expect(200);
    expect(body.porte).toEqual([]);
    expect(db.scheduleDayEvent.findMany).not.toHaveBeenCalled();
  });
});

describe("dia e fuso", () => {
  test("às 23h30 de São Paulo, hoje ainda é o mesmo dia", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-01T02:30:00Z"));
    const { body } = await ver().expect(200);
    expect(body.hoje).toBe("2026-12-31");
  });

  test("o painel do dia traz só o dia, com os alertas", async () => {
    db.calendarNote.findMany.mockResolvedValue([registro({ startDate: dia("2026-12-10"), endDate: dia("2026-12-10"), category: { ...categoria, effect: "DIA_FECHADO" } })]);
    db.eventEdition.findMany.mockResolvedValue([edicao]);
    const { body } = await request(app).get("/calendario/dia/2026-12-10").expect(200);
    expect(body).toMatchObject({ inicio: "2026-12-10", fim: "2026-12-10" });
    expect(body.itens.map((i: { inicio: string }) => i.inicio.slice(0, 10))).toEqual(["2026-12-10", "2026-12-10"]);
    expect(body.alertas).toEqual([expect.objectContaining({ tipo: "dia_fechado_com_evento" })]);
    expect(body.lotacao).toEqual([]);
  });
});
