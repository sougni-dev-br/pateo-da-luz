import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../../config/database.js", () => ({ prisma: {} }));

import { desfazerParcelasDeCobranca, gravarParcelasDeCobranca, type Tx } from "../tip-cobranca-ciclo.js";
import type { ParcelaCobranca } from "../tip-cobranca.js";
import type { TipComputation } from "../tip-commission.types.js";

const USUARIO = { id: "u1", name: "Gerente" };
const NOVEMBRO = "nov";

function novoTx() {
  return {
    $queryRaw: vi.fn(async () => []),
    tipVale: { deleteMany: vi.fn(async () => ({ count: 0 })), create: vi.fn(async () => ({})), findMany: vi.fn(async (): Promise<unknown[]> => []) },
    tipCobrancaErrada: {
      findMany: vi.fn(async (): Promise<unknown[]> => []),
      update: vi.fn(async () => ({})),
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
    auditLog: { createMany: vi.fn(async () => ({ count: 0 })) },
  };
}
let tx: ReturnType<typeof novoTx>;
const comoTx = () => tx as unknown as Tx;
beforeEach(() => { tx = novoTx(); });

const parcela = (p: Partial<ParcelaCobranca>): ParcelaCobranca => ({
  cobrancaId: "c1", employeeId: "e1", valor: 90, saldoAntes: 300, saldoDepois: 210, perdoar: 0, descricao: "Picanha sem cobrar", referencia: null, ...p,
});
const apuracao = (parcelas: ParcelaCobranca[]) => ({
  periodId: NOVEMBRO, periodEnd: "2026-11-25T00:00:00.000Z",
  participants: [{ employeeId: "e1", participantId: "p1" }],
  parcelasCobranca: parcelas,
}) as unknown as TipComputation;
// Cobrança como o banco devolve no fechamento: parcelas = o já descontado em outros períodos.
const cobranca = (c: { status?: string; valorTotal?: number; perdoado?: number; descontado?: number[] } = {}) => ({
  id: "c1", status: c.status ?? "ABERTA", valorTotal: c.valorTotal ?? 300, perdoadoValor: c.perdoado ?? 0,
  parcelas: (c.descontado ?? []).map((amount) => ({ amount })),
});

describe("fechamento: grava as parcelas da cobrança errada", () => {
  test("parcela que não quita vira vale gravado, a cobrança segue aberta e nada vai à auditoria", async () => {
    tx.tipCobrancaErrada.findMany.mockResolvedValue([cobranca()]);
    await gravarParcelasDeCobranca(comoTx(), apuracao([parcela({})]), USUARIO);
    expect(tx.tipVale.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ participantId: "p1", type: "COBRANCA_ERRADA", amount: 90, cobrancaId: "c1", createdById: "u1" }),
    });
    expect(tx.tipCobrancaErrada.update).not.toHaveBeenCalled();
    expect(tx.auditLog.createMany).not.toHaveBeenCalled();
  });

  test("refaz só as parcelas de cobrança aberta deste período (a de cancelada que ficou não sai)", async () => {
    await gravarParcelasDeCobranca(comoTx(), apuracao([]), USUARIO);
    expect(tx.tipVale.deleteMany).toHaveBeenCalledWith({ where: { cobranca: { status: "ABERTA" }, participant: { periodId: NOVEMBRO } } });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  test("a última parcela quita a cobrança por este período e deixa registro de quem fechou", async () => {
    tx.tipCobrancaErrada.findMany.mockResolvedValue([cobranca({ descontado: [210] })]);
    await gravarParcelasDeCobranca(comoTx(), apuracao([parcela({ valor: 90, saldoAntes: 90, saldoDepois: 0 })]), USUARIO);
    expect(tx.tipCobrancaErrada.update).toHaveBeenCalledWith({
      where: { id: "c1" },
      data: expect.objectContaining({ status: "QUITADA", perdoadoValor: 0, encerradaPeriodId: NOVEMBRO }),
    });
    const [linha] = tx.auditLog.createMany.mock.calls[0][0].data;
    expect(linha).toMatchObject({
      userId: "u1", action: "QUITAR_TIP_COBRANCA", entity: "TipCobrancaErrada", entityId: "c1",
      previousValue: { status: "ABERTA", saldo: 90 },
      newValue: { status: "QUITADA", periodId: NOVEMBRO, ultimaParcela: 90, perdoado: 0 },
    });
  });

  test("na saída, o que não coube na gorjeta fica perdoado e a auditoria diz que foi perdão", async () => {
    tx.tipCobrancaErrada.findMany.mockResolvedValue([cobranca()]);
    await gravarParcelasDeCobranca(comoTx(), apuracao([parcela({ valor: 120, saldoAntes: 300, saldoDepois: 0, perdoar: 180 })]), USUARIO);
    expect(tx.tipCobrancaErrada.update.mock.calls[0][0].data).toMatchObject({ status: "QUITADA", perdoadoValor: 180 });
    const [linha] = tx.auditLog.createMany.mock.calls[0][0].data;
    expect(linha).toMatchObject({ action: "PERDOAR_TIP_COBRANCA", newValue: { ultimaParcela: 120, perdoado: 180 } });
  });

  test("cobrança corrigida enquanto o período fechava: para tudo, sem gravar parcela", async () => {
    tx.tipCobrancaErrada.findMany.mockResolvedValue([cobranca({ valorTotal: 250 })]);
    await expect(gravarParcelasDeCobranca(comoTx(), apuracao([parcela({})]), USUARIO)).rejects.toThrow(/mudou enquanto o período fechava/);
    expect(tx.tipVale.create).not.toHaveBeenCalled();
    expect(tx.auditLog.createMany).not.toHaveBeenCalled();
  });

  test("cobrança cancelada enquanto o período fechava: para tudo", async () => {
    tx.tipCobrancaErrada.findMany.mockResolvedValue([cobranca({ status: "CANCELADA" })]);
    await expect(gravarParcelasDeCobranca(comoTx(), apuracao([parcela({})]), USUARIO)).rejects.toThrow(/mudou/);
  });

  test("trava as cobranças antes de conferir o saldo", async () => {
    tx.tipCobrancaErrada.findMany.mockResolvedValue([cobranca()]);
    await gravarParcelasDeCobranca(comoTx(), apuracao([parcela({})]), USUARIO);
    const [sql] = tx.$queryRaw.mock.calls[0] as unknown as [TemplateStringsArray];
    expect(sql.join("?")).toMatch(/FOR UPDATE/);
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.tipCobrancaErrada.findMany.mock.invocationCallOrder[0]);
  });
});

