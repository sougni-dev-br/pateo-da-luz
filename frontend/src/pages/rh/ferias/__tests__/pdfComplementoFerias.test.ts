import { describe, expect, test, vi } from "vitest";
import type { PreviaFeriasCombinado } from "../../../../api/client";
import { avisosDoPdf, gerarPdfComplementoFerias, linhasDaConta, linhasDosMeses, nomeDoArquivoComplemento } from "../pdfComplementoFerias";

const previa = (o: Partial<PreviaFeriasCombinado> = {}): PreviaFeriasCombinado => ({
  payrollItemId: "pi1", employeeId: "e1", nome: "Ana Paula Exemplo", combinado: 6000, mediaGorjeta: 1500, mesesContados: 11,
  mesesAusentes: [], remuneracao: 10000, liquidoRecibo: 5000, descontosRecibo: 800, complemento: 4200, valorAntes: 5000, valorDepois: 9200,
  formula: null, meses: [], avisos: [], ...o,
});

describe("linhasDaConta", () => {
  test("segue a ordem do modal e marca as somas parciais", () => {
    const l = linhasDaConta(previa());
    expect(l.map((x) => x.rotulo)).toEqual([
      "Salário combinado vigente", "Média da gorjeta (11 meses contados de 12)", "Remuneração mensal",
      "Remuneração devida nas férias (já com o 1/3)", "INSS e IR do recibo (saem do valor do funcionário)",
      "Líquido do recibo da contabilidade (já descontados IR e INSS)", "Complemento a pagar (inteiro do funcionário, sem imposto)",
    ]);
    expect(l.filter((x) => x.soma).map((x) => x.rotulo)).toEqual(["Remuneração mensal", "Remuneração devida nas férias (já com o 1/3)", "Complemento a pagar (inteiro do funcionário, sem imposto)"]);
    expect(l[4].valor).toMatch(/^- R\$.*800,00/);
    expect(l[5].valor.startsWith("- ")).toBe(true);
  });

  test("sem combinado vigente não inventa a remuneração mensal", () => {
    const l = linhasDaConta(previa({ combinado: null }));
    expect(l[0].valor).toBe("Sem combinado vigente");
    expect(l.some((x) => x.rotulo === "Remuneração mensal")).toBe(false);
  });

  test("um mês contado fica no singular", () => {
    expect(linhasDaConta(previa({ mesesContados: 1 }))[1].rotulo).toContain("1 mês contado");
  });
});

describe("nomeDoArquivoComplemento", () => {
  test("tira acento e símbolos do nome", () => {
    expect(nomeDoArquivoComplemento("Eli Sílva  da Luz!")).toBe("complemento-ferias-eli-silva-da-luz.pdf");
  });
  test("nome vazio cai num nome genérico", () => {
    expect(nomeDoArquivoComplemento("  ")).toBe("complemento-ferias-pessoa.pdf");
  });
});

// O papel que vai para quem paga não traz de onde veio a gorjeta (apuração, planilha, informada): só mês e valor.
describe("linhasDosMeses", () => {
  const meses = [
    { chave: "2026-07", valor: 1392.45, origem: "INFORMADA" as const, apuracaoErp: 0 },
    { chave: "2026-08", valor: 2594.17, origem: "INFORMADA" as const, apuracaoErp: 2016.17 },
    { chave: "2026-09", valor: 2223.54, origem: "APURACAO" as const },
    { chave: "2026-10", valor: null, origem: "AUSENTE" as const },
  ];

  test("duas colunas: mês e valor, sem a origem", () => {
    const l = linhasDosMeses(previa({ meses }));
    expect(l.map((x) => x.length)).toEqual([2, 2, 2, 2]);
    expect(l.map((x) => x[0])).toEqual(["07/2026", "08/2026", "09/2026", "10/2026"]);
    expect(l[0][1]).toMatch(/1\.392,45/);
    expect(l[3][1]).toBe("-");
    expect(JSON.stringify(l)).not.toMatch(/apura|informad|ERP|planilha/i);
  });
});

describe("avisosDoPdf", () => {
  test("tira os avisos sobre de onde veio a gorjeta e mantém os que mudam o valor", () => {
    const avisos = [
      "2026-08: valeu o informado (R$ 2.594,17), não a apuração do ERP (R$ 2.016,17).",
      "2026-07: valeu o informado (R$ 1.392,45), não a apuração do ERP (R$ 0,00).",
      "Não foi possível calcular a gorjeta de 2026-05 (apuração indisponível): faturamento indisponível ou erro interno; valeu o valor informado à mão.",
      "2025-12: antes de 09/2026 a apuração do ERP (R$ 10,00) não vale para a gorjeta do combinado: informe à mão.",
      "1 mês(es) sem apuração nem valor informado (2026-02): não entram na média. Informe à mão se houve gorjeta.",
      "Recibo de 14 dias de gozo: a remuneração foi proporcional a 14/30. Se houver abono pecuniário, confira o valor.",
    ];
    expect(avisosDoPdf(avisos)).toEqual([avisos[4], avisos[5]]);
  });
});

describe("gerarPdfComplementoFerias", () => {
  test("monta o PDF com os meses em duas colunas e os avisos de origem de fora, sem erro (o download é simulado)", async () => {
    (URL as unknown as { createObjectURL: () => string }).createObjectURL = () => "blob:teste";
    (URL as unknown as { revokeObjectURL: () => void }).revokeObjectURL = () => undefined;
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    await expect(gerarPdfComplementoFerias(previa({
      meses: [{ chave: "2026-08", valor: 2594.17, origem: "INFORMADA", apuracaoErp: 2016.17 }],
      avisos: ["2026-08: valeu o informado (R$ 2.594,17), não a apuração do ERP (R$ 2.016,17)."],
    }), true, new Date("2026-12-21T11:00:00Z"))).resolves.toBeUndefined();
    vi.restoreAllMocks();
  });
});
