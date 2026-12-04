import { describe, expect, test, vi } from "vitest";
import { MOTIVO_INICIO_PATEO, VIGENCIA_PATEO, corrigirVigencia5x2 } from "../regime-5x2-vigencia.js";

// O Pateo começou a 5×2 em 01/12/2026: as linhas do lote (vigentes desde 16/12/2026) passam a 01/12.
function banco(n: number, alteradas = n) {
  const tx = { employeeHistorico: { updateMany: vi.fn(async () => ({ count: alteradas })) }, auditLog: { createMany: vi.fn() } };
  return {
    employeeHistorico: { findMany: vi.fn(async () => Array.from({ length: n }, (_, i) => ({ id: `h${i}`, employeeId: `e${i}` }))) },
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown, _o?: unknown) => fn(tx)),
    tx,
  };
}

describe("vigência da troca para 5×2", () => {
  test("simulação: conta e não grava", async () => {
    const db = banco(19);
    expect(await corrigirVigencia5x2(db as never, { gravar: false })).toBe(19);
    expect(db.$transaction).not.toHaveBeenCalled();
  });
  test("só as linhas do lote de regime vigentes desde 16/12/2026", async () => {
    const db = banco(0);
    await corrigirVigencia5x2(db as never, { gravar: true });
    expect(db.employeeHistorico.findMany.mock.calls[0][0].where).toMatchObject({ campo: "scheduleRegime", origem: "AJUSTE_EM_LOTE", vigenteDesde: new Date("2026-12-16T00:00:00Z") });
    expect(db.$transaction).not.toHaveBeenCalled();
  });
  test("gravando: 01/12/2026, motivo novo e um registro de auditoria por pessoa", async () => {
    const db = banco(2);
    await corrigirVigencia5x2(db as never, { gravar: true });
    expect(db.tx.employeeHistorico.updateMany.mock.calls[0][0].data).toEqual({ vigenteDesde: VIGENCIA_PATEO, motivo: MOTIVO_INICIO_PATEO });
    expect(VIGENCIA_PATEO.toISOString().slice(0, 10)).toBe("2026-12-01");
    expect(db.tx.auditLog.createMany.mock.calls[0][0].data).toHaveLength(2);
    expect(db.tx.auditLog.createMany.mock.calls[0][0].data[0]).toMatchObject({ action: "AJUSTE_VIGENCIA_REGIME_EM_LOTE", entityId: "e0" });
  });
  test("se alterar um número diferente do esperado, desfaz tudo", async () => {
    const db = banco(3, 2);
    await expect(corrigirVigencia5x2(db as never, { gravar: true })).rejects.toThrow(/nada gravado/);
  });
});
