import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

// Escala com o banco de mentira: quem está fora da escala (includeInSchedule=false)
// aparece como "só ocorrências", só aceita falta/atestado/férias/folga e não ganha
// crédito automático de feriado nem entra no histórico de domingos.
vi.mock("../../../config/database.js", () => {
  const prisma: Record<string, unknown> = {
    employee: { findMany: vi.fn() },
    employeeScheduleDay: { findMany: vi.fn(), deleteMany: vi.fn(), createMany: vi.fn() },
    payrollItem: { findMany: vi.fn() },
    feriasProgramacao: { findMany: vi.fn() },
    scheduleDayEvent: { findMany: vi.fn(), deleteMany: vi.fn(), createMany: vi.fn() },
    payrollSettings: { findUnique: vi.fn() },
    pontoFechamento: { findFirst: vi.fn() },
    employeeHistorico: { findMany: vi.fn() },
    $executeRaw: vi.fn(),
    $transaction: vi.fn(),
  };
  return { prisma };
});
vi.mock("../../security/security-utils.js", () => ({
  getSessionUser: vi.fn(), auditLog: vi.fn(), requestIp: vi.fn(() => "127.0.0.1"),
}));

import { prisma } from "../../../config/database.js";
import { getSessionUser } from "../../security/security-utils.js";
import { scheduleRouter } from "../schedule.routes.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = express();
app.use(express.json());
app.use("/schedule", scheduleRouter);

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

function funcionario(id: string, includeInSchedule: boolean, over: Record<string, unknown> = {}) {
  return {
    id, firstName: id === "fora" ? "Rita" : "Ana", lastName: "Souza", displayName: null, sector: "Salão", subgroup: null, position: null,
    shiftStart: null, shiftEnd: null, scheduleRegime: "SEIS_POR_UM", admissionDate: d("2025-01-01"), terminationDate: null,
    gender: "FEMININO", holidayCompBalance: 0, isActive: true, includeInSchedule, ...over,
  };
}

type Linha = { employeeId: string; date: Date; type: string; notes?: string | null };
let linhas: Linha[] = [];

// Filtro mínimo do findMany da escala: funcionário, tipo e faixa de datas (inclusive o OR das bordas).
function filtrar(where: Record<string, unknown>): Linha[] {
  const ids = (where.employeeId as { in?: string[] } | undefined)?.in;
  const faixa = (w: { gte?: Date; lt?: Date } | undefined, dt: Date) => !w || ((!w.gte || dt >= w.gte) && (!w.lt || dt < w.lt));
  return linhas.filter((l) => {
    if (ids && !ids.includes(l.employeeId)) return false;
    if (typeof where.type === "string" && l.type !== where.type) return false;
    if (Array.isArray(where.OR)) return (where.OR as Array<{ date?: { gte?: Date; lt?: Date } }>).some((o) => faixa(o.date, l.date));
    return faixa(where.date as { gte?: Date; lt?: Date } | undefined, l.date);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  linhas = [];
  vi.mocked(getSessionUser).mockResolvedValue({ id: "u1", name: "Eli", email: "e@x", role: "VISUALIZACAO", mustChangePassword: false } as never);
  db.employeeScheduleDay.findMany.mockImplementation(async ({ where }: { where: Record<string, unknown> }) => filtrar(where));
  db.payrollItem.findMany.mockResolvedValue([]);
  db.feriasProgramacao.findMany.mockResolvedValue([]);
  db.scheduleDayEvent.findMany.mockResolvedValue([]);
  db.payrollSettings.findUnique.mockResolvedValue(null);
  db.pontoFechamento.findFirst.mockResolvedValue(null);
  db.employeeHistorico.findMany.mockResolvedValue([]);
  db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(db));
});

afterEach(() => { vi.useRealTimers(); });

