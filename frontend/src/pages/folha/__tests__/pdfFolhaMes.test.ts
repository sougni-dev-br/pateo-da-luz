// PDF da folha do mês (completa ou por tipo). Dados fictícios.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PayrollListItem } from "../../../api/client";

const tabelas = vi.hoisted(() => [] as Array<{ head: string[][]; body: string[][]; foot: string[][] }>);
const textos = vi.hoisted(() => [] as string[]);
const salvos = vi.hoisted(() => [] as string[]);

vi.mock("jspdf", () => ({
  jsPDF: class {
    internal = { pageSize: { getWidth: () => 210, getHeight: () => 297 } };
    lastAutoTable = { finalY: 60 };
    text = (t: string | string[]) => { textos.push(([] as string[]).concat(t).join(" ")); };
    splitTextToSize = (t: string) => [t];
    getTextWidth = () => 20;
    getNumberOfPages = () => 1;
    save = (n: string) => { salvos.push(n); };
    setFont() {} setFontSize() {} setTextColor() {} setDrawColor() {} setFillColor() {}
    setLineWidth() {} line() {} rect() {} roundedRect() {} addPage() {} setPage() {}
  },
}));
vi.mock("jspdf-autotable", () => ({
  default: (_doc: unknown, o: { head: string[][]; body: string[][]; foot: string[][] }) => { tabelas.push(o); },
}));

import { gerarPdfFolhaMes, secoesDaFolha } from "../pdfFolhaMes";

let id = 0;
const item = (p: Partial<PayrollListItem>): PayrollListItem => ({
  id: String(++id), employeeName: "Ana Souza", employeeDisplayName: null, sector: "Salão", type: "SALARIO",
  periodLabel: "Extrato 10/2026", periodStart: null, periodEnd: null, dueDate: "2026-11-05T00:00:00.000Z", amount: "1000.00",
  workedDays: null, freeDays: null, paymentDate: null, paidAmount: null, status: "PENDING", dreCategoryId: null, details: null, ...p,
});

const itens = [
  item({ employeeName: "Bruno Lima", amount: "2000.10", status: "PAID" }),
  item({ amount: "1000.20" }),
  item({ type: "ADIANTAMENTO", amount: "500.00" }),
  item({ type: "ADIANTAMENTO", amount: "300.00", details: { semRegistro: true, primeiraQuinzena: true } }),
  item({ type: "DECIMO_TERCEIRO", amount: "150.00" }),
];

beforeEach(() => { tabelas.length = 0; textos.length = 0; salvos.length = 0; });

describe("secoesDaFolha", () => {
  it("separa a 1ª quinzena do adiantamento e só traz os tipos que existem", () => {
    expect(secoesDaFolha(itens).map((s) => [s.chave, s.itens.length])).toEqual([
      ["QUINZENA", 1], ["ADIANTAMENTO", 1], ["SALARIO", 2], ["DECIMO_TERCEIRO", 1],
    ]);
  });

  it("ordena cada seção pelo nome", () => {
    const salario = secoesDaFolha(itens).find((s) => s.chave === "SALARIO")!;
    expect(salario.itens.map((i) => i.employeeName)).toEqual(["Ana Souza", "Bruno Lima"]);
  });
});

describe("gerarPdfFolhaMes", () => {
  it("completa: um bloco por tipo, com subtotal e total geral sem erro de centavos", async () => {
    await gerarPdfFolhaMes(itens, { year: 2026, month: 10, secao: "TODAS" });
    expect(tabelas).toHaveLength(4);
    expect(tabelas[2].foot[0].join(" ")).toMatch(/3\.000,30/);
    expect(textos.join(" ")).toMatch(/3\.950,30/);
    expect(salvos).toEqual(["Folha_2026-10_completa.pdf"]);
  });

  it("por tipo: só os lançamentos daquele tipo", async () => {
    await gerarPdfFolhaMes(itens, { year: 2026, month: 10, secao: "DECIMO_TERCEIRO" });
    expect(tabelas).toHaveLength(1);
    expect(tabelas[0].body).toHaveLength(1);
    expect(salvos).toEqual(["Folha_2026-10_13-salario.pdf"]);
  });

  it("baixa com valor diferente: mostra o que foi pago, na linha e no resumo", async () => {
    await gerarPdfFolhaMes([item({ amount: "1000.00", paidAmount: "950.00", status: "PAID" })], { year: 2026, month: 10, secao: "TODAS" });
    expect(tabelas[0].body[0][3]).toMatch(/Pago\s+R\$\s950,00/);
    expect(textos.join(" ")).toMatch(/950,00/);
  });

  it("tipo sem lançamento no mês não gera arquivo", async () => {
    await expect(gerarPdfFolhaMes(itens, { year: 2026, month: 10, secao: "FERIAS" })).rejects.toThrow(/Nenhum lançamento/);
    expect(salvos).toEqual([]);
  });
});
