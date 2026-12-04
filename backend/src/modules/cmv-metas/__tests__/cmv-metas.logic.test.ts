import { describe, expect, test } from "vitest";
import { classificarMeta, metaVigente, percentualDe, projetarMes, razaoParaPercentual, validarPercentuais, type MetaVigencia, classificarPedidos, consolidarDivisao, consolidarPeriodo, desvioEmReais, mesesComPoucasNotas, mesesEntre, type MesDoPeriodo } from "../cmv-metas.logic.js";

const meta = (o: Partial<MetaVigencia>): MetaVigencia => ({
  id: "m", escopo: "GERAL", sectorId: null, alvoPercentual: 30, alertaPercentual: 27,
  vigenciaInicio: "2026-01-01", vigenciaFim: null, ...o,
});

describe("classificarMeta", () => {
  test("sem faturamento não há classificação", () => expect(classificarMeta(null, 30, 27)).toBe("SEM_DADOS"));
  test("abaixo do alerta é verde", () => expect(classificarMeta(26.9, 30, 27)).toBe("VERDE"));
  test("do alerta até a meta (inclusive) é amarelo", () => {
    expect(classificarMeta(27, 30, 27)).toBe("AMARELO");
    expect(classificarMeta(30, 30, 27)).toBe("AMARELO");
  });
  test("acima da meta é vermelho", () => expect(classificarMeta(30.01, 30, 27)).toBe("VERMELHO"));
});

describe("percentualDe", () => {
  test("calcula com 2 casas", () => expect(percentualDe(28, 100)).toBe(28));
  test("faturamento zero ou inválido devolve null", () => {
    expect(percentualDe(10, 0)).toBeNull();
    expect(percentualDe(10, Number.NaN)).toBeNull();
  });
});

describe("metaVigente", () => {
  const antiga = meta({ id: "a", alvoPercentual: 32, vigenciaInicio: "2026-01-01", vigenciaFim: "2026-06-30" });
  const nova = meta({ id: "b", alvoPercentual: 30, vigenciaInicio: "2026-07-01" });
  const setor = meta({ id: "c", escopo: "SETOR", sectorId: "s1", alvoPercentual: 12 });
  test("escolhe a vigência do dia", () => {
    expect(metaVigente([antiga, nova], "GERAL", null, "2026-03-15")?.id).toBe("a");
    expect(metaVigente([antiga, nova], "GERAL", null, "2026-11-01")?.id).toBe("b");
  });
  test("antes de qualquer vigência não há meta", () => expect(metaVigente([nova], "GERAL", null, "2026-01-10")).toBeNull());
  test("não mistura geral com setor nem setores diferentes", () => {
    expect(metaVigente([setor], "GERAL", null, "2026-11-01")).toBeNull();
    expect(metaVigente([setor], "SETOR", "s2", "2026-11-01")).toBeNull();
    expect(metaVigente([setor], "SETOR", "s1", "2026-11-01")?.id).toBe("c");
  });
});

describe("projetarMes", () => {
  test("projeta faturamento no ritmo e calcula a margem para comprar", () => {
    const p = projetarMes({ comprasAteHoje: 20000, pedidosAbertos: 5000, faturamentoAteHoje: 100000, diasDecorridos: 10, diasNoMes: 30, alvoPercentual: 30 });
    expect(p.faturamentoProjetado).toBe(300000);
    expect(p.comprasComprometidas).toBe(25000);
    expect(p.tetoDeCompras).toBe(90000);
    expect(p.margemParaComprar).toBe(65000);
    expect(p.percentualProjetado).toBe(8.33);
  });
  test("margem negativa quando já estourou o teto", () => {
    const p = projetarMes({ comprasAteHoje: 95000, pedidosAbertos: 0, faturamentoAteHoje: 100000, diasDecorridos: 10, diasNoMes: 30, alvoPercentual: 30 });
    expect(p.margemParaComprar).toBe(5000 - 10000);
  });
  test("sem faturamento não inventa projeção", () => {
    const p = projetarMes({ comprasAteHoje: 1000, pedidosAbertos: 0, faturamentoAteHoje: 0, diasDecorridos: 5, diasNoMes: 30, alvoPercentual: 30 });
    expect(p.faturamentoProjetado).toBeNull();
    expect(p.margemParaComprar).toBeNull();
    expect(p.comprasComprometidas).toBe(1000);
  });
});

