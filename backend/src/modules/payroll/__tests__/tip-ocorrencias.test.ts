import { beforeEach, describe, expect, test, vi } from "vitest";

// Ocorrências (Pessoas → Ocorrências) na apuração da gorjeta: os pontos das ocorrências do ciclo
// descontam do rateio junto com o ajuste do mês; o ajuste digitado continua separado na tela
// e o retrato do fechamento guarda os pontos das ocorrências.
vi.mock("../../../config/database.js", () => ({
  prisma: {
    // Sem histórico do cadastro: vale o valor atual.
    employeeHistorico: { findMany: vi.fn(async () => []) },
    tipPeriod: { findUnique: vi.fn() , findMany: vi.fn(async () => []) },
    ocorrencia: { groupBy: vi.fn(async () => []) },
    // Sem cobrança errada em aberto: a apuração consulta a tabela a cada cálculo.
    tipCobrancaErrada: { findMany: vi.fn(async () => []) },
    employeeScheduleDay: { groupBy: vi.fn(), findMany: vi.fn() },
    revenueEntry: { aggregate: vi.fn() },
    payrollItem: { findMany: vi.fn() },
    tipPeriodClosing: { findFirst: vi.fn() },
    tipReserveMovement: { findMany: vi.fn(), aggregate: vi.fn() },
    payrollSettings: { findUnique: vi.fn() },
  },
}));

import { prisma } from "../../../config/database.js";
import { computeTipCommission } from "../tip-commission.service.js";
import { montarRetrato } from "../tip-fechamento.service.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

function participante(id: string, over: Record<string, unknown> = {}) {
  return {
    id: `tp-${id}`, employeeId: id, kind: "PONTOS", basePoints: 4, points: 4, pointsAdjustment: 0, fixedAmount: null,
    faltas: null, atestados: null, ferias: null, outrosDias: 0, diasPrevistosOverride: null,
    descontaFalta: null, descontaAtestado: null, descontaFerias: null, descontaOutros: null, proporcionalEntrada: null,
    rescisaoServicoBruto: null, rescisaoValorFixo: null, rescisaoRecibo: null, diasSalarioOverride: null,
    gorjetaReal: null, gorjetaRealMotivo: null, gorjetaRealPor: null, gorjetaRealEm: null,
    rateioAmount: 0, netCommission: 0, salarioProporcional: 0, totalAPagar: 0, functionName: "Garçom",
    horaExtra: null, adicionalNoturno: null, justificada: false, vales: [],
    employee: {
      firstName: "Pessoa", lastName: id, displayName: null, isActive: true, companyId: null, company: null,
      modality: "CLT", baseSalary: null, pixKeyType: null, pixKey: null, admissionDate: d("2025-01-01"), terminationDate: null,
      pontosExtra: null, tipFunction: { name: "Garçom", points: 4, minPoints: null, maxPoints: null },
    },
    ...over,
  };
}

function periodo(participants: unknown[], status: "OPEN" | "CLOSED" = "OPEN") {
  db.tipPeriod.findUnique.mockResolvedValue({
    id: "per1", code: "GOR-2026-0009", label: "Gorjeta 26/08–25/09", status,
    periodStart: d("2026-08-26"), periodEnd: d("2026-09-25"),
    grossPool: 20000, servicoFaturamento: 20000, ajusteServico: 0, ajusteServicoMotivo: null, deductionPercent: 20, pointsTotal: 100,
    diasPadrao: 26, descontaFalta: true, descontaAtestado: true, descontaFerias: true, descontaOutros: false, proporcionalEntrada: true,
    reservaPontos: 0, participants,
  });
}

const grupo = (employeeId: string, type: string, n: number) => ({ employeeId, type, _count: { _all: n } });

