import { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, test, vi } from "vitest";

// O Resultado completo parte da receita líquida (sem o serviço) e subtrai a folha. A folha traz a
// gorjeta repassada dentro dos itens, então a gorjeta pesava duas vezes. Valores fictícios.

vi.mock("../../../config/database.js", () => ({ prisma: { $queryRaw: vi.fn() } }));

import { prisma } from "../../../config/database.js";
import { calcularResultadoCompleto } from "../dashboard-resultado.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const sqlDe = (c: unknown[]) => Prisma.sql(c[0] as TemplateStringsArray, ...(c.slice(1) as Prisma.Sql[])).sql;

type Item = { type: string; amount: string; details: unknown };

function montaBanco(folha: number, itens: Item[]) {
  db.$queryRaw.mockImplementation(async (...c: unknown[]) => {
    const sql = sqlDe(c);
    if (sql.includes('FROM "PayrollItem"')) {
      return sql.includes("SUM(amount)") ? [{ total: String(folha) }] : itens;
    }
    if (sql.includes("custoExtras") || sql.includes("SUM(c.valor)")) return [{ total: "0" }];
    return [];
  });
}
const base = { net: 10000, purchasesTotal: 0, smallExpenses: 0 };

beforeEach(() => vi.clearAllMocks());

describe("Resultado completo: a gorjeta repassada não pesa duas vezes", () => {
  test("a consulta dos itens busca as três chaves de gorjeta que a função lê", async () => {
    montaBanco(1591, [{ type: "SALARIO", amount: "1591", details: { gorjetaLiquida: 599.26 } }]);
    const r = await calcularResultadoCompleto(2026, 8, base);
    const itens = db.$queryRaw.mock.calls.map(sqlDe).find((q: string) => q.includes('FROM "PayrollItem"') && !q.includes("SUM(amount)")) as string;
    for (const chave of ["gorjeta", "gorjetaIntegral", "gorjetaLiquida"]) expect(itens).toContain(`details->>'${chave}' IS NOT NULL`);
    expect(r.payroll).toBe(991.74);
  });

  test("folha com gorjeta: payroll sai sem ela e o resultado sobe o mesmo valor", async () => {
    montaBanco(5000, [
      { type: "SALARIO", amount: "3000", details: { gorjeta: 800 } },
      { type: "SALARIO", amount: "2000", details: { gorjeta: 300, gorjetaIntegral: 400 } },
    ]);
    const r = await calcularResultadoCompleto(2026, 8, base);
    expect(r.payroll).toBe(3800);
    expect(r.value).toBe(10000 - 3800);
  });

  test("sem gorjeta nos itens: folha como está", async () => {
    montaBanco(5000, [{ type: "SALARIO", amount: "5000", details: { origem: "X" } }]);
    const r = await calcularResultadoCompleto(2026, 8, base);
    expect(r.payroll).toBe(5000);
  });

  test("sobra não paga não entra nos itens: nada além do repassado é abatido", async () => {
    montaBanco(1050, [{ type: "SALARIO", amount: "1050", details: { gorjeta: 50 } }]);
    expect((await calcularResultadoCompleto(2026, 8, base)).payroll).toBe(1000);
  });

  test("combinado fora do período (integral 0): nada é abatido", async () => {
    montaBanco(3500, [{ type: "SALARIO", amount: "3500", details: { gorjeta: 500, gorjetaIntegral: 0 } }]);
    expect((await calcularResultadoCompleto(2026, 8, base)).payroll).toBe(3500);
  });
});
