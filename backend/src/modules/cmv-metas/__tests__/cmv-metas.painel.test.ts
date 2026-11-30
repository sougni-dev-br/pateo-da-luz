import { beforeEach, describe, expect, test, vi } from "vitest";

const queryRaw = vi.fn();
const metaFindMany = vi.fn();
const cicloFindMany = vi.fn();
vi.mock("../../../config/database.js", () => ({
  prisma: {
    $queryRaw: (...a: unknown[]) => queryRaw(...a),
    cmvMeta: { findMany: (...a: unknown[]) => metaFindMany(...a) },
    inventorySector: { findMany: vi.fn().mockResolvedValue([{ id: "s1", name: "FREEZER" }]) },
    cmvPeriod: { findMany: (...a: unknown[]) => cicloFindMany(...a) },
  },
}));
const getCmvPeriod = vi.fn();
vi.mock("../../cmv-real/cmv-real.service.js", () => ({ getCmvPeriod: (...a: unknown[]) => getCmvPeriod(...a) }));
vi.mock("../../cmv-real/cmv-purchase-base.service.js", () => ({
  cmvPurchasePredicate: () => ({}),
  getCmvPurchaseTotalsByPurchaseDateRange: vi.fn().mockResolvedValue({ total: 50000, count: 3 }),
}));
vi.mock("../../payroll/extras-comum.js", () => ({ hojeEmSaoPaulo: () => "2026-11-25" }));

import { montarPainel } from "../cmv-metas.service.js";

const metaGeral = { id: "g", escopo: "GERAL", sectorId: null, alvoPercentual: 60, alertaPercentual: 55, vigenciaInicio: new Date("2026-01-01T00:00:00Z"), vigenciaFim: null, observacao: null };
const metaSetor = { id: "s", escopo: "SETOR", sectorId: "s1", alvoPercentual: 25, alertaPercentual: 22, vigenciaInicio: new Date("2026-01-01T00:00:00Z"), vigenciaFim: null, observacao: null };

beforeEach(() => {
  vi.clearAllMocks();
  metaFindMany.mockResolvedValue([metaGeral, metaSetor]);
  cicloFindMany.mockResolvedValue([]);
  queryRaw.mockImplementation(async (strings: TemplateStringsArray) => {
    const sql = strings.join(" ");
    const porDia = sql.includes("to_char");
    if (sql.includes("RevenueEntry")) return porDia ? diasCom(100000) : [{ total: 96000 }];
    if (sql.includes('"PurchaseOrder"')) return [];
    if (porDia) return diasCom(50000);
    return [{ sectorId: "s1", total: 24000 }];
  });
});

