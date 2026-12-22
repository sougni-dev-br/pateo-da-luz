import { describe, expect, test, vi } from "vitest";

vi.mock("../../../../config/database.js", () => ({ prisma: { $queryRaw: vi.fn(), agileAgentHeartbeat: { findFirst: vi.fn() } } }));

import { prisma } from "../../../../config/database.js";
import { getAgileSyncStatus } from "../agile-sync.service.js";

describe("status do sync do PDV", () => {
  test("nenhuma consulta de receita conta lançamento cancelado", async () => {
    const consultas: string[] = [];
    vi.mocked(prisma.$queryRaw).mockImplementation((async (partes: TemplateStringsArray) => {
      const sql = partes.join("?");
      consultas.push(sql);
      return sql.includes("COUNT(*)") ? [{ count: 3n }] : [];
    }) as never);
    await getAgileSyncStatus();
    const deReceita = consultas.filter((s) => s.includes('FROM "RevenueEntry"'));
    expect(deReceita.length).toBeGreaterThan(0);
    for (const sql of deReceita) expect(sql).toContain(`"status" <> 'CANCELLED'`);
  });
});
