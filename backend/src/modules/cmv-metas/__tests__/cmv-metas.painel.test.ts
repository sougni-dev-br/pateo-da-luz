import { beforeEach, describe, expect, test, vi } from "vitest";

const queryRaw = vi.fn();
const metaFindMany = vi.fn();
const cicloFindMany = vi.fn();
const regraFindMany = vi.fn();
vi.mock("../../../config/database.js", () => ({
  prisma: {
    $queryRaw: (...a: unknown[]) => queryRaw(...a),
    cmvMeta: { findMany: (...a: unknown[]) => metaFindMany(...a) },
    cmvDivisaoRegra: { findMany: (...a: unknown[]) => regraFindMany(...a) },
    cmvPeriod: { findMany: (...a: unknown[]) => cicloFindMany(...a) },
  },
}));
const getCmvPeriod = vi.fn();
vi.mock("../../cmv-real/cmv-real.service.js", () => ({ getCmvPeriod: (...a: unknown[]) => getCmvPeriod(...a) }));
vi.mock("../../cmv-real/cmv-purchase-base.service.js", () => ({
  cmvPurchasePredicate: () => ({}),
  getCmvPurchaseTotalsByPurchaseDateRange: vi.fn().mockResolvedValue({ total: 50000, count: 3 }),
}));
vi.mock("../../payroll/extras-comum.js", () => ({ hojeEmSaoPaulo: () => "2026-11-25" }));

import { montarPainel, montarPeriodo, PeriodoInvalidoError } from "../cmv-metas.service.js";
import { montarAnaliseDoPeriodo, trechoDeComparacao } from "../cmv-metas-analise.service.js";

const metaGeral = { id: "g", escopo: "GERAL", sectorId: null, alvoPercentual: 60, alertaPercentual: 55, vigenciaInicio: new Date("2026-01-01T00:00:00Z"), vigenciaFim: null, observacao: null };
const metaBuffet = { id: "b", escopo: "DIVISAO", sectorId: null, divisao: "BUFFET", alvoPercentual: 33, alertaPercentual: 30, vigenciaInicio: new Date("2026-01-01T00:00:00Z"), vigenciaFim: null, observacao: null };

const regra = (nivel: string, referenciaId: string, c: Partial<Record<"cozinha" | "buffet" | "pizzaria" | "bar" | "delivery", number>>) =>
  ({ id: `${nivel}-${referenciaId}`, nivel, referenciaId, cozinha: 0, buffet: 0, pizzaria: 0, bar: 0, delivery: 0, ...c });
const comprado = (productId: string, categoryId: string | null, dreCategoryId: string, valor: number) => ({ productId, subcategoryId: null, categoryId, dreCategoryId, valor });

// Compras de CMV do mês por produto: carnes 70/30 Buffet/Cozinha, farinha toda da Pizzaria, cerveja no Bar, tomate sem regra.
const PRODUTOS = [
  comprado("alcatra", "carnes", "alimentos", 20000),
  comprado("farinha", "secos", "alimentos", 4000),
  comprado("cerveja", "cervejas", "bebidas", 6000),
  comprado("tomate", "flv", "alimentos", 1000),
];
// Salão 80 mil (itens do PDV na proporção 40/20/10/10) e delivery 20 mil.
const CANAIS = [{ canal: "Salão", total: 80000, ultimoDia: new Date("2026-10-31T00:00:00Z") }, { canal: "Delivery", total: 20000, ultimoDia: new Date("2026-10-31T00:00:00Z") }];
const ITENS = [
  { grupo: "BUFFETS ESPECIAL", categoria: "BUFFET", total: 40000 },
  { grupo: "CARNES E AVES", categoria: "ALIMENTOS", total: 20000 },
  { grupo: "PIZZAS TRADICIONAIS", categoria: "PIZZAS", total: 10000 },
  { grupo: "CERVEJAS", categoria: "BEBIDAS ALCOOLICAS", total: 10000 },
];

