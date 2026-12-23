import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../../config/database.js", () => ({ prisma: {} }));

import { carregarEscalaHistorica, gravarFotoDoDesligamento } from "../escala-historica.service.js";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const novoDb = (): any => ({
  employeeScheduleDay: { findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn().mockResolvedValue(null) },
  pontoDia: { findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn().mockResolvedValue(null) },
  payrollItem: { findMany: vi.fn().mockResolvedValue([]) },
  feriasProgramacao: { findMany: vi.fn().mockResolvedValue([]) },
  escalaDesligamentoDia: { findMany: vi.fn().mockResolvedValue([]), createMany: vi.fn().mockResolvedValue({ count: 0 }) },
});
let db: ReturnType<typeof novoDb>;
beforeEach(() => { db = novoDb(); });

const desligada = { id: "e1", admissionDate: d("2026-07-01"), terminationDate: d("2026-07-05") };

describe("gravarFotoDoDesligamento", () => {
  test("sem data de desligamento não grava nada", async () => {
    expect(await gravarFotoDoDesligamento(db, { ...desligada, terminationDate: null }, "u1")).toBe(0);
    expect(db.escalaDesligamentoDia.createMany).not.toHaveBeenCalled();
  });

  test("grava um dia por data da admissão ao desligamento, com situação e origem, sem notas", async () => {
    db.employeeScheduleDay.findMany.mockResolvedValue([{ date: d("2026-07-02"), type: "ATESTADO" }]);
    db.escalaDesligamentoDia.createMany.mockResolvedValue({ count: 5 });
    expect(await gravarFotoDoDesligamento(db, desligada, "u1")).toBe(5);
    const args = db.escalaDesligamentoDia.createMany.mock.calls[0][0];
    expect(args.skipDuplicates).toBe(true);
    expect(args.data).toHaveLength(5);
    expect(args.data[1]).toMatchObject({ employeeId: "e1", date: d("2026-07-02"), situacao: "ATESTADO", origem: "ESCALA", snapshotById: "u1" });
    expect(args.data[0]).toMatchObject({ situacao: "TRABALHOU", origem: "PRESUMIDO" });
    expect(Object.keys(args.data[0])).not.toContain("notes");
  });

  test("a foto é calculada sem usar uma foto anterior (semFoto)", async () => {
    await gravarFotoDoDesligamento(db, desligada, "u1");
    expect(db.escalaDesligamentoDia.findMany).not.toHaveBeenCalled();
  });

  test("sem admissão no cadastro, começa no primeiro dia com registro; sem registro nenhum, não grava", async () => {
    const semAdmissao = { ...desligada, admissionDate: null };
    expect(await gravarFotoDoDesligamento(db, semAdmissao, "u1")).toBe(0);
    expect(db.escalaDesligamentoDia.createMany).not.toHaveBeenCalled();

    db.employeeScheduleDay.findFirst.mockResolvedValue({ date: d("2026-07-04") });
    db.escalaDesligamentoDia.createMany.mockResolvedValue({ count: 2 });
    await gravarFotoDoDesligamento(db, semAdmissao, "u1");
    expect(db.escalaDesligamentoDia.createMany.mock.calls[0][0].data.map((x: { date: Date }) => x.date.toISOString().slice(0, 10))).toEqual(["2026-07-04", "2026-07-05"]);
  });
});

describe("carregarEscalaHistorica com foto do desligamento", () => {
  test("a foto vence a escala viva alterada depois do desligamento", async () => {
    db.employeeScheduleDay.findMany.mockResolvedValue([{ date: d("2026-07-02"), type: "TURNO" }]);
    db.escalaDesligamentoDia.findMany.mockResolvedValue([{ date: d("2026-07-02"), situacao: "FOLGA" }]);
    const { dias } = await carregarEscalaHistorica(db, desligada, "2026-07-01", "2026-07-06");
    expect(dias[1]).toMatchObject({ situacao: "FOLGA", origem: "SNAPSHOT" });
    expect(dias[5].situacao).toBe("APOS_DESLIGAMENTO");
  });

  test("quem não tem data de desligamento (reativado) não usa a foto", async () => {
    const { dias } = await carregarEscalaHistorica(db, { ...desligada, terminationDate: null }, "2026-07-01", "2026-07-02");
    expect(db.escalaDesligamentoDia.findMany).not.toHaveBeenCalled();
    expect(dias.every((x) => x.origem !== "SNAPSHOT")).toBe(true);
  });

  test("férias da programação (RH) entram com o fim do gozo calculado", async () => {
    db.feriasProgramacao.findMany.mockResolvedValue([{ gozoInicio: d("2026-07-03"), dias: 2 }]);
    const { dias } = await carregarEscalaHistorica(db, { ...desligada, terminationDate: null }, "2026-07-02", "2026-07-05");
    expect(dias.map((x) => x.situacao)).toEqual(["SEM_REGISTRO", "FERIAS", "FERIAS", "SEM_REGISTRO"]);
  });
});
