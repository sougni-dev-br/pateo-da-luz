import { describe, expect, test, vi } from "vitest";

// Planilha "99Food" e integracao no mesmo dia: o sync aponta o dia.
vi.mock("../../../../../config/database.js", () => ({ prisma: { revenueEntry: { findMany: vi.fn() } } }));
vi.mock("../../../../cmv-real/cmv-real.service.js", () => ({ assertPeriodWritableForDate: vi.fn() }));

import { prisma } from "../../../../../config/database.js";
import { diasComReceitaEmDobro } from "../noventa-nove-real-sync.service.js";

const linha = (dia: string, sourcePlatform: string) => ({ date: new Date(`${dia}T12:00:00.000Z`), sourcePlatform });

describe("diasComReceitaEmDobro", () => {
  test("so o dia com as duas origens", async () => {
    vi.mocked(prisma.revenueEntry.findMany).mockResolvedValue([
      linha("2026-04-01", "NOVENTA_NOVE"),
      linha("2026-04-01", "99Food"),
      linha("2026-04-02", "NOVENTA_NOVE"),
      linha("2026-04-02", "NOVENTA_NOVE"),
      linha("2026-04-03", "99Food")
    ] as never);
    expect(await diasComReceitaEmDobro(2026, 4)).toEqual(["2026-04-01"]);
  });
});
