import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../../config/database.js", () => ({ prisma: {} }));
vi.mock("../../cmv-real/cmv-real.service.js", () => ({ assertPeriodWritableForDate: vi.fn() }));

import { assertPeriodWritableForDate } from "../../cmv-real/cmv-real.service.js";
import { moverTituloDeFerias, titulosForaDaData } from "../ferias-titulo.js";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe("titulosForaDaData", () => {
  const titulo = (inicio: string, fim = "2027-02-02") => ({ id: "t1", inicio, fim, vencimento: inicio });
  const prog = (id: string, gozoInicio: string, status = "PROGRAMADA") => ({ id, gozoInicio, status, dias: 30 });
  const soltos = (p: ReturnType<typeof prog>[], t: ReturnType<typeof titulo>[], hoje = "2026-12-01", com: string[] = []) => titulosForaDaData(p, t, hoje, new Set(com));

  test("título que ficou com a data antiga vai para a programação mais próxima", () => {
    const achados = soltos([prog("a", "2027-01-11"), prog("b", "2027-07-05")], [titulo("2027-01-04")]);
    expect(achados.get("a")?.id).toBe("t1");
    expect(achados.size).toBe(1);
  });

  test("título com o mesmo início de uma programação não é solto, nem o que está longe", () => {
    expect(soltos([prog("a", "2027-01-04")], [titulo("2027-01-04")]).size).toBe(0);
    expect(soltos([prog("a", "2027-06-07")], [titulo("2027-01-04")]).size).toBe(0);
  });

  test("não é destas férias: outra quantidade de dias, gozo já começado ou programação que já tem título", () => {
    expect(soltos([prog("a", "2027-01-11")], [titulo("2027-01-04", "2027-01-17")]).size).toBe(0);
    expect(soltos([prog("a", "2027-01-11")], [titulo("2027-01-04")], "2027-01-05").size).toBe(0);
    expect(soltos([prog("a", "2027-01-11")], [titulo("2027-01-04")], "2026-12-01", ["2027-01-11"]).size).toBe(0);
  });

  test("férias já gozadas não recebem título de outra data", () => {
    expect(soltos([prog("a", "2027-01-11", "GOZADA")], [titulo("2027-01-04")]).size).toBe(0);
  });
});

describe("moverTituloDeFerias", () => {
  const gravado = (extra: Record<string, unknown> = {}) => ({
    id: "t1", periodStart: d("2027-01-04"), periodEnd: d("2027-02-02"), dueDate: d("2027-01-02"),
    competenceYear: 2027, competenceMonth: 1, periodLabel: "Férias", paymentDate: null, folhaLoteId: null, ...extra,
  });
  const tx = { $executeRaw: vi.fn(), employeeScheduleDay: { findFirst: vi.fn() }, payrollItem: { findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn() } };
  /** A 1ª busca é o título; a 2ª, outro começando na data nova. */
  const achar = (t: unknown, repetido: unknown = null) => tx.payrollItem.findFirst.mockResolvedValueOnce(t).mockResolvedValueOnce(repetido);
  const mover = (extra: Partial<Parameters<typeof moverTituloDeFerias>[1]> = {}) =>
    moverTituloDeFerias(tx as never, { tituloId: "t1", employeeId: "e1", gozoInicio: "2027-01-11", dias: 30, userId: "u1", iniciosDeOutras: [], antes: { gozoInicio: "2027-01-04", dias: 30 }, hoje: "2026-12-01", ...extra });

  beforeEach(() => {
    vi.resetAllMocks();
    tx.payrollItem.findFirst.mockImplementation(async ({ where }: { where: { periodStart?: Date } }) => (where.periodStart ? null : gravado()));
    tx.payrollItem.findMany.mockResolvedValue([]);
  });

  test("leva início, fim e vencimento para as datas novas, sem mexer no valor", async () => {
    await mover();
    const { data } = tx.payrollItem.update.mock.calls[0][0];
    expect(data).toMatchObject({ periodStart: d("2027-01-11"), periodEnd: d("2027-02-09"), dueDate: d("2027-01-09"), competenceMonth: 1, periodLabel: "Férias" });
    expect(data).not.toHaveProperty("amount");
  });

  test("em outro mês, muda a competência e usa um rótulo livre", async () => {
    tx.payrollItem.findMany.mockResolvedValue([{ periodLabel: "Férias" }]);
    await mover({ gozoInicio: "2027-03-01", dias: 20 });
    const { data } = tx.payrollItem.update.mock.calls[0][0];
    expect(data).toMatchObject({ competenceYear: 2027, competenceMonth: 3, periodEnd: d("2027-03-20") });
    expect(data.periodLabel).not.toBe("Férias");
  });

  test.each([
    ["pago", { paymentDate: d("2027-01-02") }],
    ["em folha liberada", { folhaLoteId: "l1" }],
  ])("recusa título %s", async (_nome, extra) => {
    achar(gravado(extra));
    await expect(mover()).rejects.toMatchObject({ status: 409 });
    expect(tx.payrollItem.update).not.toHaveBeenCalled();
  });

  test("recusa quando já há outro título na data nova ou há afastamento nela", async () => {
    achar(gravado(), { id: "t2" });
    await expect(mover()).rejects.toMatchObject({ status: 409 });
    tx.employeeScheduleDay.findFirst.mockResolvedValueOnce({ date: d("2027-01-15") });
    await expect(mover()).rejects.toMatchObject({ status: 409 });
    expect(tx.payrollItem.update).not.toHaveBeenCalled();
  });

  test("recusa título de outra duração; pago no meio da gravação vira 409", async () => {
    tx.payrollItem.findFirst.mockResolvedValueOnce(gravado({ periodStart: d("2027-01-05"), periodEnd: d("2027-01-18") }));
    await expect(mover()).rejects.toMatchObject({ status: 409 });
    tx.payrollItem.update.mockRejectedValueOnce({ code: "P2025" });
    await expect(mover()).rejects.toMatchObject({ status: 409 });
  });

  test("recusa título que é de outra programação, inexistente ou de mês fechado", async () => {
    await expect(mover({ iniciosDeOutras: ["2027-01-04"] })).rejects.toMatchObject({ status: 409 });
    tx.payrollItem.findFirst.mockResolvedValueOnce(null);
    await expect(mover()).rejects.toMatchObject({ status: 404 });
    vi.mocked(assertPeriodWritableForDate).mockRejectedValueOnce(new Error("fechado"));
    await expect(mover()).rejects.toMatchObject({ status: 400 });
    expect(tx.payrollItem.update).not.toHaveBeenCalled();
  });
});
