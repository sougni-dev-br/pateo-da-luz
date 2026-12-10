import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../../config/database.js", () => {
  const prisma: Record<string, unknown> = {
    employee: { findFirst: vi.fn() },
    employeeVinculo: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
    company: { findMany: vi.fn(), findUnique: vi.fn() },
    payrollItem: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
    dRECategory: { findFirst: vi.fn() },
    $executeRaw: vi.fn(),
    $transaction: vi.fn(),
  };
  return { prisma };
});
vi.mock("../../security/security-utils.js", () => ({
  getSessionUser: vi.fn(), auditLog: vi.fn(), requestIp: vi.fn(() => "127.0.0.1"),
}));
vi.mock("../../cmv-real/cmv-real.service.js", () => ({ assertPeriodWritableForDate: vi.fn() }));

import { prisma } from "../../../config/database.js";
import { getSessionUser } from "../../security/security-utils.js";
import { assertPeriodWritableForDate } from "../../cmv-real/cmv-real.service.js";
import { vinculosRouter } from "../vinculos.routes.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = express();
app.use(express.json());
app.use("/payroll/vinculos", vinculosRouter);

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const emp = {
  id: "e1", companyId: "c-nova", admissionDate: d("2018-03-05"), admissaoCarteira: d("2024-09-01"),
  terminationDate: null, terminationReason: null,
};
const antigo = { id: "v2", numero: 90, employeeId: "e1", atual: false, companyId: "c-antiga", matricula: "9001", admissao: d("2018-03-05"), saida: d("2024-06-15"), motivo: null };
const termo = { grossAmount: 3000.5, otherDiscount: 200.5, otherDiscountLabel: "INSS", dueDate: "2024-06-24" };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getSessionUser).mockResolvedValue({ id: "u1", name: "Eli" } as never);
  vi.mocked(assertPeriodWritableForDate).mockResolvedValue(undefined as never);
  db.employee.findFirst.mockResolvedValue(emp);
  db.company.findMany.mockResolvedValue([{ id: "c-antiga", tradeName: "Empresa Antiga" }]);
  db.company.findUnique.mockResolvedValue({ id: "c-antiga" });
  db.employeeVinculo.findFirst.mockResolvedValue(antigo);
  db.employeeVinculo.findMany.mockResolvedValue([antigo]);
  db.employeeVinculo.create.mockImplementation(async ({ data }: { data: object }) => ({ id: "novo", numero: 91, ...data }));
  db.payrollItem.findFirst.mockResolvedValue(null);
  db.payrollItem.findMany.mockResolvedValue([]);
  db.payrollItem.create.mockImplementation(async ({ data }: { data: object }) => ({ id: "p1", ...data }));
  db.dRECategory.findFirst.mockResolvedValue({ id: "dre" });
  db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(db));
});

