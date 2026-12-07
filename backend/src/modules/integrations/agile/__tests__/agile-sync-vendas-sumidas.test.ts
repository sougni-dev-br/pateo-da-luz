import { beforeEach, describe, expect, test, vi } from "vitest";

// Venda que o Agile deixou de exportar (comanda excluída ou refeita depois do fechamento) não
// pode ficar parada na tabela venda a venda: o Salão do dia é regravado só com o que veio, e as
// análises por item continuariam contando a venda que sumiu. Achado na conciliação de 07/12/2026
// (31/10, 25/11 e 26/11). A limpeza vale só para os dias que vieram no lote: dia ausente do lote
// não diz nada sobre as vendas dele.
vi.mock("../../../../config/database.js", () => {
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    $queryRaw: vi.fn().mockResolvedValue([]),
    agileSaleItem: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      createMany: vi.fn().mockResolvedValue({ count: 0 })
    },
    agileSale: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
      findMany: vi.fn().mockResolvedValue([])
    }
  };
  const prisma = { $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)), __tx: tx };
  return { prisma };
});
vi.mock("../../../security/security-utils.js", () => ({ auditLog: vi.fn() }));
vi.mock("../../../cmv-real/cmv-real.service.js", () => ({ assertPeriodWritableForDate: vi.fn() }));

import { prisma } from "../../../../config/database.js";
import { assertPeriodWritableForDate } from "../../../cmv-real/cmv-real.service.js";
import { auditLog } from "../../../security/security-utils.js";
import { importAgileSync } from "../agile-sync.service.js";
import { agileSyncPayloadSchema } from "../agile-sync.types.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const tx = db.__tx;

const venda = (nr: string, dia: string, modo = "mesa") => ({
  modo_venda: modo, nrseqvenda: nr, dt_movimento: dia, turno: "Almoço", situacao_da_venda: "RECEBIDA", qtd_pessoas: 1, vl_total: 100
});
const item = (nr: string, dia: string) => ({
  modo_venda: "mesa", nrseqvenda: nr, nrseqitem: `${nr}-1`, dt_movimento: dia, turno: "Almoço", situacao_da_venda: "RECEBIDA", produto: "Prato exemplo", qtd: 1, vl_tot: 100
});
const payload = (vendas: ReturnType<typeof venda>[], itens: ReturnType<typeof item>[] = []) =>
  agileSyncPayloadSchema.parse({ periodoInicio: "2026-11-24", periodoFim: "2026-11-26", vendas, pagamentos: [], itens });

const buscasDeVendasSumidas = () => tx.agileSale.findMany.mock.calls.map(([arg]: [{ where: Record<string, any> }]) => arg.where);
const limpezasDeItens = () => tx.agileSaleItem.deleteMany.mock.calls
  .map(([arg]: [{ where: Record<string, any> }]) => arg.where)
  .filter((w: Record<string, any>) => w.movementDate);
const auditoriasDeRemocao = () => vi.mocked(auditLog).mock.calls.filter(([a]) => a.action === "AGILE_SYNC_SALES_REMOVED");

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(assertPeriodWritableForDate).mockResolvedValue(undefined);
  tx.agileSale.findMany.mockResolvedValue([]);
  tx.agileSaleItem.deleteMany.mockResolvedValue({ count: 0 });
});

describe("importAgileSync — vendas que o Agile deixou de exportar", () => {
  test("procura, em cada dia do lote, as vendas guardadas que não vieram (e só nesses dias)", async () => {
    await importAgileSync(payload([venda("1", "2026-11-25"), venda("2", "2026-11-25"), venda("3", "2026-11-26")]));

    const buscas = buscasDeVendasSumidas();
    expect(buscas).toHaveLength(2);
    expect(buscas[0]).toEqual({
      movementDate: { gte: new Date("2026-11-25T00:00:00.000Z"), lt: new Date("2026-11-26T00:00:00.000Z") },
      saleId: { notIn: ["1", "2"] }
    });
    expect(buscas[1].saleId).toEqual({ notIn: ["3"] });
  });

  test("apaga a venda que sumiu e os itens dela, avisa e audita o que saiu", async () => {
    tx.agileSale.findMany.mockImplementation(async ({ where }: { where: { movementDate: { gte: Date } } }) =>
      where.movementDate.gte.toISOString().startsWith("2026-11-25")
        ? [{ saleId: "9", saleStatus: "RECEBIDA", totalAmount: "657.36" }]
        : []
    );
    tx.agileSaleItem.deleteMany.mockImplementation(async ({ where }: { where: { movementDate?: unknown } }) => ({ count: where.movementDate ? 8 : 0 }));

    const r = await importAgileSync(payload([venda("1", "2026-11-25")], [item("1", "2026-11-25")]));

    expect(tx.agileSale.deleteMany).toHaveBeenCalledWith({ where: { saleId: { in: ["9"] } } });
    expect(limpezasDeItens()[0]).toMatchObject({ saleId: { notIn: ["1"] } });
    expect(r.avisos.join(" ")).toMatch(/1 venda\(s\) que o Agile não exporta mais foram removidas/);
    expect(auditoriasDeRemocao()).toHaveLength(1);
    expect(auditoriasDeRemocao()[0][0].newValue).toMatchObject({
      vendas: 1,
      itens: 8,
      removidas: [{ data: "2026-11-25", saleId: "9", situacao: "RECEBIDA", total: "657.36" }]
    });
  });

  test("venda que virou viagem/delivery no Agile também sai da tabela de mesa", async () => {
    await importAgileSync(payload([venda("1", "2026-11-25"), venda("2", "2026-11-25", "viagem")]));

    expect(buscasDeVendasSumidas()[0].saleId).toEqual({ notIn: ["1"] });
  });

  test("item cuja venda não veio no faturamento mas veio no relatório de produtos é mantido", async () => {
    await importAgileSync(payload([venda("1", "2026-11-25")], [item("1", "2026-11-25"), item("5", "2026-11-25")]));

    expect(limpezasDeItens()[0].saleId.notIn.sort()).toEqual(["1", "5"]);
  });

  test("nada sumiu: sem remoção, sem aviso e sem auditoria", async () => {
    const r = await importAgileSync(payload([venda("1", "2026-11-25")]));

    // A única remoção é a do próprio persistSales, que apaga para regravar a venda que veio.
    expect(tx.agileSale.deleteMany.mock.calls.map(([a]: [{ where: { saleId: { in: string[] } } }]) => a.where.saleId.in)).toEqual([["1"]]);
    expect(r.avisos.join(" ")).not.toMatch(/não exporta mais/);
    expect(auditoriasDeRemocao()).toHaveLength(0);
  });

  test("lote sem venda de mesa não apaga nada de nenhum dia", async () => {
    await importAgileSync(payload([venda("2", "2026-11-25", "delivery")]));

    expect(buscasDeVendasSumidas()).toHaveLength(0);
    expect(limpezasDeItens()).toHaveLength(0);
  });
});