describe("GET /schedule — regime vigente no mês (histórico do cadastro)", () => {
  // Trocado para 5×2 em 30/11, vigente desde 16/12/2026: dezembro começa ainda no 6×1.
  const troca = { employeeId: "dentro", campo: "scheduleRegime", valorAnterior: "SEIS_POR_UM", valorNovo: "CINCO_POR_DOIS", vigenteDesde: d("2026-12-16"), createdAt: new Date("2026-11-30T15:00:00Z") };

  test("dezembro: regime do mês é o 6×1 (vigente no dia 1º); o cadastro já diz 5×2", async () => {
    db.employee.findMany.mockResolvedValue([funcionario("dentro", true, { scheduleRegime: "CINCO_POR_DOIS" })]);
    db.employeeHistorico.findMany.mockResolvedValue([troca]);
    const res = await request(app).get("/schedule?year=2026&month=12");
    expect(res.body.employees[0]).toMatchObject({ scheduleRegime: "CINCO_POR_DOIS", regimeNoMes: "SEIS_POR_UM" });
  });

  test("janeiro/2027: 5×2 nos dois", async () => {
    db.employee.findMany.mockResolvedValue([funcionario("dentro", true, { scheduleRegime: "CINCO_POR_DOIS" })]);
    db.employeeHistorico.findMany.mockResolvedValue([troca]);
    const res = await request(app).get("/schedule?year=2027&month=1");
    expect(res.body.employees[0]).toMatchObject({ scheduleRegime: "CINCO_POR_DOIS", regimeNoMes: "CINCO_POR_DOIS" });
  });

  test("sem histórico, o regime do mês é o do cadastro", async () => {
    db.employee.findMany.mockResolvedValue([funcionario("dentro", true)]);
    const res = await request(app).get("/schedule?year=2026&month=12");
    expect(res.body.employees[0].regimeNoMes).toBe("SEIS_POR_UM");
  });
});

describe("POST /schedule/bulk — ponto do mês fechado", () => {
  test("recusa mudar a escala de um mês cujo ponto já foi fechado, sem gravar nada", async () => {
    db.employee.findMany.mockResolvedValue([funcionario("dentro", true)]);
    db.pontoFechamento.findFirst.mockResolvedValue({ id: "f1" });

    const res = await request(app).post("/schedule/bulk").send({ year: 2026, month: 10, entries: [{ employeeId: "dentro", day: 3, type: "FOLGA" }] });

    expect(res.status).toBe(409);
    expect(res.body.message).toContain("10/2026");
    expect(db.pontoFechamento.findFirst.mock.calls[0][0].where).toMatchObject({ year: 2026, month: 10, status: "FECHADO" });
    expect(db.employeeScheduleDay.deleteMany).not.toHaveBeenCalled();
    expect(db.employeeScheduleDay.createMany).not.toHaveBeenCalled();
  });
});

describe("POST /schedule/bulk — escala desatualizada e anotações do Ponto", () => {
  const corpo = { year: 2026, month: 10, entries: [{ employeeId: "dentro", day: 3, type: "FOLGA" }] };

  test("GET devolve a versão da escala do mês", async () => {
    db.employee.findMany.mockResolvedValue([funcionario("dentro", true)]);
    linhas = [{ employeeId: "dentro", date: d("2026-10-05"), type: "FOLGA" }];
    const res = await request(app).get("/schedule?year=2026&month=10");
    expect(res.status).toBe(200);
    expect(res.body.version).toMatch(/^[0-9a-f]{40}$/);
  });

  test("a versão muda quando uma marca entra (por exemplo, falta lançada pelo Ponto)", async () => {
    db.employee.findMany.mockResolvedValue([funcionario("dentro", true)]);
    linhas = [{ employeeId: "dentro", date: d("2026-10-05"), type: "FOLGA" }];
    const antes = (await request(app).get("/schedule?year=2026&month=10")).body.version;
    linhas = [...linhas, { employeeId: "dentro", date: d("2026-10-06"), type: "FALTA" }];
    const depois = (await request(app).get("/schedule?year=2026&month=10")).body.version;
    expect(depois).not.toBe(antes);
  });

  test("salvar com a versão antiga é recusado (409) e nada é apagado", async () => {
    db.employee.findMany.mockResolvedValue([funcionario("dentro", true)]);
    linhas = [{ employeeId: "dentro", date: d("2026-10-05"), type: "FOLGA" }];
    const versaoAberta = (await request(app).get("/schedule?year=2026&month=10")).body.version;
    linhas = [...linhas, { employeeId: "dentro", date: d("2026-10-06"), type: "FALTA" }]; // o Ponto lançou uma falta no meio

    const res = await request(app).post("/schedule/bulk").send({ ...corpo, version: versaoAberta });

    expect(res.status).toBe(409);
    expect(res.body.codigo).toBe("ESCALA_MUDOU");
    expect(db.employeeScheduleDay.deleteMany).not.toHaveBeenCalled();
    expect(db.employeeScheduleDay.createMany).not.toHaveBeenCalled();
  });

  test("salvar com a versão certa grava e preserva a anotação de quem continua igual", async () => {
    db.employee.findMany.mockResolvedValue([funcionario("dentro", true)]);
    linhas = [{ employeeId: "dentro", date: d("2026-10-03"), type: "FOLGA_BANCO_HORAS", notes: "ponto antes:TURNO" } as never];
    const versao = (await request(app).get("/schedule?year=2026&month=10")).body.version;

    const res = await request(app)
      .post("/schedule/bulk")
      .send({ year: 2026, month: 10, version: versao, entries: [{ employeeId: "dentro", day: 3, type: "FOLGA_BANCO_HORAS" }] });

    expect(res.status).toBe(200);
    const dados = db.employeeScheduleDay.createMany.mock.calls[0][0].data;
    expect(dados[0]).toMatchObject({ type: "FOLGA_BANCO_HORAS", notes: "ponto antes:TURNO" });
  });

  test("sem versão (tela antiga) o salvamento continua funcionando", async () => {
    db.employee.findMany.mockResolvedValue([funcionario("dentro", true)]);
    const res = await request(app).post("/schedule/bulk").send(corpo);
    expect(res.status).toBe(200);
  });

  test("toma a trava do mês dentro da transação", async () => {
    db.employee.findMany.mockResolvedValue([funcionario("dentro", true)]);
    await request(app).post("/schedule/bulk").send(corpo);
    expect(db.$executeRaw).toHaveBeenCalled();
  });
});

