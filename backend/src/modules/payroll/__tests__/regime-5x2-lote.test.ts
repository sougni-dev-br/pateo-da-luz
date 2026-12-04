import { describe, expect, test, vi } from "vitest";
import { MOTIVO_FIM_DA_6X1, VIGENCIA_5X2, trocarRegimePara5x2 } from "../regime-5x2-lote.js";

// Troca em lote do regime 6×1 → 5×2 (EC 141/2026): cada pessoa ganha a linha no histórico do
// cadastro, vigente desde 16/12/2026, e o cadastro passa a 5×2. Sem "gravar", só lista.
function banco(pessoas: Array<{ id: string; firstName: string; lastName: string; scheduleRegime: string }>) {
  const tx = {
    employee: { updateMany: vi.fn(async () => ({ count: 1 })) },
    employeeHistorico: { createMany: vi.fn() },
    auditLog: { createMany: vi.fn() },
  };
  return {
    employee: { findMany: vi.fn(async () => pessoas.filter((p) => p.scheduleRegime === "SEIS_POR_UM")) },
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown, _opcoes?: unknown) => fn(tx)),
    tx,
  };
}

const ANA = { id: "a", firstName: "Ana", lastName: "Teste", scheduleRegime: "SEIS_POR_UM" };
const BIA = { id: "b", firstName: "Bia", lastName: "Teste", scheduleRegime: "SEIS_POR_UM" };

describe("troca do regime para 5×2 em lote", () => {
  test("simulação: lista quem muda e não grava nada", async () => {
    const db = banco([ANA, BIA, { id: "c", firstName: "Caio", lastName: "Teste", scheduleRegime: "CINCO_POR_DOIS" }]);
    const r = await trocarRegimePara5x2(db as never, { gravar: false });
    expect(r.map((p) => p.nome)).toEqual(["Ana Teste", "Bia Teste"]);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  test("gravando: cadastro em 5×2 e histórico vigente desde 01/12/2026, com o motivo", async () => {
    const db = banco([ANA]);
    await trocarRegimePara5x2(db as never, { gravar: true });
    // Só troca quem AINDA está em 6×1 no instante da gravação.
    expect(db.tx.employee.updateMany).toHaveBeenCalledWith({ where: { id: "a", scheduleRegime: "SEIS_POR_UM" }, data: { scheduleRegime: "CINCO_POR_DOIS" } });
    const linha = db.tx.employeeHistorico.createMany.mock.calls[0][0].data[0];
    expect(linha).toMatchObject({
      employeeId: "a", campo: "scheduleRegime", valorAnterior: "SEIS_POR_UM", valorNovo: "CINCO_POR_DOIS",
      vigenteDesde: VIGENCIA_5X2, motivo: MOTIVO_FIM_DA_6X1, origem: "AJUSTE_EM_LOTE",
    });
    expect(VIGENCIA_5X2.toISOString().slice(0, 10)).toBe("2026-12-01");
    // Banco remoto (EUA): a transação tem 60s, não os 5s padrão do Prisma.
    expect(db.$transaction.mock.calls[0][1]).toMatchObject({ timeout: 60_000 });
    // E fica na Auditoria do sistema, com uma ação própria.
    expect(db.tx.auditLog.createMany.mock.calls[0][0].data[0]).toMatchObject({
      action: "AJUSTE_REGIME_EM_LOTE", entity: "Employee", entityId: "a",
      previousValue: { scheduleRegime: "SEIS_POR_UM" }, newValue: { scheduleRegime: "CINCO_POR_DOIS", vigenteDesde: "2026-12-01" },
    });
  });

  test("quem mudou de regime no meio do caminho fica fora do histórico e da auditoria", async () => {
    const db = banco([ANA, BIA]);
    db.tx.employee.updateMany.mockImplementation((async ({ where }: { where: { id: string } }) => ({ count: where.id === "a" ? 1 : 0 })) as never);
    const r = await trocarRegimePara5x2(db as never, { gravar: true });
    expect(r.map((p) => p.id)).toEqual(["a"]);
    expect(db.tx.employeeHistorico.createMany.mock.calls[0][0].data).toHaveLength(1);
    expect(db.tx.auditLog.createMany.mock.calls[0][0].data).toHaveLength(1);
  });

  test("só ativos, não excluídos e ainda em 6×1", async () => {
    const db = banco([]);
    await trocarRegimePara5x2(db as never, { gravar: false });
    expect(db.employee.findMany.mock.calls[0][0].where).toMatchObject({ deletedAt: null, isActive: true, scheduleRegime: "SEIS_POR_UM" });
  });
});
