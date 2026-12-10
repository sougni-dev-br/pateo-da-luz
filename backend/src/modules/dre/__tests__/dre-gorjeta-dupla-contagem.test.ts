import express from "express";
import request from "supertest";
import { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, test, vi } from "vitest";

// A receita do DRE já vem SEM o serviço (netAmount = bruto − serviço − comissão). A folha, porém,
// guarda a gorjeta repassada dentro do valor do salário/rescisão. Somar os dois contava a gorjeta
// duas vezes: uma ao tirar da receita, outra como custo de Pessoal. Valores fictícios.

vi.mock("../../../config/database.js", () => ({
  prisma: { $queryRaw: vi.fn(), $executeRaw: vi.fn(), dRECategory: { findMany: vi.fn(async () => []) } },
}));
vi.mock("../../security/security-utils.js", () => ({
  requireRole: vi.fn(async () => ({ id: "u1", role: "ADMIN" })), auditLog: vi.fn(),
}));
vi.mock("../../payroll/payroll.service.js", () => ({
  FERIAS_CATEGORY: "Férias", FOLHA_CATEGORY: "Folha de Pessoal", RESCISAO_CATEGORY: "Rescisões", VT_CATEGORY: "Vale-Transporte",
}));
vi.mock("../../cmv-real/cmv-purchase-base.service.js", () => ({
  CATEGORIAS_CMV_GERENCIAL: ["Bebidas"],
  getCmvPurchaseTotalByCompetenceMonth: vi.fn(async () => 0),
  getCmvPurchaseTotalByPurchaseDateRange: vi.fn(async () => 0),
}));
vi.mock("../dre-pdf.js", () => ({ createDrePdf: vi.fn(async () => Buffer.from("%PDF")) }));

import { prisma } from "../../../config/database.js";
import { dreRouter } from "../dre.routes.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = express();
app.use(express.json());
app.use("/dre", dreRouter);

const sqlDe = (c: unknown[]) => Prisma.sql(c[0] as TemplateStringsArray, ...(c.slice(1) as Prisma.Sql[])).sql;

type ItemFolha = { id: string; dreCategoryId: string | null; type: string; amount: string; details: unknown };

// Serviço de 100 sobre 1.000 de venda do salão: receita líquida 900.
function montaBanco(itens: ItemFolha[]) {
  const total = itens.reduce((s, i) => s + Number(i.amount), 0);
  db.$queryRaw.mockImplementation(async (...c: unknown[]) => {
    const sql = sqlDe(c);
    if (sql.includes('FROM "RevenueEntry"')) {
      return [{ channel: "Salão", grossAmount: "1000", discounts: "0", platformFees: "0", netAmount: "900", serviceAmount: "100", tickets: 10 }];
    }
    if (sql.includes('FROM "PayrollItem" pit')) {
      if (sql.includes("SUM(pit.amount)")) {
        return total === 0 ? [] : [{ dreCategory: "cat-folha", dreCategoryName: "Folha de Pagamento", dreSortOrder: 11, dreGroup: "PESSOAL", total: String(total), count: itens.length }];
      }
      return itens;
    }
    return [];
  });
}

const pessoal = (r: { body: { current: { expenseGroups: Array<{ key: string; total: number }> } } }) =>
  r.body.current.expenseGroups.find((g) => g.key === "PESSOAL")?.total ?? 0;
const consultar = () => request(app).get("/dre/summary?year=2026&month=8&comparatives=false");

beforeEach(() => vi.clearAllMocks());

describe("DRE: a gorjeta repassada não pesa duas vezes", () => {
  test("salário com gorjeta do extrato: Pessoal sai sem a gorjeta (receita já sem o serviço)", async () => {
    montaBanco([{ id: "a", dreCategoryId: "cat-folha", type: "SALARIO", amount: "3000", details: { calculo: "MENSAL", liquido: 3000, gorjeta: 800 } }]);
    const r = await consultar();
    expect(r.status).toBe(200);
    expect(pessoal(r)).toBe(2200);
    expect(r.body.current.revenue.netAmount).toBe(900);
    expect(r.body.current.ebitda).toBe(900 - 2200);
  });

  test("salário combinado: vale a gorjeta integral, não a do extrato (que já está dentro dela)", async () => {
    montaBanco([{ id: "a", dreCategoryId: "cat-folha", type: "SALARIO", amount: "6000", details: { gorjeta: 500, gorjetaIntegral: 1200, combinado: 5000 } }]);
    expect(pessoal(await consultar())).toBe(4800);
  });

  test("sem registro (lista de pagamento): usa a gorjeta líquida, a que entrou no total a pagar", async () => {
    montaBanco([{ id: "a", dreCategoryId: "cat-folha", type: "SALARIO", amount: "2109.42", details: { semRegistro: true, gorjeta: 889.42, gorjetaLiquida: 789.42, vales: 100 } }]);
    expect(pessoal(await consultar())).toBe(1320);
  });

  test("rescisão com gorjeta paga também sai; sem gorjeta não muda", async () => {
    montaBanco([
      { id: "a", dreCategoryId: "cat-folha", type: "RESCISAO", amount: "2000", details: { gorjeta: 186.8 } },
      { id: "b", dreCategoryId: "cat-folha", type: "RESCISAO", amount: "1000", details: { gorjeta: null } },
    ]);
    expect(pessoal(await consultar())).toBe(2813.2);
  });

  test("sem gorjeta nenhuma: Pessoal fica exatamente como a folha", async () => {
    montaBanco([{ id: "a", dreCategoryId: "cat-folha", type: "SALARIO", amount: "2500", details: { origem: "LISTA_PAGAMENTO" } }]);
    expect(pessoal(await consultar())).toBe(2500);
  });

  test("sobra de gorjeta (fundo/livre/redistribuir) não foi paga: só o que está nos itens sai", async () => {
    // Serviço de 100, 20% retidos, 80 de líquido; só 50 foram repassados, 30 ficaram de sobra.
    // A sobra não está em nenhum item da folha, então nada além dos 50 é abatido.
    montaBanco([{ id: "a", dreCategoryId: "cat-folha", type: "SALARIO", amount: "1050", details: { gorjeta: 50 } }]);
    expect(pessoal(await consultar())).toBe(1000);
  });

  test("a gorjeta nunca passa do valor do próprio item", async () => {
    montaBanco([{ id: "a", dreCategoryId: "cat-folha", type: "SALARIO", amount: "300", details: { gorjeta: 999 } }]);
    expect(pessoal(await consultar())).toBe(0);
  });
});

