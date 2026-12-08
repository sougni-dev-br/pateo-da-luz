import { describe, expect, test } from "vitest";

import { arredondar, dinheiro, somar } from "../../../shared/dinheiro.js";
import { DivisaoInvalida, dividirConta, restanteDosItens, type ItemParaDividir, type ParteCalculada } from "../divisao.calculo.js";

const item = (id: string, bruto: string, extras: Partial<ItemParaDividir> = {}): ItemParaDividir => ({
  itemId: id, descricao: `Item ${id}`, quantidade: "1", valorBruto: bruto, desconto: "0", acrescimo: "0", taxaServico: "0", ...extras,
});

const soma = (partes: ParteCalculada[], itemId: string, campo: "valorBruto" | "desconto" | "acrescimo" | "taxaServico" | "quantidadeFiscal") =>
  somar(...partes.flatMap((p) => p.itens.filter((f) => f.itemId === itemId).map((f) => f[campo])));

/** Toda divisão: cada item fecha exato, desconto ≤ bruto na fração, quantidade × unitário = valor, total bate. */
function conferir(itens: ItemParaDividir[], partes: ParteCalculada[]) {
  for (const i of itens) {
    for (const campo of ["valorBruto", "desconto", "acrescimo", "taxaServico", "quantidadeFiscal"] as const) {
      const esperado = campo === "quantidadeFiscal" ? dinheiro(i.quantidade) : arredondar(i[campo]);
      expect(soma(partes, i.itemId, campo).equals(esperado), `${campo} do ${i.itemId}`).toBe(true);
    }
  }
  for (const p of partes) {
    for (const f of p.itens) {
      expect(f.desconto.lessThanOrEqualTo(f.valorBruto)).toBe(true);
      expect(f.quantidadeFiscal.greaterThan(0)).toBe(true);
      expect(f.quantidadeFiscal.decimalPlaces()).toBeLessThanOrEqual(4);
      expect(arredondar(f.quantidadeFiscal.times(f.valorUnitarioFiscal)).equals(f.valorBruto)).toBe(true);
    }
  }
  const totalDosItens = somar(...itens.map((i) => dinheiro(i.valorBruto).minus(i.desconto).plus(i.acrescimo).plus(i.taxaServico)));
  expect(somar(...partes.map((p) => p.total)).equals(arredondar(totalDosItens))).toBe(true);
  // Bruto de cada parte: total ÷ N, com diferença máxima de 1 centavo entre as partes.
  const brutos = partes.map((p) => somar(...p.itens.map((f) => f.valorBruto)).times(100).toNumber());
  expect(Math.max(...brutos) - Math.min(...brutos)).toBeLessThanOrEqual(1);
}