describe("GET /schedule — quem está fora da escala", () => {
  test("a listagem não filtra mais por 'Entra na escala' e marca quem está fora como só ocorrências", async () => {
    db.employee.findMany.mockResolvedValue([funcionario("dentro", true), funcionario("fora", false)]);
    linhas = [{ employeeId: "fora", date: d("2026-09-10"), type: "FALTA" }];

    const res = await request(app).get("/schedule?year=2026&month=9");

    expect(res.status).toBe(200);
    const where = db.employee.findMany.mock.calls[0][0].where;
    expect(where.includeInSchedule).toBeUndefined();
    expect(where.deletedAt).toBeNull();
    const porId = Object.fromEntries(res.body.employees.map((e: { id: string }) => [e.id, e]));
    expect(porId.dentro.somenteOcorrencias).toBe(false);
    expect(porId.fora.somenteOcorrencias).toBe(true);
    expect(porId.fora.includeInSchedule).toBeUndefined();
    expect(res.body.entries).toEqual([{ employeeId: "fora", day: 10, type: "FALTA" }]);
  });

  test("histórico de domingos só de quem monta escala", async () => {
    db.employee.findMany.mockResolvedValue([funcionario("dentro", true), funcionario("fora", false)]);
    linhas = [
      { employeeId: "dentro", date: d("2026-08-02"), type: "FOLGA" },
      { employeeId: "fora", date: d("2026-08-02"), type: "FOLGA" },
    ];
    const res = await request(app).get("/schedule?year=2026&month=9");
    const ids = new Set(res.body.sundayHistory.map((h: { employeeId: string }) => h.employeeId));
    expect(ids.has("dentro")).toBe(true);
    expect(ids.has("fora")).toBe(false);
  });

  test("domingo de afastamento não conta como domingo trabalhado nem como folga", async () => {
    db.employee.findMany.mockResolvedValue([funcionario("dentro", true)]);
    linhas = [
      { employeeId: "dentro", date: d("2026-08-02"), type: "AFASTAMENTO" },
      { employeeId: "dentro", date: d("2026-08-09"), type: "FOLGA" },
    ];
    const res = await request(app).get("/schedule?year=2026&month=9");
    const status = Object.fromEntries(res.body.sundayHistory.map((h: { date: string; status: string }) => [h.date, h.status]));
    expect(status["2026-08-02"]).toBe("SEM_ESCALA");
    expect(status["2026-08-09"]).toBe("FOLGA");
    expect(status["2026-08-16"]).toBe("TRABALHOU");
  });

  test("feriado de afastamento não vira crédito de feriado trabalhado", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(d("2026-11-18"));
    db.employee.findMany.mockResolvedValue([funcionario("dentro", true)]);
    linhas = [
      { employeeId: "dentro", date: d("2026-11-02"), type: "AFASTAMENTO" },
      { employeeId: "dentro", date: d("2026-11-15"), type: "AFASTAMENTO" },
    ];
    const res = await request(app).get("/schedule?year=2026&month=11");
    expect(res.body.employees[0].holidayCompBalance).toBe(0);
  });

  test("feriado sem marca não vira crédito para quem está fora; folga de feriado debita igual", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(d("2026-11-18"));
    db.employee.findMany.mockResolvedValue([funcionario("dentro", true), funcionario("fora", false, { holidayCompBalance: 1 })]);
    // Uma marca em novembro para cada um: o mês "tem escala" para os dois.
    linhas = [
      { employeeId: "dentro", date: d("2026-11-05"), type: "FALTA" },
      { employeeId: "fora", date: d("2026-11-05"), type: "FOLGA_FERIADO" },
    ];
    const res = await request(app).get("/schedule?year=2026&month=11");
    const porId = Object.fromEntries(res.body.employees.map((e: { id: string; holidayCompBalance: number }) => [e.id, e.holidayCompBalance]));
    expect(porId.dentro).toBeGreaterThan(0); // 02/11 e 15/11 trabalhados
    expect(porId.fora).toBe(0); // 1 do ajuste manual − 1 folga de feriado, sem crédito
  });

  test("manda, por pessoa, os feriados trabalhados e as folgas de feriado tiradas (a lista da Escala)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(d("2026-11-18"));
    db.employee.findMany.mockResolvedValue([funcionario("dentro", true), funcionario("fora", false, { holidayCompBalance: 1 })]);
    linhas = [
      { employeeId: "dentro", date: d("2026-11-05"), type: "FALTA" },
      { employeeId: "fora", date: d("2026-11-05"), type: "FOLGA_FERIADO" },
    ];
    const res = await request(app).get("/schedule?year=2026&month=11");
    const porId = Object.fromEntries(res.body.employees.map((e: { id: string; folgaFeriado: unknown }) => [e.id, e.folgaFeriado]));
    expect(porId.dentro).toEqual({ trabalhados: ["2026-11-02", "2026-11-15"], tiradas: [] });
    expect(porId.fora).toEqual({ trabalhados: [], tiradas: ["2026-11-05"] });
  });
});

