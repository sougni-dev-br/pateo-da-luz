import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, test, vi } from "vitest";

// Rota da conciliação do Salão. Banco de mentira: confere a validação do período, a leitura
// das duas fontes e o desenho da resposta. As regras em si estão em conciliacao-salao.test.ts.
vi.mock("../../../../config/database.js", () => ({ prisma: { $queryRaw: vi.fn() } }));
vi.mock("../../../security/security-utils.js", () => ({
  requireRole: vi.fn(), auditLog: vi.fn(), getSessionUser: vi.fn(), requestIp: vi.fn(() => "127.0.0.1")
}));
vi.mock("../../../cmv-real/cmv-real.service.js", () => ({ assertPeriodWritableForDate: vi.fn() }));

import { prisma } from "../../../../config/database.js";
import { assertPeriodWritableForDate } from "../../../cmv-real/cmv-real.service.js";
import { PeriodLockedError } from "../../../cmv-real/period-locked-error.js";
import { requireRole } from "../../../security/security-utils.js";
import { agileIntegrationRouter } from "../agile-sync.routes.js";
import { validarPeriodo } from "../conciliacao-salao.service.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = express();
app.use(express.json());
app.use("/integrations/agile", agileIntegrationRouter);

function bancoDevolve(linhas: unknown[], vendas: unknown[]) {
  db.$queryRaw.mockImplementation(async (strings: readonly string[]) =>
    strings.join("?").includes('FROM "RevenueEntry"') ? linhas : vendas
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({ id: "u1", role: "ADMIN" } as never);
  vi.mocked(assertPeriodWritableForDate).mockResolvedValue(undefined);
});

describe("GET /integrations/agile/conciliacao", () => {
  test("sem login não lê nada", async () => {
    vi.mocked(requireRole).mockImplementation(async (_req, res) => { res.status(401).json({ message: "x" }); return null; });

    const r = await request(app).get("/integrations/agile/conciliacao?inicio=2026-12-01&fim=2026-12-02");

    expect(r.status).toBe(401);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  test.each([
    ["sem datas", ""],
    ["formato errado", "?inicio=01/12/2026&fim=02/12/2026"],
    ["fim antes do início", "?inicio=2026-12-05&fim=2026-12-01"]
  ])("período inválido (%s): 400 sem consultar o banco", async (_nome, query) => {
    const r = await request(app).get(`/integrations/agile/conciliacao${query}`);

    expect(r.status).toBe(400);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  test("devolve um resultado por dia, mais recente primeiro, com o resumo", async () => {
    bancoDevolve(
      [
        { dia: "2026-08-01", origem: "AGILE_PDV", bruto: "1000.00", tickets: 10 },
        { dia: "2026-08-02", origem: "AGILE_PDV", bruto: "900.00", tickets: 9 }
      ],
      [
        { dia: "2026-08-01", guardadas: 11n, recebidas: 10n, total: "1000.00" },
        { dia: "2026-08-02", guardadas: 10n, recebidas: 10n, total: "1000.00" }
      ]
    );

    const r = await request(app).get("/integrations/agile/conciliacao?inicio=2026-08-01&fim=2026-08-03");

    expect(r.status).toBe(200);
    expect(r.body.dias.map((d: { data: string; status: string }) => [d.data, d.status])).toEqual([
      ["2026-08-03", "SEM_MOVIMENTO"],
      ["2026-08-02", "ERRO"],
      ["2026-08-01", "OK"]
    ]);
    expect(r.body.resumo).toMatchObject({ OK: 1, ERRO: 1, SEM_MOVIMENTO: 1 });
  });

  test("dia que não bate e está travado traz a explicação da trava", async () => {
    bancoDevolve([], [{ dia: "2026-08-01", guardadas: 3n, recebidas: 3n, total: "300.00" }]);
    vi.mocked(assertPeriodWritableForDate).mockRejectedValue(new PeriodLockedError("travado"));

    const r = await request(app).get("/integrations/agile/conciliacao?inicio=2026-08-01&fim=2026-08-01");

    expect(r.body.dias[0].achados[0].mensagem).toMatch(/travado/);
  });

  test("falha do banco vira 500 genérico, sem detalhe interno", async () => {
    db.$queryRaw.mockRejectedValue(new Error("connect ECONNREFUSED 10.0.0.1:5432"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const r = await request(app).get("/integrations/agile/conciliacao?inicio=2026-08-01&fim=2026-08-01");

    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toMatch(/ECONNREFUSED|10\.0\.0\.1/);
  });
});

describe("validarPeriodo", () => {
  const agora = new Date("2026-12-07T15:00:00Z");

  test("fim no futuro é cortado em hoje (São Paulo)", () => {
    expect(validarPeriodo("2026-12-01", "2026-12-31", agora)).toEqual({ inicio: "2026-12-01", fim: "2026-12-07" });
  });

  test("perto da meia-noite UTC, hoje é o dia de São Paulo, não o de Greenwich", () => {
    expect(validarPeriodo("2026-12-01", "2026-12-31", new Date("2026-12-08T01:30:00Z")).fim).toBe("2026-12-07");
  });

  test("período começando no futuro é recusado", () => {
    expect(() => validarPeriodo("2026-12-20", "2026-12-31", agora)).toThrow(/não começou/);
  });

  test("mais de 93 dias é recusado", () => {
    expect(() => validarPeriodo("2026-01-01", "2026-12-01", agora)).toThrow(/93 dias/);
  });

  test("data impossível é recusada", () => {
    expect(() => validarPeriodo("2026-02-31", "2026-03-01", agora)).toThrow(/inválida/);
  });
});