describe("divisão da conta em partes iguais com itens proporcionais", () => {
  test("exemplo do plano: prato R$ 25,00 + refrigerante R$ 6,00, serviço 10%, 3 pessoas", () => {
    const itens = [item("prato", "25.00", { taxaServico: "2.50" }), item("refri", "6.00", { taxaServico: "0.60" })];
    const partes = dividirConta(itens, 3);
    conferir(itens, partes);
    expect(partes.map((p) => p.itens.find((f) => f.itemId === "prato")!.valorBruto.toFixed(2))).toEqual(["8.34", "8.33", "8.33"]);
    expect(partes.map((p) => p.itens.find((f) => f.itemId === "refri")!.valorBruto.toFixed(2))).toEqual(["2.00", "2.00", "2.00"]);
    expect(partes.map((p) => p.total.toFixed(2))).toEqual(["11.38", "11.36", "11.36"]);
    expect(somar(...partes.map((p) => p.total)).toFixed(2)).toBe("34.10");
    // Quantidade no cupom: proporcional, 4 casas, e soma a quantidade do item.
    expect(partes.map((p) => p.itens.find((f) => f.itemId === "prato")!.quantidadeFiscal.toFixed(4))).toEqual(["0.3336", "0.3332", "0.3332"]);
  });

  test("o rodízio continua de um item para o outro: as sobras não caem sempre na primeira parte", () => {
    const itens = [item("a", "10.01"), item("b", "10.01"), item("c", "10.01")];
    const partes = dividirConta(itens, 3);
    conferir(itens, partes);
    expect(partes.map((p) => somar(...p.itens.map((f) => f.valorBruto)).toFixed(2))).toEqual(["10.01", "10.01", "10.01"]);
  });

  test("desconto nunca passa do bruto da fração (item de centavos com desconto)", () => {
    const itens = [item("a", "0.01", { desconto: "0.01" }), item("b", "9.99", { desconto: "1.00" })];
    const partes = dividirConta(itens, 3);
    conferir(itens, partes);
  });

  test("item caro e item por quilo fecham quantidade × unitário com o unitário de até 10 casas", () => {
    const itens = [item("vinho", "1000.00"), item("buffet", "47.39", { quantidade: "0.613" })];
    const partes = dividirConta(itens, 7);
    conferir(itens, partes);
    const vinho = partes[0].itens.find((f) => f.itemId === "vinho")!;
    expect(vinho.valorUnitarioFiscal.decimalPlaces()).toBeLessThanOrEqual(10);
  });

  test("item de cortesia (valor zero) vai inteiro na primeira parte", () => {
    const itens = [item("prato", "30.00"), item("cafe", "0.00")];
    const partes = dividirConta(itens, 2);
    expect(partes[0].itens.map((f) => f.itemId)).toEqual(["prato", "cafe"]);
    expect(partes[1].itens.map((f) => f.itemId)).toEqual(["prato"]);
  });

  test("recusa: menos de R$ 1,00 por parte, mais de 20 partes, quantidade pequena demais e conta vazia", () => {
    expect(() => dividirConta([item("a", "5.00")], 6)).toThrow(DivisaoInvalida);
    expect(() => dividirConta([item("a", "500.00")], 21)).toThrow(DivisaoInvalida);
    expect(() => dividirConta([item("a", "50.00", { quantidade: "0.0003" })], 4)).toThrow(/pequena demais/);
    expect(() => dividirConta([], 2)).toThrow(DivisaoInvalida);
  });

  test("o mesmo resultado a cada recálculo", () => {
    const itens = [item("a", "33.33", { desconto: "3.33", taxaServico: "3.33" }), item("b", "12.47", { acrescimo: "0.50" })];
    expect(JSON.stringify(dividirConta(itens, 4))).toBe(JSON.stringify(dividirConta(itens, 4)));
  });

  test("restante para redividir: tira as frações das partes concluídas", () => {
    const itens = [item("prato", "25.00", { taxaServico: "2.50" }), item("refri", "6.00", { taxaServico: "0.60" })];
    const [primeira] = dividirConta(itens, 3);
    const resto = restanteDosItens(itens, primeira.itens);
    expect(resto.map((i) => [i.itemId, dinheiro(i.valorBruto).toFixed(2), dinheiro(i.quantidade).toFixed(4)])).toEqual([["prato", "16.66", "0.6664"], ["refri", "4.00", "0.6666"]]);
    const novas = dividirConta(resto, 2);
    conferir(resto, novas);
    expect(somar(primeira.total, ...novas.map((p) => p.total)).toFixed(2)).toBe("34.10");
  });

  test("propriedade: milhares de contas aleatórias fecham todas as somas", () => {
    let semente = 20261207;
    const aleatorio = (max: number) => { semente = (semente * 1103515245 + 12345) % 2147483648; return semente % max; };
    for (let caso = 0; caso < 2000; caso += 1) {
      const n = 2 + aleatorio(19);
      const itens = Array.from({ length: 1 + aleatorio(8) }, (_v, i) => {
        const centavos = 1 + aleatorio(30000);
        const bruto = dinheiro(centavos).dividedBy(100);
        const desconto = dinheiro(aleatorio(centavos + 1)).dividedBy(100).times(aleatorio(3) === 0 ? 1 : 0);
        const porQuilo = aleatorio(4) === 0;
        return item(`i${i}`, bruto.toFixed(2), {
          desconto: desconto.toFixed(2), acrescimo: (aleatorio(5) === 0 ? dinheiro(aleatorio(300)).dividedBy(100) : dinheiro(0)).toFixed(2),
          taxaServico: arredondar(bruto.times("0.1")).toFixed(2),
          quantidade: porQuilo ? dinheiro(100 + aleatorio(3000)).dividedBy(1000).toFixed(3) : String(1 + aleatorio(4)),
        });
      });
      const bruto = somar(...itens.map((i) => i.valorBruto));
      if (bruto.lessThan(n)) continue;
      try {
        conferir(itens, dividirConta(itens, n));
      } catch (erro) {
        throw new Error(`caso ${caso} (n=${n}): ${JSON.stringify(itens)} — ${(erro as Error).message}`);
      }
    }
  }, 30_000); // 2000 contas: folga para a máquina carregada (a suíte roda em paralelo)
});
