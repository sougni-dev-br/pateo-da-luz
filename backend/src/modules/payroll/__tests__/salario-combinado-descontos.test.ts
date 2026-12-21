import { describe, expect, test } from "vitest";
import { composicaoParaTela, mesclarDetalhes, salarioDaFolha } from "../salario-combinado-folha.js";

// Regra do Eli (21/12/2026): quem tem salário combinado recebe (combinado + gorjeta apurada) MENOS todos os descontos que a
// contabilidade declara na folha (INSS, IR…). O que passa do holerite (o "complemento") é inteiro do funcionário, sem imposto.
// Valores FICTÍCIOS: carteira 3.836,87 + gorjeta declarada 1.163,13 = proventos 5.000,00; INSS 501,50; adiantamento 1.534,75.
const base = {
  liquidoExtrato: 2963.75, adiantamento: 1534.75, combinado: 5364.87, gorjeta: { noPeriodo: true, gorjetaLiquida: 2621.71 }, descontosFolha: 501.5,
};

describe("salarioDaFolha desconta o INSS/IR declarado na folha", () => {
  test("valor = combinado − adiantamento + gorjeta − descontos da folha", () => {
    const r = salarioDaFolha(base);
    expect(r.valor).toBe(5950.33); // 5.364,87 − 1.534,75 + 2.621,71 − 501,50
    expect(r.pendenteGorjeta).toBe(false);
    expect(r.detalhes).toMatchObject({ descontosFolha: 501.5, combinado: 5364.87, gorjetaIntegral: 2621.71, complemento: 2986.58, origemValor: "SALARIO_COMBINADO" });
  });

  test("o complemento é (combinado + gorjeta) − proventos do holerite: nenhum imposto entra nele", () => {
    const r = salarioDaFolha(base);
    // proventos = líquido 2.963,75 + adiantamento 1.534,75 + descontos 501,50 = 5.000,00
    expect(r.detalhes.complemento).toBe(5364.87 + 2621.71 - 5000);
  });

  test("a explicação mostra o desconto da folha", () => {
    const r = salarioDaFolha(base);
    expect(r.detalhes.composicao).toContain("descontos da folha");
    expect(r.detalhes.composicao).toContain("501,50");
  });

  test("descontos zero: igual à regra anterior (combinado − adiantamento + gorjeta)", () => {
    expect(salarioDaFolha({ ...base, descontosFolha: 0 }).valor).toBe(6451.83);
  });

  test("descontos não lidos (null/omitido): não paga a mais — mantém o líquido do extrato e avisa", () => {
    for (const descontosFolha of [null, undefined]) {
      const r = salarioDaFolha({ ...base, descontosFolha });
      expect(r.valor).toBe(2963.75);
      expect(r.detalhes).toMatchObject({ pendenteDescontos: true });
      expect(r.aviso).toContain("descontos da folha");
    }
  });

  test("sem combinado: o líquido do extrato, como sempre (descontos não mudam nada)", () => {
    expect(salarioDaFolha({ ...base, combinado: null }).valor).toBe(2963.75);
  });

  test("resultado abaixo do líquido do extrato: nunca paga menos que o holerite e avisa", () => {
    const r = salarioDaFolha({ ...base, combinado: 3000, gorjeta: { noPeriodo: true, gorjetaLiquida: 0 } });
    expect(r.valor).toBe(2963.75);
    expect(r.aviso).toContain("menor que o líquido");
  });

  test("com dias de férias: combinado proporcional e descontos juntos", () => {
    const r = salarioDaFolha({ ...base, ferias: { dias: 10, diasNoMes: 30 } });
    // 5.364,87 × 20/30 = 3.576,58 − 1.534,75 + 2.621,71 − 501,50
    expect(r.valor).toBe(4162.06);
    expect(r.detalhes).toMatchObject({ combinadoCheio: 5364.87, diasDeFerias: 10, descontosFolha: 501.5 });
  });

  test("mesclarDetalhes limpa as marcas novas ao recalcular", () => {
    const antigo = salarioDaFolha({ ...base, descontosFolha: null }).detalhes;
    const novo = salarioDaFolha(base).detalhes;
    const m = mesclarDetalhes(antigo, novo);
    expect(m).not.toHaveProperty("pendenteDescontos");
    expect(m).toMatchObject({ descontosFolha: 501.5 });
  });

  test("composicaoParaTela leva o desconto para a tela", () => {
    const r = salarioDaFolha(base);
    const c = composicaoParaTela({ liquido: 2963.75, ...r.detalhes }, r.valor);
    expect(c).toMatchObject({ tipo: "SALARIO_COMBINADO", descontos: 501.5, total: 5950.33 });
  });
});