describe("vínculos do funcionário", () => {
  test("listar cria o vínculo atual de quem ainda não tem", async () => {
    db.employeeVinculo.findFirst.mockResolvedValue(null);
    const r = await request(app).get("/payroll/vinculos/e1");
    expect(r.status).toBe(200);
    expect(db.employeeVinculo.create).toHaveBeenCalledWith({ data: expect.objectContaining({ employeeId: "e1", atual: true }) });
  });

  test("registra um vínculo anterior sem mexer no cadastro", async () => {
    db.employeeVinculo.findMany.mockResolvedValue([]);
    const r = await request(app).post("/payroll/vinculos/e1").send({ companyId: "c-antiga", matricula: "9001", admissao: "2018-03-05", saida: "2024-06-15" });
    expect(r.status).toBe(201);
    expect(db.employeeVinculo.create).toHaveBeenLastCalledWith({ data: expect.objectContaining({ atual: false, companyId: "c-antiga", saida: d("2024-06-15") }) });
  });

  test("a rescisão lançada antes de a pessoa voltar passa para o vínculo anterior", async () => {
    db.employeeVinculo.findMany.mockResolvedValue([]);
    db.payrollItem.findMany.mockResolvedValue([
      { id: "antiga", competenceYear: 2024, competenceMonth: 6, amount: "50", deletedAt: null, details: null },
      { id: "de-agora", competenceYear: 2026, competenceMonth: 11, amount: "60", deletedAt: null, details: null },
    ]);
    const corpo = { companyId: "c-antiga", admissao: "2018-03-05", saida: "2024-06-15" };
    const semConfirmar = await request(app).post("/payroll/vinculos/e1").send(corpo);
    expect(semConfirmar.status).toBe(409);
    expect(semConfirmar.body.code).toBe("CONFIRMAR");
    expect(db.payrollItem.updateMany).not.toHaveBeenCalled();
    const r = await request(app).post("/payroll/vinculos/e1").send({ ...corpo, confirmaMoverRescisao: true });
    // Só as soltas: as de outro vínculo anterior ficam onde estão.
    expect(db.payrollItem.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ employeeId: "e1", vinculoId: null }) }));
    expect(r.body.rescisaoAdotada).toBe(true);
    expect(db.payrollItem.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["antiga"] } }, data: { vinculoId: "novo" } });
  });

  test("não exclui o vínculo atual nem um com rescisão lançada", async () => {
    db.employeeVinculo.findFirst.mockResolvedValue({ ...antigo, atual: true });
    expect((await request(app).delete("/payroll/vinculos/item/v1")).status).toBe(400);
    db.employeeVinculo.findFirst.mockResolvedValue(antigo);
    db.payrollItem.findFirst.mockResolvedValue({ id: "p1" });
    expect((await request(app).delete("/payroll/vinculos/item/v2")).status).toBe(409);
    expect(db.employeeVinculo.update).not.toHaveBeenCalled();
  });

  test("lança a rescisão do vínculo anterior na competência da saída", async () => {
    const r = await request(app).post("/payroll/vinculos/item/v2/rescisao").send(termo);
    expect(r.status).toBe(201);
    expect(db.payrollItem.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      employeeId: "e1", vinculoId: "v2", type: "RESCISAO", competenceYear: 2024, competenceMonth: 6,
      amount: 2800, dueDate: d("2024-06-24"), dreCategoryId: "dre", source: "MANUAL",
    }) });
  });

  test("não lança duas vezes, nem no vínculo atual, nem em período fechado", async () => {
    db.payrollItem.findFirst.mockResolvedValue({ id: "p1" });
    expect((await request(app).post("/payroll/vinculos/item/v2/rescisao").send(termo)).status).toBe(400);
    db.payrollItem.findFirst.mockResolvedValue(null);
    db.employeeVinculo.findFirst.mockResolvedValue({ ...antigo, atual: true });
    expect((await request(app).post("/payroll/vinculos/item/v1/rescisao").send(termo)).status).toBe(400);
    db.employeeVinculo.findFirst.mockResolvedValue(antigo);
    vi.mocked(assertPeriodWritableForDate).mockRejectedValue(new Error("Período fechado."));
    expect((await request(app).post("/payroll/vinculos/item/v2/rescisao").send(termo)).status).toBe(400);
    expect(db.payrollItem.create).not.toHaveBeenCalled();
  });

  test("revalida os períodos dentro da trava, antes de gravar", async () => {
    db.employeeVinculo.findMany.mockResolvedValue([antigo]);
    const r = await request(app).post("/payroll/vinculos/e1").send({ companyId: "c-antiga", admissao: "2020-01-01", saida: "2020-06-01" });
    expect(r.status).toBe(400);
    expect(db.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(db.employeeVinculo.findMany.mock.invocationCallOrder[0]);
  });

  test("pede confirmação quando já há rescisão do cadastro na mesma competência", async () => {
    db.payrollItem.findFirst.mockImplementation(async ({ where }: { where: { vinculoId: string | null } }) => (where.vinculoId === null ? { id: "do-cadastro" } : null));
    const r = await request(app).post("/payroll/vinculos/item/v2/rescisao").send(termo);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe("CONFIRMAR");
    expect(db.payrollItem.create).not.toHaveBeenCalled();
    expect((await request(app).post("/payroll/vinculos/item/v2/rescisao").send({ ...termo, confirmaOutraRescisao: true })).status).toBe(201);
  });

  test("não lança rescisão para funcionário excluído", async () => {
    db.employee.findFirst.mockResolvedValue(null);
    expect((await request(app).post("/payroll/vinculos/item/v2/rescisao").send(termo)).status).toBe(404);
    expect(db.payrollItem.create).not.toHaveBeenCalled();
  });

  test("devolve ao cadastro só a rescisão que foi movida", async () => {
    db.payrollItem.findMany.mockResolvedValue([
      { id: "movida", details: null }, { id: "do-vinculo", details: { vinculoNumero: 90 } },
    ]);
    const r = await request(app).post("/payroll/vinculos/item/v2/devolver-rescisao");
    expect(r.status).toBe(200);
    expect(db.payrollItem.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["movida"] } }, data: { vinculoId: null } });
  });

  test("não devolve se o cadastro já tem outra rescisão", async () => {
    db.payrollItem.findMany.mockResolvedValue([{ id: "movida", details: null }]);
    db.payrollItem.findFirst.mockResolvedValue({ id: "atual" });
    expect((await request(app).post("/payroll/vinculos/item/v2/devolver-rescisao")).status).toBe(409);
    expect(db.payrollItem.updateMany).not.toHaveBeenCalled();
  });
});
