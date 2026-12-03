import { describe, expect, it } from "vitest";
import { type EntradaControle, extratosVigentes, lotesDoBanco, minutosDaReferencia, rubricasDeHoras, situacaoDaPessoa, vencimentoDoLote } from "../horas-extras-controle.js";

describe("minutosDaReferencia", () => {
  it("lê a referência do extrato como horas.minutos", () => {
    expect(minutosDaReferencia(24.27)).toBe(24 * 60 + 27);
    expect(minutosDaReferencia(0.14)).toBe(14);
    expect(minutosDaReferencia(38.4)).toBe(38 * 60 + 40);
  });
  it("sem referência vale zero", () => {
    expect(minutosDaReferencia(null)).toBe(0);
  });
});

describe("rubricasDeHoras", () => {
  it("soma hora extra e adicional noturno e ignora reflexos e acertos do mês anterior", () => {
    const r = rubricasDeHoras([
      { descricao: "HORA EXTRA 50%", tipo: "P", referencia: 28.32 },
      { descricao: "REFLEXO EXTRAS DSR", tipo: "P", referencia: 0 },
      { descricao: "HORAS EXTRAS MES ANTERIOR", tipo: "P", referencia: 334.8 },
      { descricao: "DESC. HORAS EXTRAS MES ANTERIOR", tipo: "D", referencia: 334.8 },
      { descricao: "ADICIONAL NOTURNO (AUTOM)", tipo: "P", referencia: 1.07 },
      { descricao: "REFLEXO ADIC. NOTURNO DSR", tipo: "P", referencia: 0 },
    ]);
    expect(r).toEqual({ extraMin: 28 * 60 + 32, noturnoMin: 67 });
  });
  it("soma duas faixas de hora extra", () => {
    const r = rubricasDeHoras([
      { descricao: "HORA EXTRA 50%", tipo: "P", referencia: 1.5 },
      { descricao: "HORA EXTRA 100%", tipo: "P", referencia: 0.2 },
    ]);
    expect(r.extraMin).toBe(110 + 20);
  });
});

const base: EntradaControle = {
  clt: true,
  ponto: { fechado: true, extraMin: 600, noturnoMin: 60 },
  lista: { fechada: true, extraMin: 600, noturnoMin: 60 },
  haExtratoDoMes: true,
  listaFechada: true,
  atencao: [],
  extrato: { extraMin: 600, noturnoMin: 60 },
};

describe("situacaoDaPessoa", () => {
  it("confere quando ponto, lista e extrato batem", () => {
    expect(situacaoDaPessoa(base)).toEqual({ situacao: "CONFERE", motivos: [] });
  });
  it("aponta diferença entre o ponto e o extrato", () => {
    const r = situacaoDaPessoa({ ...base, extrato: { extraMin: 540, noturnoMin: 60 } });
    expect(r.situacao).toBe("DIVERGE");
    expect(r.motivos).toEqual(["Extrato da folha: hora extra 9:00, esperado 10:00."]);
  });
  it("CLT com horas e fora do extrato importado diverge", () => {
    const r = situacaoDaPessoa({ ...base, extrato: null });
    expect(r.situacao).toBe("DIVERGE");
    expect(r.motivos[0]).toContain("Extrato da folha");
  });
  it("aguarda o extrato quando o mês ainda não foi importado", () => {
    expect(situacaoDaPessoa({ ...base, haExtratoDoMes: false, extrato: null }).situacao).toBe("AGUARDANDO_EXTRATO");
  });
  it("quem não é CLT confere pela lista de pagamento, sem exigir extrato", () => {
    expect(situacaoDaPessoa({ ...base, clt: false, extrato: null }).situacao).toBe("CONFERE");
  });
  it("lista fechada diferente do ponto diverge", () => {
    const r = situacaoDaPessoa({ ...base, clt: false, extrato: null, lista: { fechada: true, extraMin: 0, noturnoMin: 60 } });
    expect(r.motivos).toEqual(["Lista de pagamento: hora extra 0:00, esperado 10:00."]);
  });
  it("sem ponto fechado e sem nada digitado avisa que o ponto está aberto", () => {
    expect(situacaoDaPessoa({ ...base, ponto: { fechado: false, extraMin: 600, noturnoMin: 0 }, lista: null, extrato: null }).situacao).toBe("PONTO_ABERTO");
  });
  it("mês sem Ponto usa a lista como esperado", () => {
    expect(situacaoDaPessoa({ ...base, ponto: null }).situacao).toBe("CONFERE");
  });
  it("lista ainda aberta aguarda o fechamento da apuração", () => {
    expect(situacaoDaPessoa({ ...base, clt: false, extrato: null, listaFechada: false, lista: { fechada: false, extraMin: 0, noturnoMin: 0 } }).situacao).toBe("AGUARDANDO_LISTA");
  });
  it("Ponto reaberto nunca sai como conferido, mesmo com lista e extrato iguais", () => {
    expect(situacaoDaPessoa({ ...base, ponto: { fechado: false, extraMin: 900, noturnoMin: 60 } }).situacao).toBe("PONTO_ABERTO");
  });
  it("sem registro e gorjeta ainda não criada aguarda a lista, não acusa diferença", () => {
    expect(situacaoDaPessoa({ ...base, clt: false, extrato: null, lista: null, listaFechada: false }).situacao).toBe("AGUARDANDO_LISTA");
  });
  it("sem registro fora de uma lista já fechada diverge", () => {
    expect(situacaoDaPessoa({ ...base, clt: false, extrato: null, lista: null }).situacao).toBe("DIVERGE");
  });
  it("quando algo pede atenção (desligado no mês), não dá como conferido", () => {
    expect(situacaoDaPessoa({ ...base, atencao: ["Desligado no mês."] })).toEqual({ situacao: "CONFERIR", motivos: ["Desligado no mês."] });
  });
  it("sem horas em lugar nenhum não há o que pagar", () => {
    const zero = { extraMin: 0, noturnoMin: 0 };
    expect(situacaoDaPessoa({ ...base, ponto: { fechado: true, ...zero }, lista: null, extrato: null }).situacao).toBe("SEM_HORAS");
  });
});