describe("validarPercentuais", () => {
  test("aceita alerta menor ou igual à meta", () => expect(validarPercentuais(30, 27)).toBeNull());
  test("recusa alerta acima da meta, zero e acima de 100", () => {
    expect(validarPercentuais(30, 31)).not.toBeNull();
    expect(validarPercentuais(0, 0)).not.toBeNull();
    expect(validarPercentuais(101, 50)).not.toBeNull();
    expect(validarPercentuais(Number.NaN, 10)).not.toBeNull();
  });
});

describe("razaoParaPercentual", () => {
  test("o CMV do ciclo vem como razão e vira pontos percentuais", () => {
    expect(razaoParaPercentual(0.5871)).toBe(58.71);
    expect(razaoParaPercentual(0.7532)).toBe(75.32);
  });
});

describe("classificarPedidos", () => {
  const p = (codigo: string, status: string, referencia: string, totalCmv: number, faltaCmv: number) => ({ id: codigo, codigo, status, referencia, totalCmv, faltaCmv });
  const COMPROMETIDOS = ["EM_REVISAO", "APROVADO", "ENVIADO", "RECEBIDO_PARCIAL"];

  test("separa contados, parados e rascunhos pela janela, e ignora pedido sem CMV", () => {
    const r = classificarPedidos([
      p("PC-1", "RECEBIDO_PARCIAL", "2026-11-27", 500, 20),
      p("PC-2", "APROVADO", "2026-07-07", 50, 50),
      p("PC-3", "RASCUNHO", "2026-11-26", 1200, 1200),
      p("PC-4", "ENVIADO", "2026-11-20", 0, 0),
      p("PC-5", "ENVIADO", "2026-10-28", 300, 300),
    ], COMPROMETIDOS, "2026-10-28");
    expect(r.contados.map((x) => x.codigo)).toEqual(["PC-1", "PC-5"]);
    expect(r.parados.map((x) => x.codigo)).toEqual(["PC-2"]);
    expect(r.rascunhos.map((x) => x.codigo)).toEqual(["PC-3"]);
  });

  test("pedido já todo recebido não aparece como contado", () => {
    const r = classificarPedidos([p("PC-1", "RECEBIDO_PARCIAL", "2026-11-27", 500, 0)], COMPROMETIDOS, "2026-10-28");
    expect(r.contados).toEqual([]);
  });
});

