import { describe, expect, test, vi } from "vitest";

// O resumo diário não pode somar pedido da 99 que não é faturado (gravado pelo webhook).
const pedidos = [
  { channel: "DELIVERY", grossAmount: 100, netAmount: 80 },
  { channel: "DELIVERY_REFUND", grossAmount: -40, netAmount: -30 },
  { channel: "1", grossAmount: 999, netAmount: 999 }
];

vi.mock("../../../config/database.js", () => ({
  prisma: {
    revenueEntry: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      aggregate: vi.fn().mockResolvedValue({ _sum: {} })
    },
    ifoodSale: { findMany: vi.fn().mockResolvedValue([]) },
    noventaNoveSale: {
      findMany: vi.fn(async ({ where }: { where: { channel?: { in: string[] } } }) =>
        pedidos.filter((p) => !where.channel || where.channel.in.includes(p.channel))
      )
    }
  }
}));

import { buildDailySummary } from "../daily-summary.service.js";

describe("resumo diário — 99Food", () => {
  test("soma só o faturado: estorno abate o valor e não conta como pedido", async () => {
    const { text } = await buildDailySummary("2026-08-19");
    expect(text).not.toContain("999");
    expect(text).toMatch(/99Food[\s\S]*60,00/);
  });
});