describe("extratosVigentes", () => {
  const p = (cnpj: string, matricula: string, quando: string, extra: number, employeeId: string | null = "a") => ({
    cnpj, empresa: cnpj, matricula, importadoEm: quando, employeeId, nome: "Pessoa Exemplo",
    rubricas: [{ descricao: "HORA EXTRA 50%", tipo: "P", referencia: extra }],
  });
  it("reimportação da mesma empresa e matrícula vale a mais recente, mesmo com o CNPJ escrito de outro jeito", () => {
    const r = extratosVigentes([p("11.111.111/0001-11", "7", "2026-10-01", 1, null), p("11111111000111", "007", "2026-10-02", 2)]);
    expect(r).toHaveLength(1);
    expect(r[0].employeeId).toBe("a");
    expect(r[0].rubricas[0].referencia).toBe(2);
  });
  it("empresas diferentes somam", () => {
    expect(extratosVigentes([p("11111111000111", "7", "2026-10-01", 1), p("22222222000122", "7", "2026-10-01", 2)])).toHaveLength(2);
  });
});

describe("lotesDoBanco", () => {
  it("consome primeiro o crédito mais antigo", () => {
    const lotes = lotesDoBanco([
      { year: 2026, month: 10, saldoInicialMin: 0, saldoFinalMin: 120, debitoMin: 0 },
      { year: 2026, month: 11, saldoInicialMin: 120, saldoFinalMin: 600, debitoMin: 0 },
      { year: 2026, month: 12, saldoInicialMin: 600, saldoFinalMin: 500, debitoMin: 0 },
    ]);
    expect(lotes).toEqual([
      { year: 2026, month: 10, minutos: 20 },
      { year: 2026, month: 11, minutos: 480 },
    ]);
  });
  it("usar crédito antigo e ganhar outro no mesmo mês renova o prazo, mesmo com o saldo igual", () => {
    expect(lotesDoBanco([
      { year: 2026, month: 4, saldoInicialMin: 0, saldoFinalMin: 480, debitoMin: 0 },
      { year: 2026, month: 10, saldoInicialMin: 480, saldoFinalMin: 480, debitoMin: 480 },
    ])).toEqual([{ year: 2026, month: 10, minutos: 480 }]);
  });
  it("saldo devedor zera os lotes e só o que voltar a ficar positivo conta", () => {
    expect(lotesDoBanco([
      { year: 2026, month: 10, saldoInicialMin: 0, saldoFinalMin: -300, debitoMin: 0 },
      { year: 2026, month: 11, saldoInicialMin: -300, saldoFinalMin: 100, debitoMin: 0 },
    ])).toEqual([{ year: 2026, month: 11, minutos: 100 }]);
  });
  it("saldo inicial positivo do primeiro mês conta como crédito do mês anterior", () => {
    expect(lotesDoBanco([{ year: 2027, month: 1, saldoInicialMin: 60, saldoFinalMin: 60, debitoMin: 0 }])).toEqual([{ year: 2026, month: 12, minutos: 60 }]);
  });
});

describe("vencimentoDoLote", () => {
  it("vence no último dia do sexto mês seguinte", () => {
    expect(vencimentoDoLote({ year: 2026, month: 10 })).toBe("2027-04-30");
    expect(vencimentoDoLote({ year: 2026, month: 8 })).toBe("2027-02-28");
  });
});