beforeEach(() => {
  vi.clearAllMocks();
  db.employeeScheduleDay.groupBy.mockResolvedValue([]);
  db.employeeScheduleDay.findMany.mockResolvedValue([]);
  db.revenueEntry.aggregate.mockResolvedValue({ _sum: { serviceAmount: 10000 } });
  db.payrollItem.findMany.mockResolvedValue([]);
  db.tipPeriodClosing.findFirst.mockResolvedValue(null);
  db.tipReserveMovement.findMany.mockResolvedValue([]);
  db.tipReserveMovement.aggregate.mockResolvedValue({ _sum: { amount: 0 } });
  db.payrollSettings.findUnique.mockResolvedValue({ id: "singleton", advancePercent: 40, advanceDueDay: 20 });
  db.ocorrencia.groupBy.mockResolvedValue([]);
});

describe("ocorrências na apuração", () => {
  test("descontam os pontos da pessoa e liberam valor para os outros", async () => {
    periodo([participante("a"), participante("b")]);
    const sem = await computeTipCommission(2026, 9);

    db.ocorrencia.groupBy.mockResolvedValue([{ employeeId: "a", _sum: { pontos: 1.5 } }]);
    const com = await computeTipCommission(2026, 9);

    // Consulta só as não canceladas do ciclo.
    expect(db.ocorrencia.groupBy.mock.calls[0][0].where).toMatchObject({
      canceledAt: null, data: { gte: d("2026-08-26"), lte: d("2026-09-25") },
    });
    const aSem = sem.participants.find((p) => p.employeeId === "a")!;
    const a = com.participants.find((p) => p.employeeId === "a")!;
    const b = com.participants.find((p) => p.employeeId === "b")!;
    expect(a.pontosOcorrencias).toBe(1.5);
    expect(a.pointsAdjustment).toBe(0);
    expect(a.points).toBe(aSem.points - 1.5);
    expect(a.rateioAmount).toBeLessThan(aSem.rateioAmount);
    expect(b.pontosOcorrencias).toBe(0);

    const retrato = montarRetrato(com, []);
    expect(retrato.participants.find((p) => p.employeeId === "a")).toMatchObject({ ajuste: 0, ocorrencias: 1.5 });
    expect(retrato.participants.find((p) => p.employeeId === "b")).not.toHaveProperty("ocorrencias");
  });

  test("período fechado lê os pontos do retrato, não a tabela", async () => {
    periodo([participante("a")], "CLOSED");
    db.tipPeriodClosing.findFirst.mockResolvedValue({
      id: "f1", code: "GOR-2026-0009/v1", version: 1, closedAt: new Date(), closedByName: "Teste",
      participants: [{ employeeId: "a", ocorrencias: 1 }],
    });
    // Ocorrência gravada durante o fechamento: está na tabela, mas não muda o fechado.
    db.ocorrencia.groupBy.mockResolvedValue([{ employeeId: "a", _sum: { pontos: 5 } }]);
    const comp = await computeTipCommission(2026, 9);
    expect(db.ocorrencia.groupBy).not.toHaveBeenCalled();
    // Os pontos do fechado são os gravados no fechamento (4 no cenário), não um recálculo.
    expect(comp.participants[0]).toMatchObject({ pontosOcorrencias: 1, points: 4 });
  });

  test("somam com o ajuste do mês e nunca deixam os pontos negativos", async () => {
    periodo([participante("a", { pointsAdjustment: 1 })]);
    db.ocorrencia.groupBy.mockResolvedValue([{ employeeId: "a", _sum: { pontos: 2 } }]);
    const comp = await computeTipCommission(2026, 9);
    expect(comp.participants[0]).toMatchObject({ pointsAdjustment: 1, pontosOcorrencias: 2, points: 3 });

    db.ocorrencia.groupBy.mockResolvedValue([{ employeeId: "a", _sum: { pontos: 50 } }]);
    const estourado = await computeTipCommission(2026, 9);
    expect(estourado.participants[0].points).toBe(0);
  });
});

// O Ponto não entra aqui: faltas e horas vêm da Escala (vazia) e do participante.
vi.mock("../ponto-apuracao.js", () => ({ carregarPontoDaApuracao: async () => ({ faltas: () => null, horas: () => null }) }));
