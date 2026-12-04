import { describe, expect, test } from "vitest";
import { parcelasDoPeriodo, saldoDaCobranca, type BaseDaPessoa, type CobrancaAberta } from "../tip-cobranca.js";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

const cobranca = (over: Partial<CobrancaAberta> = {}): CobrancaAberta => ({
  id: "c1", employeeId: "e1", ocorrenciaEm: d("2026-11-10"), referencia: "Mesa 12", descricao: "2 sobremesas não lançadas",
  valorTotal: 300, jaDescontado: 0, perdoado: 0, ...over,
});
const pessoa = (over: Partial<BaseDaPessoa> = {}): BaseDaPessoa => ({
  employeeId: "e1", gorjeta: 1000, descontos: 0, creditos: 0, saida: false, semGorjeta: false, ...over,
});

describe("parcela de cobrança errada", () => {
  test("cabe no teto: desconta tudo e zera o saldo", () => {
    const [p] = parcelasDoPeriodo([cobranca({ valorTotal: 200 })], [pessoa()], 30);
    expect(p).toMatchObject({ valor: 200, saldoAntes: 200, saldoDepois: 0, perdoar: 0 });
  });

  test("passa do teto: desconta 30% da gorjeta e o resto fica para o próximo período", () => {
    const [p] = parcelasDoPeriodo([cobranca({ valorTotal: 500 })], [pessoa()], 30);
    expect(p).toMatchObject({ valor: 300, saldoDepois: 200 });
  });

  test("considera o que já foi descontado e o perdoado", () => {
    const [p] = parcelasDoPeriodo([cobranca({ valorTotal: 500, jaDescontado: 300, perdoado: 50 })], [pessoa()], 30);
    expect(p).toMatchObject({ saldoAntes: 150, valor: 150, saldoDepois: 0 });
  });

  test("duas cobranças dividem o mesmo teto, da mais antiga para a mais nova", () => {
    const parcelas = parcelasDoPeriodo([
      cobranca({ id: "nova", ocorrenciaEm: d("2026-11-20"), valorTotal: 200 }),
      cobranca({ id: "antiga", ocorrenciaEm: d("2026-11-01"), valorTotal: 250 }),
    ], [pessoa()], 30);
    expect(parcelas.map((p) => [p.cobrancaId, p.valor])).toEqual([["antiga", 250], ["nova", 50]]);
  });

  test("a parcela não deixa a gorjeta líquida negativa com outros vales", () => {
    const [p] = parcelasDoPeriodo([cobranca({ valorTotal: 300 })], [pessoa({ gorjeta: 1000, descontos: 900 })], 30);
    expect(p.valor).toBe(100);
  });

  test("sem gorjeta (só salário, férias, já paga no termo): não gera parcela", () => {
    expect(parcelasDoPeriodo([cobranca()], [pessoa({ semGorjeta: true })], 30)).toEqual([]);
    expect(parcelasDoPeriodo([cobranca()], [pessoa({ gorjeta: 0 })], 30)).toEqual([]);
    expect(parcelasDoPeriodo([cobranca()], [], 30)).toEqual([]);
  });

  test("na saída desconta sem teto o que couber e perdoa o resto", () => {
    const [p] = parcelasDoPeriodo([cobranca({ valorTotal: 1500 })], [pessoa({ saida: true, gorjeta: 1000 })], 30);
    expect(p).toMatchObject({ valor: 1000, saldoDepois: 0, perdoar: 500 });
  });

  test("na saída sem gorjeta nenhuma, tudo é perdoado", () => {
    const [p] = parcelasDoPeriodo([cobranca({ valorTotal: 80 })], [pessoa({ saida: true, gorjeta: 0 })], 30);
    expect(p).toMatchObject({ valor: 0, perdoar: 80 });
  });

  test("teto zero não desconta; teto acima de 100 vale 100", () => {
    expect(parcelasDoPeriodo([cobranca()], [pessoa()], 0)).toEqual([]);
    expect(parcelasDoPeriodo([cobranca({ valorTotal: 5000 })], [pessoa()], 250)[0].valor).toBe(1000);
  });

  test("saldo nunca fica negativo", () => {
    expect(saldoDaCobranca({ valorTotal: 100, jaDescontado: 120, perdoado: 0 })).toBe(0);
  });
});