beforeEach(() => {
  vi.clearAllMocks();
  metaFindMany.mockResolvedValue([metaGeral, metaBuffet]);
  cicloFindMany.mockResolvedValue([]);
  regraFindMany.mockResolvedValue([
    regra("CATEGORIA", "carnes", { buffet: 70, cozinha: 30 }),
    regra("CATEGORIA", "secos", { pizzaria: 100 }),
    regra("CATEGORIA_DRE", "bebidas", { bar: 100 }),
  ]);
  queryRaw.mockImplementation(async (strings: TemplateStringsArray, ...valores: unknown[]) => {
    const sql = strings.join(" ");
    const porDia = sql.includes("to_char");
    if (sql.includes("AgileSaleItem")) return ITENS;
    // O ritmo das divisões (até ontem) devolve metade do salão: se o corte em "ontem" sumir, o teste de ritmo falha.
    if (sql.includes('"channel"') && ehAteOntem(valores)) return [{ canal: "Salão", total: 40000, ultimoDia: new Date("2026-11-24T00:00:00Z") }];
    if (sql.includes("RevenueEntry")) return porDia ? diasCom(100000) : sql.includes('"channel"') ? CANAIS : [{ total: 96000 }];
    if (sql.includes('"PurchaseOrder"')) return [];
    if (porDia) return diasCom(50000);
    if (sql.includes('AS "productId"')) return PRODUTOS;
    throw new Error(`consulta inesperada: ${sql.slice(0, 80)}`);
  });
});

