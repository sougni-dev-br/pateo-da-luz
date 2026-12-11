import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

// Rota da prévia do PDV. Banco de mentira: confere a permissão, a validação e a ligação das fontes.
// As regras da tradução estão em previa.test.ts.
vi.mock("../../../../config/database.js", () => ({
  prisma: { $queryRaw: vi.fn(), turnoCaixa: { findMany: vi.fn() }, pdvPedido: { findMany: vi.fn() } },
}));
vi.mock("../../../security/security-utils.js", () => ({ requireMenuPermission: vi.fn(), auditLog: vi.fn() }));
vi.mock("../../../cmv-real/cmv-real.service.js", () => ({ assertPeriodWritableForDate: vi.fn() }));
vi.mock("../../../pdv/relatorios/numeros.js", () => ({ numerosDo: vi.fn() }));

import { prisma } from "../../../../config/database.js";
import { dinheiro } from "../../../../shared/dinheiro.js";
import { numerosDo } from "../../../pdv/relatorios/numeros.js";
import { requireMenuPermission } from "../../../security/security-utils.js";
import { pdvNativoIntegrationRouter } from "../previa.routes.js";
import { primeiroDiaDoPdv } from "../previa.service.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = express();
app.use("/integrations/pdv-nativo", pdvNativoIntegrationRouter);
const URL_BASE = "/integrations/pdv-nativo/previa";

const numeros = {
  vendas: { total: dinheiro("110.00"), taxaServico: dinheiro("10.00"), descontos: { valor: dinheiro("0") }, cortesias: { valor: dinheiro("0") } },
  contas: 1, clientesInformados: { contas: 1, pessoas: 2 }, formas: [{ forma: "DEBITO", valor: dinheiro("110.00") }], emAberto: { contas: 0 },
};
const turno = { id: "t1", numero: 1, status: "FECHADO", dataOperacional: new Date("2026-12-01T00:00:00Z") };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireMenuPermission).mockResolvedValue({ id: "u1" } as never);
  vi.mocked(numerosDo).mockResolvedValue(numeros as never);
  db.turnoCaixa.findMany.mockResolvedValue([turno]);
  db.pdvPedido.findMany.mockResolvedValue([{ total: dinheiro("110.00"), fechadoEm: new Date("2026-12-01T15:10:00Z"), turno }]);
  db.$queryRaw.mockImplementation(async (strings: readonly string[]) =>
    strings.join("?").includes('FROM "RevenueEntry"')
      ? [{ dia: "2026-12-01", origem: "AGILE_PDV", bruto: "500.00", servico: "45.00", tickets: 3 }]
      : [{ dia: "2026-12-01", turno: "Almoço", total: "110.00", hora: "12:00" }],
  );
});
afterEach(() => vi.unstubAllEnvs());

describe("GET /integrations/pdv-nativo/previa", () => {
  test("sem permissão não lê nada", async () => {
    vi.mocked(requireMenuPermission).mockImplementation(async (_req, res) => { res.status(403).json({ message: "x" }); return null; });

    const r = await request(app).get(`${URL_BASE}?inicio=2026-12-01&fim=2026-12-02`);

    expect(r.status).toBe(403);
    expect(db.turnoCaixa.findMany).not.toHaveBeenCalled();
  });

  test("período inválido: 400 sem consultar o banco", async () => {
    const r = await request(app).get(`${URL_BASE}?inicio=2026-12-05&fim=2026-12-01`);

    expect(r.status).toBe(400);
    expect(db.turnoCaixa.findMany).not.toHaveBeenCalled();
  });

  test("sem turno do PDV: lista vazia, sem ler faturamento nem Agile", async () => {
    db.turnoCaixa.findMany.mockResolvedValue([]);

    const r = await request(app).get(`${URL_BASE}?inicio=2026-12-01&fim=2026-12-02`);

    expect(r.body.dias).toEqual([]);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  test("junta o PDV, o que o ERP tem e a suspeita de venda nos dois sistemas", async () => {
    const r = await request(app).get(`${URL_BASE}?inicio=2026-12-01&fim=2026-12-02`);

    expect(r.status).toBe(200);
    expect(r.body.dias).toHaveLength(1);
    expect(r.body.dias[0]).toMatchObject({
      data: "2026-12-01",
      status: "ATENCAO",
      proposta: { grossAmount: "110.00", netAmount: "100.00", debitAmount: "110.00", peopleServed: 2 },
      salaoDepois: { grossAmount: "610.00", serviceAmount: "55.00", tickets: 4 },
    });
    expect(r.body.dias[0].achados[0].codigo).toBe("VENDA_EM_DOIS_SISTEMAS");
    expect(numerosDo).toHaveBeenCalledWith({ turnoId: "t1" });
  });

  test("devolve a data de início configurada", async () => {
    vi.stubEnv("PDV_ERP_FATURAMENTO_DESDE", "2026-12-02");

    const r = await request(app).get(`${URL_BASE}?inicio=2026-12-01&fim=2026-12-02`);

    expect(r.body.contaDesde).toBe("2026-12-02");
    expect(r.body.dias[0].status).toBe("IMPEDIDO");
  });

  test("falha do banco vira 500 genérico, sem detalhe interno", async () => {
    db.turnoCaixa.findMany.mockRejectedValue(new Error("connect ECONNREFUSED 10.0.0.1:5432"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const r = await request(app).get(`${URL_BASE}?inicio=2026-12-01&fim=2026-12-01`);

    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toMatch(/ECONNREFUSED|10\.0\.0\.1/);
  });
});

describe("primeiroDiaDoPdv", () => {
  test.each([[undefined, null], ["", null], ["01/12/2026", null], [" 2026-12-01 ", "2026-12-01"]])("%s → %s", (valor, esperado) => {
    expect(primeiroDiaDoPdv(valor)).toBe(esperado);
  });
});
