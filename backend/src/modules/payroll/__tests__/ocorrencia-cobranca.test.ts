import "express-async-errors";
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, test, vi } from "vitest";

// Ocorrência em R$: cobrança errada dividida entre pessoas; cada parte vira uma TipCobrancaErrada.
vi.mock("../../../config/database.js", () => {
  const prisma: Record<string, unknown> = {
    employee: { findMany: vi.fn() },
    tipCobrancaErrada: { create: vi.fn((args: unknown) => args), findMany: vi.fn() },
    tipPeriod: { findUnique: vi.fn() },
    ocorrenciaTipo: { findMany: vi.fn() },
    ocorrencia: { findMany: vi.fn() },
    $transaction: vi.fn(async (arg: unknown) => (typeof arg === "function" ? (arg as (tx: unknown) => unknown)(prisma) : arg)),
  };
  return { prisma };
});
vi.mock("../../security/security-utils.js", () => ({
  getSessionUser: vi.fn(), auditLog: vi.fn(), requestIp: vi.fn(() => "127.0.0.1"),
}));
vi.mock("../../security/menu-permissions.js", () => ({ userHasPermission: vi.fn() }));
vi.mock("../extras-comum.js", () => ({ hojeEmSaoPaulo: () => "2026-12-01" }));

import { prisma } from "../../../config/database.js";
import { userHasPermission } from "../../security/menu-permissions.js";
import { auditLog, getSessionUser } from "../../security/security-utils.js";
import { descricaoDaParte, dividirIgual, erroDaDivisao } from "../ocorrencias.js";
import { ocorrenciasRouter } from "../ocorrencias.routes.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = express();
app.use(express.json());
app.use("/payroll/ocorrencias", ocorrenciasRouter);

const pessoa = (id: string, firstName: string, participaGorjeta = true) => ({ id, firstName, lastName: "Teste", displayName: null, participaGorjeta });
const corpo = (o: Record<string, unknown> = {}) => ({
  data: "2026-11-28", descricao: "Erros de cobrança do salão", referencia: null, valorTotal: 280,
  divisao: [{ employeeId: "a", valor: 93.34 }, { employeeId: "b", valor: 93.33 }, { employeeId: "c", valor: 93.33 }], ...o,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getSessionUser).mockResolvedValue({ id: "u1", name: "Gerente" } as never);
  vi.mocked(userHasPermission).mockResolvedValue(true);
  db.employee.findMany.mockResolvedValue([pessoa("a", "Ana"), pessoa("b", "Bruno"), pessoa("c", "Carla")]);
  db.tipCobrancaErrada.findMany.mockResolvedValue([]);
  db.tipPeriod.findUnique.mockResolvedValue(null);
  db.ocorrenciaTipo.findMany.mockResolvedValue([]);
  db.ocorrencia.findMany.mockResolvedValue([]);
});

describe("divisão da cobrança", () => {
  test("partes iguais em centavos, a sobra vai para os primeiros", () => {
    expect(dividirIgual(280, 3)).toEqual([93.34, 93.33, 93.33]);
    expect(dividirIgual(100, 4)).toEqual([25, 25, 25, 25]);
    expect(dividirIgual(0.05, 3)).toEqual([0.02, 0.02, 0.01]);
    expect(dividirIgual(10, 0)).toEqual([]);
  });

  test("soma diferente do total ou pessoa repetida é erro", () => {
    expect(erroDaDivisao(280, [{ employeeId: "a", valor: 140 }, { employeeId: "b", valor: 140 }])).toBeNull();
    expect(erroDaDivisao(280, [{ employeeId: "a", valor: 100 }, { employeeId: "b", valor: 100 }])).toMatch(/soma R\$ 200,00.*R\$ 280,00/);
    expect(erroDaDivisao(10, [{ employeeId: "a", valor: 5 }, { employeeId: "a", valor: 5 }])).toMatch(/duas vezes/);
  });

  test("a descrição da parte diz o total e entre quantos", () => {
    expect(descricaoDaParte("Mesa 4", 280, 3)).toBe("Mesa 4 (rateio de R$ 280,00 entre 3)");
    expect(descricaoDaParte("Mesa 4", 50, 1)).toBe("Mesa 4");
  });
});