type Encerramento = { status: string; perdoadoValor: number; encerradaPeriodId: string | null };
const valeDe = (id: string, amount: number, cobrancaId: string, c: Encerramento) => ({ id, amount, cobranca: { id: cobrancaId, ...c } });

describe("reabertura: desfaz as parcelas da cobrança errada", () => {
  test("quitada por este período volta a ficar aberta, sem perdão, com registro do motivo", async () => {
    tx.tipVale.findMany.mockResolvedValue([valeDe("v1", 90, "c1", { status: "QUITADA", perdoadoValor: 0, encerradaPeriodId: NOVEMBRO })]);
    tx.tipCobrancaErrada.findMany.mockResolvedValue([{ id: "c1", perdoadoValor: 0 }]);
    await desfazerParcelasDeCobranca(comoTx(), NOVEMBRO, USUARIO, "faltou lançar uma falta");
    expect(tx.tipVale.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["v1"] } } });
    expect(tx.tipCobrancaErrada.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["c1"] } }, data: { status: "ABERTA", perdoadoValor: 0, encerradaPeriodId: null },
    });
    const [linha] = tx.auditLog.createMany.mock.calls[0][0].data;
    expect(linha).toMatchObject({
      userId: "u1", action: "REABRIR_TIP_COBRANCA", entityId: "c1",
      previousValue: { status: "QUITADA", encerradaPeriodId: NOVEMBRO },
      newValue: { status: "ABERTA", perdoado: 0, parcelaApagada: 90, motivo: "Período da gorjeta reaberto: faltou lançar uma falta" },
    });
  });

  test("perdoada na saída por este período: o perdão é desfeito e a auditoria guarda quanto era", async () => {
    tx.tipVale.findMany.mockResolvedValue([valeDe("v1", 120, "c1", { status: "QUITADA", perdoadoValor: 180, encerradaPeriodId: NOVEMBRO })]);
    tx.tipCobrancaErrada.findMany.mockResolvedValue([{ id: "c1", perdoadoValor: 180 }]);
    await desfazerParcelasDeCobranca(comoTx(), NOVEMBRO, USUARIO, "rescisão lançada errada");
    expect(tx.tipVale.deleteMany).toHaveBeenCalled();
    expect(tx.auditLog.createMany.mock.calls[0][0].data[0]).toMatchObject({ previousValue: { perdoado: 180 }, newValue: { perdoado: 0, parcelaApagada: 120 } });
  });

  test("parcela de cobrança cancelada depois fica gravada e a cobrança não muda", async () => {
    tx.tipVale.findMany.mockResolvedValue([valeDe("v1", 90, "c1", { status: "CANCELADA", perdoadoValor: 0, encerradaPeriodId: null })]);
    await desfazerParcelasDeCobranca(comoTx(), NOVEMBRO, USUARIO, "faltou lançar uma falta");
    expect(tx.tipVale.deleteMany).not.toHaveBeenCalled();
    expect(tx.tipCobrancaErrada.updateMany).not.toHaveBeenCalled();
    expect(tx.auditLog.createMany).not.toHaveBeenCalled();
  });

  test("parcela de cobrança perdoada por um período posterior fica gravada", async () => {
    tx.tipVale.findMany.mockResolvedValue([valeDe("v1", 90, "c1", { status: "QUITADA", perdoadoValor: 50, encerradaPeriodId: "dez" })]);
    await desfazerParcelasDeCobranca(comoTx(), NOVEMBRO, USUARIO, "faltou lançar uma falta");
    expect(tx.tipVale.deleteMany).not.toHaveBeenCalled();
    expect(tx.auditLog.createMany).not.toHaveBeenCalled();
  });

  test("quitada por um período posterior volta a ficar aberta: a parcela desfeita vira saldo a cobrar", async () => {
    tx.tipVale.findMany.mockResolvedValue([valeDe("v1", 90, "c1", { status: "QUITADA", perdoadoValor: 0, encerradaPeriodId: "dez" })]);
    await desfazerParcelasDeCobranca(comoTx(), NOVEMBRO, USUARIO, "faltou lançar uma falta");
    expect(tx.tipVale.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["v1"] } } });
    expect(tx.tipCobrancaErrada.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["c1"] } }, data: { status: "ABERTA", encerradaPeriodId: null } });
    expect(tx.auditLog.createMany.mock.calls[0][0].data[0]).toMatchObject({
      action: "REABRIR_TIP_COBRANCA", previousValue: { encerradaPeriodId: "dez" }, newValue: { status: "ABERTA", parcelaApagada: 90 },
    });
  });

  test("parcela de cobrança ainda aberta só é apagada, sem auditoria (a cobrança não mudou de situação)", async () => {
    tx.tipVale.findMany.mockResolvedValue([valeDe("v1", 90, "c1", { status: "ABERTA", perdoadoValor: 0, encerradaPeriodId: null })]);
    await desfazerParcelasDeCobranca(comoTx(), NOVEMBRO, USUARIO, "faltou lançar uma falta");
    expect(tx.tipVale.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["v1"] } } });
    expect(tx.tipCobrancaErrada.updateMany).not.toHaveBeenCalled();
    expect(tx.auditLog.createMany).not.toHaveBeenCalled();
  });
});