describe("a consulta dos itens usa o mesmo filtro da soma da folha", () => {
  test("mesmos predicados de exclusão e de competência", async () => {
    montaBanco([{ id: "a", dreCategoryId: "cat-folha", type: "SALARIO", amount: "100", details: { gorjeta: 10 } }]);
    await consultar();
    const sqls = db.$queryRaw.mock.calls.map(sqlDe).filter((q: string) => q.includes('FROM "PayrollItem" pit')) as string[];
    const soma = sqls.find((q) => q.includes("SUM(pit.amount)"))!;
    const itens = sqls.find((q) => !q.includes("SUM(pit.amount)"))!;
    for (const predicado of [
      'pit."deletedAt" IS NULL',
      "pit.status NOT IN ('CANCELED')",
      'MAKE_DATE(pit."competenceYear", pit."competenceMonth", 1) >= DATE_TRUNC(',
      'MAKE_DATE(pit."competenceYear", pit."competenceMonth", 1) <= ',
    ]) {
      expect(soma).toContain(predicado);
      expect(itens).toContain(predicado);
    }
  });

  test("a consulta dos itens busca as três chaves de gorjeta que a função lê (item só com gorjetaLiquida entra)", async () => {
    montaBanco([{ id: "a", dreCategoryId: "cat-folha", type: "SALARIO", amount: "1591", details: { semRegistro: true, gorjetaLiquida: 599.26 } }]);
    const r = await consultar();
    const itens = db.$queryRaw.mock.calls.map(sqlDe).find((q: string) => q.includes('FROM "PayrollItem" pit') && !q.includes("SUM(pit.amount)")) as string;
    for (const chave of ["gorjeta", "gorjetaIntegral", "gorjetaLiquida"]) expect(itens).toContain(`pit.details->>'${chave}' IS NOT NULL`);
    expect(pessoal(r)).toBe(1591 - 599.26);
  });

  test("categorias diferentes são abatidas cada uma na sua linha; sem categoria também", async () => {
    db.$queryRaw.mockImplementation(async (...c: unknown[]) => {
      const sql = sqlDe(c);
      if (sql.includes('FROM "RevenueEntry"')) return [{ channel: "Salão", grossAmount: "1000", discounts: "0", platformFees: "0", netAmount: "900", serviceAmount: "100", tickets: 1 }];
      if (sql.includes('FROM "PayrollItem" pit')) {
        if (sql.includes("SUM(pit.amount)")) return [
          { dreCategory: "cat-folha", dreCategoryName: "Folha", dreSortOrder: 11, dreGroup: "PESSOAL", total: "1000", count: 1 },
          { dreCategory: "cat-resc", dreCategoryName: "Rescisão", dreSortOrder: 15, dreGroup: "PESSOAL", total: "500", count: 1 },
          { dreCategory: null, dreCategoryName: null, dreSortOrder: null, dreGroup: null, total: "300", count: 1 },
        ];
        return [
          { id: "1", dreCategoryId: "cat-folha", type: "SALARIO", amount: "1000", details: { gorjeta: 100 } },
          { id: "2", dreCategoryId: "cat-resc", type: "RESCISAO", amount: "500", details: { gorjeta: 50 } },
          { id: "3", dreCategoryId: null, type: "SALARIO", amount: "300", details: { gorjeta: 30 } },
        ];
      }
      return [];
    });
    const r = await consultar();
    const linhas = r.body.current.expenses as Array<{ dreCategoryId: string | null; total: number }>;
    const total = (id: string | null) => linhas.find((l) => l.dreCategoryId === id)?.total;
    expect(total("cat-folha")).toBe(900);
    expect(total("cat-resc")).toBe(450);
    expect(total(null)).toBe(270);
    expect(r.body.current.revenue.gorjetaRepassadaNaFolha).toBe(180);
  });
});
