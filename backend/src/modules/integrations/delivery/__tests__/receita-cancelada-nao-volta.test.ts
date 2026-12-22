import { beforeEach, describe, expect, test, vi } from "vitest";

// Receita cancelada no ERP não pode voltar a valer porque a integração rodou de novo.
vi.mock("../../../../config/database.js", () => {
  const prisma: Record<string, unknown> = {
    noventaNoveSale: { findMany: vi.fn() },
    ifoodSale: { findMany: vi.fn() },
    revenueEntry: { upsert: vi.fn(), findMany: vi.fn(), updateMany: vi.fn(), findUnique: vi.fn() },
    $executeRaw: vi.fn()
  };
  prisma.$transaction = vi.fn(async (fn: (tx: unknown) => unknown) => fn(prisma));
  return { prisma };
});
vi.mock("../../../cmv-real/cmv-real.service.js", () => ({ assertPeriodWritableForDate: vi.fn() }));
vi.mock("../../../security/security-utils.js", () => ({ auditLog: vi.fn() }));

import { prisma } from "../../../../config/database.js";
import { reflectSalesIntoRevenueEntries as reflectIfood } from "../ifood/ifood-real-sync.service.js";
import { confirmarImportacaoKeeta, preverImportacaoKeeta } from "../keeta/keeta-import.service.js";
import { reflectSalesIntoRevenueEntries as reflect99 } from "../noventa-nove/noventa-nove-real-sync.service.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const loja = { id: "l1", companyId: "c1", nickname: "Loja fictícia" };
const venda = {
  orderDate: new Date("2026-08-19T15:00:00.000Z"), grossAmount: 100, promotionAmount: 10, netAmount: 80, channel: "DELIVERY"
};

beforeEach(() => {
  vi.clearAllMocks();
  db.noventaNoveSale.findMany.mockResolvedValue([venda]);
  db.ifoodSale.findMany.mockResolvedValue([venda]);
  db.revenueEntry.upsert.mockResolvedValue({});
  db.revenueEntry.findMany.mockResolvedValue([]);
  db.revenueEntry.updateMany.mockResolvedValue({ count: 0 });
});

describe.each([
  ["99Food", () => reflect99(loja, 2026, 8)],
  ["iFood", () => reflectIfood(loja, 2026, 8, [])]
])("sync %s", (_nome, sincronizar) => {
  test("ao atualizar uma linha existente, não mexe no status (cancelada continua cancelada)", async () => {
    await sincronizar();
    const [chamada] = db.revenueEntry.upsert.mock.calls[0];
    expect(chamada.update).not.toHaveProperty("status");
    expect(chamada.create.status).toBe("ACTIVE");
  });
});

describe("importação da Keeta", () => {
  const csv = Buffer.from(
    "Data;Vendas de itens;Promoção da loja;Ganhos líquidos;Pedidos\n19/08/2026;100,00;0;80,00;2\n20/08/2026;150,00;0;120,00;3\n"
  );
  // O primeiro dia foi cancelado no ERP; o segundo não existe.
  const comCancelado = () => {
    db.revenueEntry.findMany.mockImplementation(async ({ where }: { where: { status: string } }) =>
      where.status === "CANCELLED" ? [{ date: new Date("2026-08-19T12:00:00.000Z") }] : []
    );
  };

  test("prévia: o dia cancelado não entra no plano e é avisado", async () => {
    comCancelado();
    const previsao = await preverImportacaoKeeta(csv, "keeta.csv");
    expect(previsao.erros).toEqual([]);
    expect(previsao.plano.map((i) => i.dia.date)).toEqual(["2026-08-20"]);
    expect(previsao.totais.criar).toBe(1);
    expect(previsao.avisos.join(" ")).toContain("19/08/2026");
  });

  test("o dia cancelado é reconhecido pela plataforma e data, não pelo id da linha", async () => {
    comCancelado();
    await preverImportacaoKeeta(csv, "keeta.csv");
    const busca = db.revenueEntry.findMany.mock.calls.map(([a]: [{ where: Record<string, unknown> }]) => a.where)
      .find((w: Record<string, unknown>) => w.status === "CANCELLED");
    expect(busca).toMatchObject({ sourcePlatform: "Keeta" });
    expect(busca).not.toHaveProperty("id");
  });

  test("confirmação: não reativa o dia cancelado", async () => {
    comCancelado();
    const r = await confirmarImportacaoKeeta(csv, "keeta.csv", { userId: null });
    expect(r.gravados).toBe(1);
    expect(db.revenueEntry.upsert).toHaveBeenCalledTimes(1);
    expect(db.revenueEntry.upsert.mock.calls[0][0].where.id).toBe("keeta-import-20260820");
  });
});