describe("consolidarPeriodo", () => {
  const mes = (m: Partial<MesDoPeriodo>): MesDoPeriodo => ({
    mes: "2026-01", faturamento: 100000, compras: 30000, base: "COMPRAS", realizadoPercentual: 30,
    alvoPercentual: 32, alertaPercentual: 30, status: "AMARELO", ...m,
  });

  test("pondera pelo faturamento: mês fraco não pesa igual a mês forte", () => {
    // 300 mil a 30% e 100 mil a 50%: a média simples daria 40%; o período custou 140 mil em 400 mil = 35%.
    const c = consolidarPeriodo([
      mes({ mes: "2026-01", faturamento: 300000, compras: 90000, realizadoPercentual: 30 }),
      mes({ mes: "2026-02", faturamento: 100000, compras: 50000, realizadoPercentual: 50, status: "VERMELHO" }),
    ]);
    expect(c.realizadoPercentual).toBe(35);
    expect(c.custoConsiderado).toBe(140000);
    expect(c.comprasSobreFaturamento).toBe(35);
    expect(c.faturamento).toBe(400000);
  });

  test("mês com CMV real entra pelo CMV real, não pelas compras", () => {
    const c = consolidarPeriodo([
      mes({ faturamento: 100000, compras: 60000, base: "CMV_REAL", realizadoPercentual: 40 }),
      mes({ mes: "2026-02", faturamento: 100000, compras: 30000, realizadoPercentual: 30 }),
    ]);
    expect(c.realizadoPercentual).toBe(35);
    expect(c.comprasSobreFaturamento).toBe(45);
    expect(c.meses).toEqual({ total: 2, cmvReal: 1, compras: 1 });
  });

  test("meta ponderada quando a meta mudou no meio do período, e classifica o período", () => {
    const c = consolidarPeriodo([
      mes({ faturamento: 300000, realizadoPercentual: 31, alvoPercentual: 30, alertaPercentual: 28 }),
      mes({ mes: "2026-02", faturamento: 100000, realizadoPercentual: 31, alvoPercentual: 34, alertaPercentual: 32 }),
    ]);
    expect(c.meta).toEqual({ alvoPercentual: 31, alertaPercentual: 29 });
    expect(c.status).toBe("AMARELO");
  });

  test("mês com faturamento e sem meta: o período fica sem meta (não inventa)", () => {
    const c = consolidarPeriodo([mes({}), mes({ mes: "2026-02", alvoPercentual: null, alertaPercentual: null, status: "SEM_DADOS" })]);
    expect(c.meta).toBeNull();
    expect(c.status).toBe("SEM_DADOS");
    expect(c.placar).toEqual({ verde: 0, amarelo: 1, vermelho: 0, semMeta: 1 });
  });

  test("mês sem faturamento não pesa na meta nem no realizado", () => {
    const c = consolidarPeriodo([
      mes({ faturamento: 100000, realizadoPercentual: 30 }),
      mes({ mes: "2026-02", faturamento: 0, compras: 5000, realizadoPercentual: null, alvoPercentual: null, alertaPercentual: null, status: "SEM_DADOS" }),
    ]);
    expect(c.realizadoPercentual).toBe(30);
    expect(c.meta).toEqual({ alvoPercentual: 32, alertaPercentual: 30 });
    expect(c.compras).toBe(35000);
  });

  test("mês com ciclo e faturamento zero fica fora do placar, como fica fora do CMV do período", () => {
    const c = consolidarPeriodo([
      mes({ faturamento: 100000, realizadoPercentual: 30 }),
      mes({ mes: "2026-02", faturamento: 0, base: "CMV_REAL", realizadoPercentual: 20, status: "VERDE" }),
    ]);
    expect(c.placar).toEqual({ verde: 0, amarelo: 1, vermelho: 0, semMeta: 0 });
    expect(c.realizadoPercentual).toBe(30);
  });

  test("período sem nenhum faturamento: sem percentual e sem meta", () => {
    const c = consolidarPeriodo([mes({ faturamento: 0, realizadoPercentual: null })]);
    expect(c.realizadoPercentual).toBeNull();
    expect(c.meta).toBeNull();
  });
});

describe("mesesEntre", () => {
  test("atravessa a virada do ano", () => {
    expect(mesesEntre("2025-11", "2026-02")).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
  });
  test("mesmo mês e ordem invertida", () => {
    expect(mesesEntre("2026-05", "2026-05")).toEqual(["2026-05"]);
    expect(mesesEntre("2026-05", "2026-04")).toEqual([]);
  });
});

describe("desvioEmReais", () => {
  test("custo realizado menos o que a meta permitia: 33% contra 30% em 100 mil = 3 mil acima", () => {
    expect(desvioEmReais(33, 30, 100000)).toBeCloseTo(3000);
    expect(desvioEmReais(28, 30, 100000)).toBeCloseTo(-2000);
  });
  test("sem meta, sem realizado ou sem faturamento: não há desvio", () => {
    expect(desvioEmReais(33, null, 100000)).toBeNull();
    expect(desvioEmReais(null, 30, 100000)).toBeNull();
    expect(desvioEmReais(33, 30, 0)).toBeNull();
  });
});

