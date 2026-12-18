import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../../config/database.js", () => {
  const prisma: Record<string, unknown> = {
    employee: { findUnique: vi.fn() },
    employeeScheduleDay: { findMany: vi.fn() },
    pontoDia: { findMany: vi.fn() },
    payrollItem: { findMany: vi.fn() },
    feriasProgramacao: { findMany: vi.fn() },
    escalaDesligamentoDia: { findMany: vi.fn() },
  };
  return { prisma };
});
vi.mock("../../security/security-utils.js", () => ({ getSessionUser: vi.fn() }));

import { prisma } from "../../../config/database.js";
import { getSessionUser } from "../../security/security-utils.js";
import { escalaHistoricaRouter } from "../escala-historica.routes.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = express();
app.use("/schedule/historico", escalaHistoricaRouter);
const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

beforeEach(() => {
  vi.clearAllMocks();
  (getSessionUser as ReturnType<typeof vi.fn>).mockResolvedValue({ id: "u1" });
  db.employee.findUnique.mockResolvedValue({
    id: "e1", firstName: "Vitória", lastName: "Silva", displayName: null, sector: "Salão", isActive: false,
    admissionDate: d("2026-01-10"), terminationDate: d("2026-07-24"),
  });
  db.employeeScheduleDay.findMany.mockResolvedValue([{ date: d("2026-07-05"), type: "ATESTADO" }]);
  db.pontoDia.findMany.mockResolvedValue([{ date: d("2026-07-06"), origem: "RELOGIO", marcacoes: ["10:00", "18:00"], abonoMin: 0 }]);
  db.payrollItem.findMany.mockResolvedValue([{ periodStart: d("2026-07-20"), periodEnd: d("2026-07-21") }]);
  db.feriasProgramacao.findMany.mockResolvedValue([]);
  db.escalaDesligamentoDia.findMany.mockResolvedValue([]);
});

describe("GET /schedule/historico/:employeeId", () => {
  test("sem sessão devolve 401", async () => {
    (getSessionUser as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    expect((await request(app).get("/schedule/historico/e1?from=2026-07-01&to=2026-07-31")).status).toBe(401);
  });

  test.each([
    ["sem datas", ""],
    ["data inexistente", "?from=2026-02-30&to=2026-03-10"],
    ["início depois do fim", "?from=2026-08-01&to=2026-07-01"],
    ["período maior que o limite", "?from=2020-01-01&to=2026-12-31"],
  ])("período inválido (%s) devolve 400", async (_n, qs) => {
    expect((await request(app).get(`/schedule/historico/e1${qs}`)).status).toBe(400);
  });

  test("funcionário inexistente devolve 404", async () => {
    db.employee.findUnique.mockResolvedValue(null);
    expect((await request(app).get("/schedule/historico/x?from=2026-07-01&to=2026-07-31")).status).toBe(404);
  });

  test("devolve cada dia de um desligado com situação e origem, sem observações da escala", async () => {
    const res = await request(app).get("/schedule/historico/e1?from=2026-07-01&to=2026-07-31");
    expect(res.status).toBe(200);
    expect(res.body.funcionario).toMatchObject({ nome: "Vitória Silva", ativo: false, desligamento: "2026-07-24" });
    expect(res.body.dias).toHaveLength(31);
    const por = (iso: string) => res.body.dias.find((x: { date: string }) => x.date === iso);
    expect(por("2026-07-05")).toMatchObject({ situacao: "ATESTADO", origem: "ESCALA" });
    expect(por("2026-07-06")).toMatchObject({ situacao: "TRABALHOU", origem: "PONTO_RELOGIO" });
    expect(por("2026-07-20")).toMatchObject({ situacao: "FERIAS", origem: "FERIAS_FOLHA" });
    expect(por("2026-07-24").diaDoDesligamento).toBe(true);
    expect(por("2026-07-25").situacao).toBe("APOS_DESLIGAMENTO");
    expect(res.body.resumo).toMatchObject({ ATESTADO: 1, FERIAS: 2, APOS_DESLIGAMENTO: 7, total: 31 });
    const select = db.employeeScheduleDay.findMany.mock.calls[0][0].select;
    expect(select).not.toHaveProperty("notes");
  });

  test("formato=csv devolve arquivo para baixar", async () => {
    const res = await request(app).get("/schedule/historico/e1?from=2026-07-01&to=2026-07-07&formato=csv");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/csv");
    expect(res.headers["content-disposition"]).toContain("escala-historica-2026-07-01-a-2026-07-07.csv");
    expect(res.text).toContain("Atestado");
  });
});