// Todo mês de 2026 com 100 mil de faturamento e 50 mil de compras de CMV, lançados no dia 10.
// O dia 28/11 (depois de "hoje", 25/11) tem um lançamento a mais, que não pode entrar em novembro.
const MESES = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`);
const diasCom = (total: number) => [...MESES.map((mes) => ({ dia: `${mes}-10`, total })), { dia: "2026-11-28", total: 999999 }];
/** Ciclo que termina no dia 20 do mês (aaaa-mm). */
const ciclo = (mes: string, dados: Record<string, unknown>) => [{ dataFinal: new Date(`${mes}-20T00:00:00Z`), ...dados }];

/** Hoje é 25/11 no teste: o período "até ontem" termina em 24/11. */
const ehAteOntem = (valores: unknown[]) => valores.some((v) => v instanceof Date && v.toISOString().startsWith("2026-11-24T23:59"));

const geral = (p: Awaited<ReturnType<typeof montarPainel>>) => p.linhas.find((l) => l.escopo === "GERAL")!;

describe("montarPainel — base do realizado", () => {
  test("ciclo fechado no mês: o realizado é o CMV real (razão vira %), não compras ÷ faturamento", async () => {
    cicloFindMany.mockResolvedValue(ciclo("2026-04", { id: "c1", name: "CMV abr", status: "CLOSED", cmvPercentual: 0.65 }));
    const p = await montarPainel(2026, 4);
    const g = geral(p);
    expect(g.base).toBe("CMV_REAL");
    expect(g.realizadoPercentual).toBe(65);
    expect(g.comprasSobreFaturamento).toBe(50);
    expect(g.status).toBe("VERMELHO"); // 65 > meta 60
    expect(g.projecao).toBeNull();
    expect(getCmvPeriod).not.toHaveBeenCalled(); // fechado vale pelo valor congelado
  });

  test("ciclo aberto que já terminou é recalculado, não usa o valor gravado", async () => {
    cicloFindMany.mockResolvedValue(ciclo("2026-05", { id: "c2", name: "CMV mai", status: "OPEN", cmvPercentual: 0.9 }));
    getCmvPeriod.mockResolvedValue({ cmvPercentual: 0.5 });
    const g = geral(await montarPainel(2026, 5));
    expect(getCmvPeriod).toHaveBeenCalledWith("c2");
    expect(g.realizadoPercentual).toBe(50);
    expect(g.status).toBe("VERDE");
  });

  test("falha ao recalcular o ciclo aberto cai no valor gravado, sem derrubar o painel", async () => {
    cicloFindMany.mockResolvedValue(ciclo("2026-05", { id: "c3", name: "CMV mai", status: "OPEN", cmvPercentual: 0.58 }));
    getCmvPeriod.mockRejectedValue(new Error("sem snapshot"));
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(geral(await montarPainel(2026, 5)).realizadoPercentual).toBe(58);
    // A falha não some: fica no log do servidor.
    expect(erro).toHaveBeenCalledWith(expect.stringContaining("c3"), "sem snapshot");
    erro.mockRestore();
  });

  test("sem ciclo no mês corrente: usa compras ÷ faturamento e projeta o fim do mês", async () => {
    const g = geral(await montarPainel(2026, 11));
    expect(g.base).toBe("COMPRAS");
    expect(g.realizadoPercentual).toBe(50);
    // Hoje é 25/11: o ritmo usa o faturamento até ontem (96 mil em 24 dias) e não os 100 mil de até hoje em 25 dias.
    expect(g.projecao!.faturamentoProjetado).toBe(120000);
  });

  test("histórico de 6 meses sai de consultas agrupadas por mês, não de uma por mês", async () => {
    cicloFindMany.mockResolvedValue(ciclo("2026-09", { id: "c9", name: "CMV set", status: "CLOSED", cmvPercentual: 0.48 }));
    const p = await montarPainel(2026, 11);
    expect(p.historico.map((h) => h.mes)).toEqual(["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]);
    expect(p.historico.find((h) => h.mes === "2026-09")).toMatchObject({ base: "CMV_REAL", realizadoPercentual: 48 });
    expect(p.historico.find((h) => h.mes === "2026-10")).toMatchObject({ base: "COMPRAS", realizadoPercentual: 50 });
    expect(cicloFindMany).toHaveBeenCalledOnce();
    const porMes = queryRaw.mock.calls.filter(([strings]) => (strings as string[]).join(" ").includes("to_char"));
    expect(porMes).toHaveLength(2); // faturamento e compras
  });

  test("mês futuro: o mês corrente do histórico continua parando em hoje", async () => {
    const p = await montarPainel(2027, 1);
    expect(p.historico.find((h) => h.mes === "2026-11")).toMatchObject({ faturamento: 100000, compras: 50000 });
  });

  test("ciclo sem percentual (faturamento zero) não vira base: cai em compras ÷ faturamento", async () => {
    cicloFindMany.mockResolvedValue(ciclo("2026-06", { id: "c4", name: "CMV jun", status: "CLOSED", cmvPercentual: null }));
    expect(geral(await montarPainel(2026, 6)).base).toBe("COMPRAS");
  });

  test("divisão é sempre compras ÷ faturamento dela, mesmo com ciclo fechado", async () => {
    cicloFindMany.mockResolvedValue(ciclo("2026-04", { id: "c1", name: "CMV abr", status: "CLOSED", cmvPercentual: 0.65 }));
    const buffet = (await montarPainel(2026, 4)).linhas.find((l) => l.divisao === "BUFFET")!;
    expect(buffet.base).toBe("COMPRAS");
    // 70% de 20 mil de carnes ÷ 40 mil de faturamento do buffet.
    expect(buffet.compras).toBe(14000);
    expect(buffet.faturamento).toBe(40000);
    expect(buffet.realizadoPercentual).toBe(35);
    expect(buffet.status).toBe("VERMELHO"); // meta do buffet 33
  });
});

describe("montarPainel — divisões", () => {
  test("as cinco divisões aparecem sempre, com o delivery levando sua fatia da cozinha e da pizzaria", async () => {
    const p = await montarPainel(2026, 10);
    const linha = (d: string) => p.linhas.find((l) => l.divisao === d)!;
    expect(p.linhas.map((l) => l.nome)).toEqual(["Geral", "Cozinha à la carte", "Buffet", "Pizzaria/Forneria", "Bar", "Delivery"]);
    // Comida = cozinha 20 mil + pizzaria 10 mil + delivery 20 mil; o delivery é 40% dela.
    expect(p.divisoes.fatiaDelivery).toBe(0.4);
    expect(linha("COZINHA")).toMatchObject({ compras: 3600, faturamento: 20000, realizadoPercentual: 18 });
    expect(linha("PIZZARIA")).toMatchObject({ compras: 2400, faturamento: 10000, realizadoPercentual: 24 });
    expect(linha("DELIVERY")).toMatchObject({ compras: 4000, faturamento: 20000, realizadoPercentual: 20 });
    expect(linha("BAR")).toMatchObject({ compras: 6000, realizadoPercentual: 60 });
    expect(linha("COZINHA").meta).toBeNull();
  });

  test("produto sem regra fica fora das divisões e a tela fica sabendo", async () => {
    const p = await montarPainel(2026, 10);
    expect(p.divisoes).toMatchObject({ comprasSemDivisao: 1000, produtosSemDivisao: 1, faturamentoNaoDividido: 0 });
  });

  test("divisão no mês corrente projeta pelo ritmo do faturamento dela até ontem", async () => {
    const buffet = (await montarPainel(2026, 11)).linhas.find((l) => l.divisao === "BUFFET")!;
    // Até ontem o salão tinha 40 mil; o buffet é metade dos itens → 20 mil em 24 dias → 25 mil no mês de 30 dias.
    expect(buffet.projecao!.faturamentoProjetado).toBe(25000);
  });

  test("a proporção do salão usa só venda RECEBIDA e só até o último dia com o salão lançado", async () => {
    await montarPainel(2026, 10);
    const chamada = queryRaw.mock.calls.find(([strings]) => (strings as string[]).join(" ").includes("AgileSaleItem"))!;
    expect((chamada[0] as string[]).join(" ")).toContain('"saleStatus" =');
    expect(chamada.slice(1)).toContain("RECEBIDA");
    // Último lançamento do salão em 31/10: itens até antes de 01/11.
    expect(chamada.slice(1).some((v) => v instanceof Date && v.toISOString() === "2026-11-01T00:00:00.000Z")).toBe(true);
  });

  test("sem lançamento do salão no período, nem consulta os itens do PDV", async () => {
    const semSalao = [{ canal: "Delivery", total: 20000, ultimoDia: new Date("2026-10-31T00:00:00Z") }];
    const original = queryRaw.getMockImplementation()!;
    queryRaw.mockImplementation(async (strings: TemplateStringsArray, ...valores: unknown[]) =>
      strings.join(" ").includes('"channel"') ? semSalao : original(strings, ...valores));
    await montarPainel(2026, 10);
    expect(queryRaw.mock.calls.some(([strings]) => (strings as string[]).join(" ").includes("AgileSaleItem"))).toBe(false);
  });
});

describe("montarPeriodo", () => {
  test("mês a mês com a mesma conta do histórico e o período somado", async () => {
    cicloFindMany.mockResolvedValue(ciclo("2026-08", { id: "c8", name: "CMV ago", status: "CLOSED", cmvPercentual: 0.7 }));
    const p = await montarPeriodo("2026-07", "2026-09");
    expect(p.meses.map((m) => m.mes)).toEqual(["2026-07", "2026-08", "2026-09"]);
    expect(p.meses[1]).toMatchObject({ base: "CMV_REAL", realizadoPercentual: 70, alvoPercentual: 60, alertaPercentual: 55, status: "VERMELHO" });
    // 50% + 70% + 50% sobre 100 mil cada = 170 mil em 300 mil.
    expect(p.consolidado).toMatchObject({ faturamento: 300000, compras: 150000, realizadoPercentual: 56.67, meta: { alvoPercentual: 60, alertaPercentual: 55 }, status: "AMARELO" });
    expect(p.consolidado.placar).toEqual({ verde: 2, amarelo: 0, vermelho: 1, semMeta: 0 });
    expect(p.incluiMesCorrente).toBe(false);
    // Três consultas para o período inteiro, não três por mês.
    expect(cicloFindMany).toHaveBeenCalledOnce();
    expect(queryRaw.mock.calls.filter(([s]) => (s as string[]).join(" ").includes("to_char"))).toHaveLength(2);
  });

  test("o mês corrente entra só até hoje", async () => {
    const p = await montarPeriodo("2026-10", "2026-11");
    expect(p.incluiMesCorrente).toBe(true);
    expect(p.meses[1]).toMatchObject({ mes: "2026-11", faturamento: 100000 }); // o lançamento de 28/11 fica fora
  });

  test("recusa período invertido, no futuro ou longo demais", async () => {
    await expect(montarPeriodo("2026-09", "2026-07")).rejects.toBeInstanceOf(PeriodoInvalidoError);
    await expect(montarPeriodo("2026-11", "2026-12")).rejects.toThrow("mês atual");
    await expect(montarPeriodo("2024-01", "2026-11")).rejects.toThrow("24 meses");
  });
});

describe("trechoDeComparacao", () => {
  test("período fechado: os mesmos meses logo antes, inteiros", () => {
    expect(trechoDeComparacao("2026-07", "2026-09", "2026-11-25")).toMatchObject({ de: "2026-04", ate: "2026-06", ateODia: "2026-06-30" });
  });
  test("com o mês em andamento, o último mês do anterior para no mesmo dia", () => {
    expect(trechoDeComparacao("2026-10", "2026-11", "2026-11-25")).toMatchObject({ de: "2026-08", ate: "2026-09", ateODia: "2026-09-25" });
    // 31/03 contra fevereiro: para no último dia de fevereiro.
    expect(trechoDeComparacao("2027-03", "2027-03", "2027-03-31").ateODia).toBe("2027-02-28");
  });
});

describe("montarAnaliseDoPeriodo", () => {
  test("divisões somadas mês a mês com o desvio em R$, maiores altas e os dois comparativos", async () => {
    const original = queryRaw.getMockImplementation()!;
    queryRaw.mockImplementation(async (strings: TemplateStringsArray, ...valores: unknown[]) => {
      const sql = strings.join(" ");
      if (sql.includes('AS "produtoId"')) return [
        { produtoId: "p1", nome: "Peixe Exemplo", unidade: "KG", atual: false, quantidade: 10, valor: 1000 },
        { produtoId: "p1", nome: "Peixe Exemplo", unidade: "KG", atual: true, quantidade: 60, valor: 9000 },
      ];
      if (sql.includes('AS "atual"')) return [{ id: "p1", nome: "Peixe Exemplo", atual: 9000, anterior: 1000 }];
      return original(strings, ...valores);
    });
    const a = await montarAnaliseDoPeriodo("2026-08", "2026-09");
    const buffet = a.divisoes.find((d) => d.divisao === "BUFFET")!;
    // Os dois meses são iguais no teste: o desvio é o custo da divisão menos 33% (a meta) do faturamento dela.
    expect(buffet.meta).toEqual({ alvoPercentual: 33, alertaPercentual: 30 });
    expect(buffet.faturamento).toBeGreaterThan(0);
    expect(buffet.desvioEmReais).toBeCloseTo(buffet.compras - 0.33 * buffet.faturamento, 1);
    // A que mais custou além da meta vem primeiro; sem meta, no fim.
    expect(a.divisoes[0].divisao).toBe("BUFFET");
    expect(a.divisoes[a.divisoes.length - 1].desvioEmReais).toBeNull();
    expect(a.comprasSemDivisao).toBe(2000); // tomate sem regra, nos dois meses
    expect(a.altas.produto).toEqual([{ id: "p1", nome: "Peixe Exemplo", compras: 9000, comprasAnterior: 1000, aumento: 8000 }]);
    expect(a.altas.comparacao).toEqual({ de: "2026-06", ate: "2026-07", ateODia: "2026-07-31" });
    expect(a.comparativos.anterior).toMatchObject({ de: "2026-06", ate: "2026-07", faturamento: 200000, compras: 100000 });
    expect(a.comparativos.anoAnterior).toMatchObject({ de: "2025-08", ate: "2025-09", faturamento: 0, mesesSemFaturamento: 2 });
    // Peixe: 10 kg a R$ 100 → 60 kg a R$ 150. Preço +50 × 60 = 3 mil; quantidade 100 × 50 = 5 mil.
    expect(a.precoOuQuantidade).toMatchObject({ comprasAtual: 9000, comprasAnterior: 1000, efeitoPreco: 3000, efeitoQuantidade: 5000 });
  });

  test("período inválido não consulta nada", async () => {
    await expect(montarAnaliseDoPeriodo("2026-09", "2026-07")).rejects.toBeInstanceOf(PeriodoInvalidoError);
    expect(queryRaw).not.toHaveBeenCalled();
  });
});
