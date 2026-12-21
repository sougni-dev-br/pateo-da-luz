import { describe, expect, test } from "vitest";
import { complementoDeFerias, descontosDoRecibo } from "../ferias-combinado.js";

// Mesma regra (21/12/2026) nas férias: o funcionário recebe (combinado + média da gorjeta) × 4/3 MENOS o INSS/IR do recibo.
// Valores FICTÍCIOS: recibo com proventos 6.000, descontos 900 (INSS/IR) e líquido 5.100; combinado 6.000 e média 1.500.
describe("complementoDeFerias com os descontos do recibo", () => {
  const recibo = { liquidoRecibo: 5100, descontosRecibo: 900 };

  test("título = (combinado + média) × 4/3 − descontos; complemento = título − líquido do recibo", () => {
    const r = complementoDeFerias({ combinado: 6000, mediaGorjeta: 1500, ...recibo });
    expect(r.remuneracao).toBe(10000);
    expect(r.titulo).toBe(9100);
    expect(r.complemento).toBe(4000); // 10.000 − proventos 6.000: o imposto não entra no complemento
    expect(r.negativo).toBe(false);
  });

  test("sem desconto no recibo (0): igual ao cálculo anterior", () => {
    const r = complementoDeFerias({ combinado: 6000, mediaGorjeta: 1500, liquidoRecibo: 6000, descontosRecibo: 0 });
    expect(r.titulo).toBe(10000);
    expect(r.complemento).toBe(4000);
  });

  test("férias fracionadas: proporcional aos dias do recibo, descontos do recibo como estão", () => {
    // 10.000 × 14/30 = 4.666,67; recibo de 14 dias: proventos 2.800, descontos 200, líquido 2.600
    const r = complementoDeFerias({ combinado: 6000, mediaGorjeta: 1500, liquidoRecibo: 2600, descontosRecibo: 200, dias: 14 });
    expect(r.remuneracao).toBe(4666.67);
    expect(r.titulo).toBe(4466.67);
    expect(r.complemento).toBe(1866.67);
  });

  test("recibo já acima do devido: complemento zero e marcado", () => {
    const r = complementoDeFerias({ combinado: 3000, mediaGorjeta: 0, liquidoRecibo: 5100, descontosRecibo: 900 });
    expect(r.complemento).toBe(0);
    expect(r.negativo).toBe(true);
  });
});

describe("descontosDoRecibo", () => {
  test("usa os descontos do recibo", () => {
    expect(descontosDoRecibo({ recibo: { liquido: 5100, proventos: 6000, descontos: 900 } })).toBe(900);
  });
  test("sem descontos mas com proventos: proventos − líquido", () => {
    expect(descontosDoRecibo({ recibo: { liquido: 5100, proventos: 6000 } })).toBe(900);
  });
  test("sem os dois: null (não dá para descontar o imposto)", () => {
    expect(descontosDoRecibo({ recibo: { liquido: 5100 } })).toBeNull();
    expect(descontosDoRecibo(null)).toBeNull();
  });
});