describe("POST /schedule/bulk — só ocorrências", () => {
  const salvar = (entries: unknown[]) => request(app).post("/schedule/bulk").send({ year: 2026, month: 9, entries, dateEvents: [] });

  test.each(["TURNO", "EVENTO"])("recusa %s para quem está fora da escala, sem gravar nada", async (tipo) => {
    db.employee.findMany.mockResolvedValue([funcionario("dentro", true), funcionario("fora", false)]);
    const res = await salvar([{ employeeId: "dentro", day: 3, type: "TURNO" }, { employeeId: "fora", day: 4, type: tipo }]);
    expect(res.status).toBe(400);
    expect(res.body.message).toContain("Rita Souza");
    expect(res.body.message).toContain("dia 4");
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(db.employeeScheduleDay.deleteMany).not.toHaveBeenCalled();
  });

  test("aceita falta, atestado, férias e as três folgas; reescreve o mês de quem aparece na tela", async () => {
    db.employee.findMany.mockResolvedValue([funcionario("dentro", true), funcionario("fora", false)]);
    const tipos = ["FALTA", "ATESTADO", "FERIAS", "FOLGA", "FOLGA_FERIADO", "FOLGA_BANCO_HORAS"];
    const res = await salvar([
      { employeeId: "dentro", day: 1, type: "TURNO" },
      ...tipos.map((type, i) => ({ employeeId: "fora", day: i + 2, type })),
    ]);
    expect(res.status).toBe(200);
    expect(res.body.count).toBe(7);
    const where = db.employee.findMany.mock.calls[0][0].where;
    expect(where.includeInSchedule).toBeUndefined();
    const gravados = db.employeeScheduleDay.createMany.mock.calls[0][0].data as Array<{ employeeId: string; type: string }>;
    expect(gravados.filter((g) => g.employeeId === "fora").map((g) => g.type)).toEqual(tipos);
    expect(db.employeeScheduleDay.deleteMany.mock.calls[0][0].where.employeeId.in).toEqual(["dentro", "fora"]);
  });

  test.each([["desconhecido", "FERIADO"], ["ausente", undefined], ["minúsculo", "ferias"]])("tipo de dia %s: 400 e nada gravado (antes virava FOLGA)", async (_nome, tipo) => {
    db.employee.findMany.mockResolvedValue([funcionario("dentro", true)]);
    const res = await salvar([{ employeeId: "dentro", day: 3, type: "TURNO" }, { employeeId: "dentro", day: 5, type: tipo }]);
    expect(res.status).toBe(400);
    expect(res.body.message).toContain("dia 5");
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(db.employeeScheduleDay.deleteMany).not.toHaveBeenCalled();
  });

  describe("afastamento não remunerado é da Folha", () => {
    beforeEach(() => {
      db.employee.findMany.mockResolvedValue([funcionario("dentro", true), funcionario("fora", false)]);
      linhas = [{ employeeId: "dentro", date: d("2026-09-03"), type: "AFASTAMENTO", notes: "Pedido pessoal" } as Linha];
    });

    test.each([["dentro", 4], ["fora", 5]])("não cria afastamento pela escala (%s, dia %i): 400 e nada gravado", async (employeeId, day) => {
      const res = await salvar([{ employeeId: "dentro", day: 3, type: "AFASTAMENTO" }, { employeeId, day, type: "AFASTAMENTO" }]);
      expect(res.status).toBe(400);
      expect(res.body.message).toContain("Lançar afastamento");
      expect(db.$transaction).not.toHaveBeenCalled();
    });

    test("não troca um dia de afastamento por outra marca", async () => {
      const res = await salvar([{ employeeId: "dentro", day: 3, type: "FOLGA" }]);
      expect(res.status).toBe(400);
      expect(res.body.message).toContain("Dia 3 é afastamento");
      expect(db.$transaction).not.toHaveBeenCalled();
    });

    test("salvar o mês preserva os dias que já são afastamento, com o motivo (não apaga nem regrava)", async () => {
      const res = await salvar([{ employeeId: "dentro", day: 3, type: "AFASTAMENTO" }, { employeeId: "dentro", day: 6, type: "FOLGA" }]);
      expect(res.status).toBe(200);
      expect(db.employeeScheduleDay.deleteMany.mock.calls[0][0].where.type).toEqual({ not: "AFASTAMENTO" });
      const gravados = db.employeeScheduleDay.createMany.mock.calls[0][0].data as Array<{ type: string }>;
      expect(gravados.map((g) => g.type)).toEqual(["FOLGA"]);
    });
  });

  test("turno continua valendo para quem está na escala", async () => {
    db.employee.findMany.mockResolvedValue([funcionario("dentro", true)]);
    const res = await salvar([{ employeeId: "dentro", day: 3, type: "TURNO" }]);
    expect(res.status).toBe(200);
  });
});