describe("POST /payroll/ocorrencias/cobrancas", () => {
  test("grava uma cobrança errada por pessoa, com a parte dela, e audita cada uma", async () => {
    const r = await request(app).post("/payroll/ocorrencias/cobrancas").send(corpo());
    expect(r.status).toBe(201);
    expect(r.body.ids).toHaveLength(3);
    const criadas = db.tipCobrancaErrada.create.mock.calls.map((c: [{ data: Record<string, unknown> }]) => c[0].data);
    expect(criadas.map((c: { employeeId: string; valorTotal: number }) => [c.employeeId, c.valorTotal])).toEqual([["a", 93.34], ["b", 93.33], ["c", 93.33]]);
    expect(criadas[0]).toMatchObject({ descricao: "Erros de cobrança do salão (rateio de R$ 280,00 entre 3)", createdByName: "Gerente" });
    expect((criadas[0].ocorrenciaEm as Date).toISOString().slice(0, 10)).toBe("2026-11-28");
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(auditLog).toHaveBeenCalledTimes(3);
    // A auditoria vai na mesma transação (recebe o cliente da transação), para não gravar pela metade.
    expect(vi.mocked(auditLog).mock.calls.every((c) => c[1] === prisma)).toBe(true);
  });

  test("sem a permissão de criar na gorjeta, 403 e nada é gravado", async () => {
    vi.mocked(userHasPermission).mockResolvedValue(false);
    const r = await request(app).post("/payroll/ocorrencias/cobrancas").send(corpo());
    expect(r.status).toBe(403);
    expect(userHasPermission).toHaveBeenCalledWith(expect.anything(), "payroll-tips", "create");
    expect(db.tipCobrancaErrada.create).not.toHaveBeenCalled();
  });

  test("falha na auditoria derruba a transação inteira (nada fica gravado)", async () => {
    vi.mocked(auditLog).mockRejectedValueOnce(new Error("falha"));
    const r = await request(app).post("/payroll/ocorrencias/cobrancas").send(corpo());
    expect(r.status).toBe(500);
  });

  test("soma que não bate não grava nada", async () => {
    const r = await request(app).post("/payroll/ocorrencias/cobrancas").send(corpo({ valorTotal: 300 }));
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/soma/);
    expect(db.tipCobrancaErrada.create).not.toHaveBeenCalled();
  });

  test("quem não participa da gorjeta barra a divisão inteira", async () => {
    db.employee.findMany.mockResolvedValue([pessoa("a", "Ana"), pessoa("b", "Bruno", false), pessoa("c", "Carla")]);
    const r = await request(app).post("/payroll/ocorrencias/cobrancas").send(corpo());
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/Bruno Teste não participa da gorjeta/);
    expect(db.tipCobrancaErrada.create).not.toHaveBeenCalled();
  });

  test("data futura e valor com 3 casas são recusados", async () => {
    expect((await request(app).post("/payroll/ocorrencias/cobrancas").send(corpo({ data: "2026-12-02" }))).status).toBe(400);
    expect((await request(app).post("/payroll/ocorrencias/cobrancas").send(corpo({ valorTotal: 280.001 }))).status).toBe(400);
  });

  test("sem sessão, 401", async () => {
    vi.mocked(getSessionUser).mockResolvedValue(null as never);
    expect((await request(app).post("/payroll/ocorrencias/cobrancas").send(corpo())).status).toBe(401);
  });
});

describe("GET /payroll/ocorrencias — cobranças em R$", () => {
  const cobranca = { id: "c1", employeeId: "a", ocorrenciaEm: new Date("2026-11-28T00:00:00Z"), referencia: null, descricao: "x", valorTotal: 93.34, status: "ABERTA", perdoadoValor: 0, parcelas: [], employee: { firstName: "Ana", lastName: "Teste", displayName: null }, createdByName: "G", createdAt: new Date(), canceledAt: null, canceledByName: null, cancelReason: null };

  test("quem vê a gorjeta recebe as cobranças do ciclo", async () => {
    db.tipCobrancaErrada.findMany.mockResolvedValue([cobranca]);
    const r = await request(app).get("/payroll/ocorrencias?ano=2026&mes=12");
    expect(r.status).toBe(200);
    expect(r.body.cobrancas).toHaveLength(1);
  });

  test("sem ver a gorjeta, as cobranças nem são lidas", async () => {
    vi.mocked(userHasPermission).mockResolvedValue(false);
    const r = await request(app).get("/payroll/ocorrencias?ano=2026&mes=12");
    expect(r.status).toBe(200);
    expect(r.body.cobrancas).toEqual([]);
    expect(db.tipCobrancaErrada.findMany).not.toHaveBeenCalled();
  });
});
