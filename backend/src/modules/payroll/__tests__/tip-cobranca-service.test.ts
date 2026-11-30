import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../../config/database.js", () => ({
  prisma: { tipCobrancaErrada: { findMany: vi.fn() }, tipPeriod: { findMany: vi.fn() } },
}));

import { prisma } from "../../../config/database.js";
import { cobrancasAbertas } from "../tip-cobranca.service.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const NOVEMBRO = { id: "nov", periodStart: d("2026-10-26"), periodEnd: d("2026-11-25") };

const cobranca = (id: string, ocorrencia: string, parcelas: number[] = []) => ({
  id, employeeId: "e1", ocorrenciaEm: d(ocorrencia), referencia: null, descricao: "x",
  valorTotal: 300, perdoadoValor: 0, parcelas: parcelas.map((amount) => ({ amount })),
});

beforeEach(() => vi.clearAllMocks());

describe("cobranças que o período desconta", () => {
  test("com um período anterior ainda aberto, a cobrança dele não entra também neste", async () => {
    db.tipCobrancaErrada.findMany.mockResolvedValue([cobranca("julho", "2026-07-10"), cobranca("novembro", "2026-11-10")]);
    db.tipPeriod.findMany.mockResolvedValue([{ periodEnd: d("2026-07-25") }]);
    const abertas = await cobrancasAbertas(["e1"], NOVEMBRO);
    expect(abertas.map((c) => c.id)).toEqual(["novembro"]);
  });

  test("sem período anterior aberto, entra tudo que ocorreu até o fim do período, com o já descontado", async () => {
    db.tipCobrancaErrada.findMany.mockResolvedValue([cobranca("julho", "2026-07-10", [90, 60])]);
    db.tipPeriod.findMany.mockResolvedValue([]);
    const [c] = await cobrancasAbertas(["e1"], NOVEMBRO);
    expect(c).toMatchObject({ id: "julho", jaDescontado: 150, perdoado: 0, valorTotal: 300 });
    const filtro = db.tipCobrancaErrada.findMany.mock.calls[0][0].where;
    expect(filtro).toMatchObject({ status: "ABERTA", ocorrenciaEm: { lte: NOVEMBRO.periodEnd } });
  });

  test("ninguém na apuração: nem consulta", async () => {
    expect(await cobrancasAbertas([], NOVEMBRO)).toEqual([]);
    expect(db.tipCobrancaErrada.findMany).not.toHaveBeenCalled();
  });
});