describe("consolidarPeriodo — desvio e notas", () => {
  const mes = (m: Partial<MesDoPeriodo>): MesDoPeriodo => ({
    mes: "2026-01", faturamento: 100000, compras: 30000, base: "COMPRAS", realizadoPercentual: 30,
    alvoPercentual: 30, alertaPercentual: 27, status: "AMARELO", notas: 150, ...m,
  });
  test("soma o desvio de cada mês (mês sem meta e sem faturamento não pesa)", () => {
    const c = consolidarPeriodo([
      mes({ realizadoPercentual: 35 }),
      mes({ mes: "2026-02", faturamento: 200000, realizadoPercentual: 28 }),
      mes({ mes: "2026-03", faturamento: 0, realizadoPercentual: null, alvoPercentual: null, alertaPercentual: null }),
    ]);
    expect(c.desvioEmReais).toBe(1000); // +5 mil − 4 mil
  });
  test("mês com faturamento e sem meta: o período não mostra desvio (seria só parte dele)", () => {
    const c = consolidarPeriodo([mes({ realizadoPercentual: 35 }), mes({ mes: "2026-02", alvoPercentual: null, alertaPercentual: null })]);
    expect(c.meta).toBeNull();
    expect(c.desvioEmReais).toBeNull();
  });
  test("o mês em andamento não é acusado de poucas notas (só tem alguns dias)", () => {
    const c = consolidarPeriodo([mes({ mes: "2026-10", notas: 150 }), mes({ mes: "2026-11", notas: 160 }), mes({ mes: "2026-12", notas: 15 })], "2026-12");
    expect(c.poucasNotas.meses).toEqual([]);
    expect(c.poucasNotas.mediana).toBe(160);
  });
  test("nenhum mês com meta: desvio nulo, não zero", () => {
    expect(consolidarPeriodo([mes({ alvoPercentual: null, alertaPercentual: null })]).desvioEmReais).toBeNull();
  });
  test("aponta o mês com bem menos notas que o normal do período", () => {
    const c = consolidarPeriodo([mes({ notas: 160 }), mes({ mes: "2026-02", notas: 140 }), mes({ mes: "2026-03", notas: 5 })]);
    expect(c.poucasNotas).toEqual({ mediana: 150, meses: [{ mes: "2026-03", notas: 5 }] });
  });
});

describe("mesesComPoucasNotas", () => {
  test("metade do período quase vazia não esconde o problema: o normal vem dos meses lançados por inteiro", () => {
    const meses = [119, 89, 144, 2, 1, 1, 0, 0].map((notas, i) => ({ mes: `2026-${String(i + 4).padStart(2, "0")}`, notas }));
    const r = mesesComPoucasNotas(meses);
    expect(r.mediana).toBe(104);
    expect(r.meses.map((m) => m.mes)).toEqual(["2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]);
  });
  test("com poucas notas em todos os meses não dá para julgar: nada é acusado, mas fica marcado sem base", () => {
    expect(mesesComPoucasNotas([{ mes: "2026-01", notas: 5 }, { mes: "2026-02", notas: 3 }])).toMatchObject({ meses: [], semBase: true });
  });
  test("comparativo é julgado contra o normal do período olhado", () => {
    expect(mesesComPoucasNotas([{ mes: "2025-12", notas: 2 }, { mes: "2025-11", notas: 0 }], 160).meses).toEqual([
      { mes: "2025-12", notas: 2 }, { mes: "2025-11", notas: 0 },
    ]);
  });
});

describe("consolidarDivisao", () => {
  test("pondera pelo faturamento da divisão e soma o desvio de cada mês", () => {
    const d = consolidarDivisao([
      { faturamento: 40000, compras: 14000, alvoPercentual: 33, alertaPercentual: 30 },
      { faturamento: 60000, compras: 18000, alvoPercentual: 33, alertaPercentual: 30 },
    ]);
    expect(d.realizadoPercentual).toBe(32);
    expect(d.meta).toEqual({ alvoPercentual: 33, alertaPercentual: 30 });
    expect(d.status).toBe("AMARELO");
    expect(d.desvioEmReais).toBe(-1000); // +800 no 1º mês, −1.800 no 2º
  });
  test("custo de mês sem faturamento da divisão fica fora do percentual (e é informado), como no geral", () => {
    const d = consolidarDivisao([
      { faturamento: 40000, compras: 12000, alvoPercentual: 25, alertaPercentual: 22 },
      { faturamento: 0, compras: 9000, alvoPercentual: 25, alertaPercentual: 22 },
    ]);
    expect(d.realizadoPercentual).toBe(30);
    expect(d.compras).toBe(21000);
    expect(d.comprasSemFaturamento).toBe(9000);
    expect(d.status).toBe("VERMELHO");
    expect(d.desvioEmReais).toBe(2000); // percentual e desvio contam a mesma coisa
  });

  test("mês com faturamento e sem meta: a divisão fica sem meta e sem desvio (seria só parte do período)", () => {
    const d = consolidarDivisao([
      { faturamento: 40000, compras: 14000, alvoPercentual: 33, alertaPercentual: 30 },
      { faturamento: 60000, compras: 18000, alvoPercentual: null, alertaPercentual: null },
    ]);
    expect(d.meta).toBeNull();
    expect(d.mesesSemMeta).toBe(1);
    expect(d.desvioEmReais).toBeNull();
  });
});