describe("GET /schedule — férias programadas em RH > Férias", () => {
  const ver = () => request(app).get("/schedule?year=2026&month=10");
  beforeEach(() => { db.employee.findMany.mockResolvedValue([funcionario("dentro", true)]); });

  test("férias programadas (ainda fora da folha) sombreiam a escala, inclusive as que começaram no mês anterior", async () => {
    // 28/09 + 10 dias = 28/09 a 07/10: no mês de outubro, dias 1 a 7
    db.feriasProgramacao.findMany.mockResolvedValue([{ employeeId: "dentro", gozoInicio: d("2026-09-28"), dias: 10 }]);
    const res = await ver();
    expect(res.status).toBe(200);
    expect(res.body.vacationDays).toEqual([1, 2, 3, 4, 5, 6, 7].map((day) => ({ employeeId: "dentro", day, origem: "PROGRAMACAO" })));
    const where = db.feriasProgramacao.findMany.mock.calls[0][0].where;
    expect(where.status).toEqual({ in: ["PROGRAMADA", "GOZADA"] });
    expect(where.gozoInicio.lt).toEqual(d("2026-11-01"));
    expect(where.gozoInicio.gte).toEqual(d("2026-09-02"));
  });

  test("o dia que está na folha e na programação vale como FOLHA", async () => {
    db.payrollItem.findMany.mockResolvedValue([{ employeeId: "dentro", periodStart: d("2026-10-05"), periodEnd: d("2026-10-06") }]);
    db.feriasProgramacao.findMany.mockResolvedValue([{ employeeId: "dentro", gozoInicio: d("2026-10-05"), dias: 3 }]);
    const res = await ver();
    expect(res.body.vacationDays).toEqual([
      { employeeId: "dentro", day: 5, origem: "FOLHA" }, { employeeId: "dentro", day: 6, origem: "FOLHA" }, { employeeId: "dentro", day: 7, origem: "PROGRAMACAO" },
    ]);
  });

  test("sem férias, a lista vem vazia", async () => {
    const res = await ver();
    expect(res.body.vacationDays).toEqual([]);
  });
});