// Todo mês de 2026 com 100 mil de faturamento e 50 mil de compras de CMV, lançados no dia 10.
// O dia 28/11 (depois de "hoje", 25/11) tem um lançamento a mais, que não pode entrar em novembro.
const MESES = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`);
const diasCom = (total: number) => [...MESES.map((mes) => ({ dia: `${mes}-10`, total })), { dia: "2026-11-28", total: 999999 }];
/** Ciclo que termina no dia 20 do mês (aaaa-mm). */
const ciclo = (mes: string, dados: Record<string, unknown>) => [{ dataFinal: new Date(`${mes}-20T00:00:00Z`), ...dados }];

const geral = (p: Awaited<ReturnType<typeof montarPainel>>) => p.linhas.find((l) => l.escopo === "GERAL")!;

describe("montarPainel — base do realizado", () => {
  test("ciclo fechado no mês: o realizado é o CMV real (razão vira %), não compras ÷ faturamento", async () => {
    cicloFindMany.mockResolvedValue(ciclo("2026-04", { id: "c1", name: "CMV abr", status: "CLOSED", cmvPercentual: 0.65 }));
    const p = await montarPainel(2026, 4);
    const g = geral(p);
    expect(g.base).toBe("CMV_REAL");
    expect(g.realizadoPercentual).toBe(65);
    expect(g.comprasSobreFaturamento).toBe(50);
    expect(g.status).toBe("VERMELHO"); // 65 > meta 60
    expect(g.projecao).toBeNull();
    expect(getCmvPeriod).not.toHaveBeenCalled(); // fechado vale pelo valor congelado
  });

  test("ciclo aberto que já terminou é recalculado, não usa o valor gravado", async () => {
    cicloFindMany.mockResolvedValue(ciclo("2026-05", { id: "c2", name: "CMV mai", status: "OPEN", cmvPercentual: 0.9 }));
    getCmvPeriod.mockResolvedValue({ cmvPercentual: 0.5 });
    const g = geral(await montarPainel(2026, 5));
    expect(getCmvPeriod).toHaveBeenCalledWith("c2");
    expect(g.realizadoPercentual).toBe(50);
    expect(g.status).toBe("VERDE");
  });

  test("falha ao recalcular o ciclo aberto cai no valor gravado, sem derrubar o painel", async () => {
    cicloFindMany.mockResolvedValue(ciclo("2026-05", { id: "c3", name: "CMV mai", status: "OPEN", cmvPercentual: 0.58 }));
    getCmvPeriod.mockRejectedValue(new Error("sem snapshot"));
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(geral(await montarPainel(2026, 5)).realizadoPercentual).toBe(58);
    // A falha não some: fica no log do servidor.
    expect(erro).toHaveBeenCalledWith(expect.stringContaining("c3"), "sem snapshot");
    erro.mockRestore();
  });

  test("sem ciclo no mês corrente: usa compras ÷ faturamento e projeta o fim do mês", async () => {
    const g = geral(await montarPainel(2026, 11));
    expect(g.base).toBe("COMPRAS");
    expect(g.realizadoPercentual).toBe(50);
    // Hoje é 25/11: o ritmo usa o faturamento até ontem (96 mil em 24 dias) e não os 100 mil de até hoje em 25 dias.
    expect(g.projecao!.faturamentoProjetado).toBe(120000);
  });

  test("histórico de 6 meses sai de consultas agrupadas por mês, não de uma por mês", async () => {
    cicloFindMany.mockResolvedValue(ciclo("2026-09", { id: "c9", name: "CMV set", status: "CLOSED", cmvPercentual: 0.48 }));
    const p = await montarPainel(2026, 11);
    expect(p.historico.map((h) => h.mes)).toEqual(["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]);
    expect(p.historico.find((h) => h.mes === "2026-09")).toMatchObject({ base: "CMV_REAL", realizadoPercentual: 48 });
    expect(p.historico.find((h) => h.mes === "2026-10")).toMatchObject({ base: "COMPRAS", realizadoPercentual: 50 });
    expect(cicloFindMany).toHaveBeenCalledOnce();
    const porMes = queryRaw.mock.calls.filter(([strings]) => (strings as string[]).join(" ").includes("to_char"));
    expect(porMes).toHaveLength(2); // faturamento e compras
  });

  test("mês futuro: o mês corrente do histórico continua parando em hoje", async () => {
    const p = await montarPainel(2027, 1);
    expect(p.historico.find((h) => h.mes === "2026-11")).toMatchObject({ faturamento: 100000, compras: 50000 });
  });

  test("ciclo sem percentual (faturamento zero) não vira base: cai em compras ÷ faturamento", async () => {
    cicloFindMany.mockResolvedValue(ciclo("2026-06", { id: "c4", name: "CMV jun", status: "CLOSED", cmvPercentual: null }));
    expect(geral(await montarPainel(2026, 6)).base).toBe("COMPRAS");
  });

  test("setor é sempre compras ÷ faturamento, mesmo com ciclo fechado", async () => {
    cicloFindMany.mockResolvedValue(ciclo("2026-04", { id: "c1", name: "CMV abr", status: "CLOSED", cmvPercentual: 0.65 }));
    const setor = (await montarPainel(2026, 4)).linhas.find((l) => l.sectorId === "s1")!;
    expect(setor.base).toBe("COMPRAS");
    expect(setor.realizadoPercentual).toBe(24);
    expect(setor.status).toBe("AMARELO"); // 22 <= 24 <= 25
  });
});
