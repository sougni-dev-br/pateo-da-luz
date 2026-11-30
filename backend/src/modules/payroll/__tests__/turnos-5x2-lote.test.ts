import { describe, expect, test, vi } from "vitest";
import { MOTIVO_TURNOS_5X2, VIGENCIA_TURNOS_5X2, trocarTurnosPara8h } from "../turnos-5x2-lote.js";

function banco(pessoas: Array<{ id: string; firstName: string; lastName: string; shiftStart: string | null; shiftEnd: string | null }>, contagem = 1) {
  const tx = { employee: { updateMany: vi.fn(async () => ({ count: contagem })) }, employeeHistorico: { createMany: vi.fn() }, auditLog: { createMany: vi.fn() } };
  return { employee: { findMany: vi.fn(async () => pessoas) }, $transaction: vi.fn(async (fn: (t: typeof tx) => unknown, _o?: unknown) => fn(tx)), tx };
}
const ANA = { id: "a", firstName: "Ana", lastName: "Teste", shiftStart: "08:00", shiftEnd: "16:20" };
const BIA = { id: "b", firstName: "Bia", lastName: "Teste", shiftStart: "14:00", shiftEnd: "22:20" };
const CAIO = { id: "c", firstName: "Caio", lastName: "Teste", shiftStart: "16:00", shiftEnd: "22:00" };

describe("troca dos turnos para 8h em lote", () => {
  test("simulação: lista só quem tem 7h20, com o turno novo, e não grava", async () => {
    const db = banco([ANA, BIA, CAIO]);
    const r = await trocarTurnosPara8h(db as never, { gravar: false });
    expect(r.map((t) => `${t.nome}: ${t.de} → ${t.para}`)).toEqual(["Ana Teste: 08:00–16:20 → 08:00–17:00", "Bia Teste: 14:00–22:20 → 13:20–22:20"]);
    expect(db.$transaction).not.toHaveBeenCalled();
  });
  test("gravando: cadastro, uma linha de histórico por campo que mudou (vigente 01/12/2026) e auditoria", async () => {
    const db = banco([ANA, BIA]);
    await trocarTurnosPara8h(db as never, { gravar: true });
    expect(db.tx.employee.updateMany).toHaveBeenCalledWith({ where: { id: "a", shiftStart: "08:00", shiftEnd: "16:20" }, data: { shiftStart: "08:00", shiftEnd: "17:00" } });
    const linhas = db.tx.employeeHistorico.createMany.mock.calls[0][0].data;
    expect(linhas).toEqual([
      expect.objectContaining({ employeeId: "a", campo: "shiftEnd", valorAnterior: "16:20", valorNovo: "17:00", vigenteDesde: VIGENCIA_TURNOS_5X2, motivo: MOTIVO_TURNOS_5X2, origem: "AJUSTE_EM_LOTE" }),
      expect.objectContaining({ employeeId: "b", campo: "shiftStart", valorAnterior: "14:00", valorNovo: "13:20" }),
    ]);
    expect(VIGENCIA_TURNOS_5X2.toISOString().slice(0, 10)).toBe("2026-12-01");
    expect(db.tx.auditLog.createMany.mock.calls[0][0].data).toHaveLength(2);
    expect(db.$transaction.mock.calls[0][1]).toMatchObject({ timeout: 60_000 });
  });
  test("quem mudou o turno pela ficha no meio do caminho fica de fora", async () => {
    const db = banco([ANA], 0);
    const r = await trocarTurnosPara8h(db as never, { gravar: true });
    expect(r).toEqual([]);
    expect(db.tx.employeeHistorico.createMany).not.toHaveBeenCalled();
  });
});
