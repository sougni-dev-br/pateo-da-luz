import { describe, expect, test } from "vitest";
import { mesmoPagamento } from "../folha-duplicidade.js";
import { competenciasDoVinculo, lancadaPeloVinculo, montarListaVinculos, validarRescisaoVinculo, validarVinculoAnterior } from "../vinculos.js";

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const HOJE = "2026-12-10";
const base = { companyId: "c-antiga", matricula: " 9001 ", admissao: "2018-03-05", saida: "2024-06-15", motivo: "Sem justa causa" };
const contexto = { hojeIso: HOJE, admissaoCarteiraAtual: d("2024-09-01"), anteriores: [] as Array<{ admissao: Date | null; saida: Date | null }> };

describe("validarVinculoAnterior", () => {
  test("aceita o vínculo antigo de quem saiu no papel e voltou", () => {
    const r = validarVinculoAnterior(base, contexto);
    expect(r).toEqual({ ok: true, dados: { companyId: "c-antiga", matricula: "9001", admissao: d("2018-03-05"), saida: d("2024-06-15"), motivo: "Sem justa causa" } });
  });

  test.each([
    [{ ...base, companyId: "" }, /empresa/i],
    [{ ...base, admissao: "2018-13-40" }, /admissão/i],
    [{ ...base, saida: "" }, /saída/i],
    [{ ...base, saida: "2018-01-01" }, /antes da admissão/i],
    [{ ...base, saida: "2027-01-01" }, /futura/i],
    [{ ...base, saida: "2024-09-01" }, /registro atual/i],
  ])("recusa %o", (corpo, msg) => {
    const r = validarVinculoAnterior(corpo, contexto);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.erro).toMatch(msg);
  });

  test("recusa período que cruza outro vínculo anterior", () => {
    const r = validarVinculoAnterior(base, { ...contexto, anteriores: [{ admissao: d("2020-01-01"), saida: d("2020-06-01") }] });
    expect(r.ok).toBe(false);
  });

  test("sem admissão em carteira no atual, não compara com o registro atual", () => {
    const r = validarVinculoAnterior({ ...base, saida: "2024-11-01" }, { ...contexto, admissaoCarteiraAtual: null });
    expect(r.ok).toBe(true);
  });
});

describe("montarListaVinculos", () => {
  const emp = {
    companyId: "c-nova", admissionDate: d("2018-03-05"), admissaoCarteira: d("2024-09-01"),
    terminationDate: null, terminationReason: null,
  };
  const linhas = [
    { id: "v1", numero: 7, atual: true, companyId: null, matricula: null, admissao: null, saida: null, motivo: null },
    { id: "v2", numero: 90, atual: false, companyId: "c-antiga", matricula: "9001", admissao: d("2018-03-05"), saida: d("2024-06-15"), motivo: "Sem justa causa" },
  ];

  test("o vínculo atual reflete o cadastro; o atual vem primeiro", () => {
    const lista = montarListaVinculos(emp, linhas, new Map([["c-nova", "Empresa Nova"], ["c-antiga", "Empresa Antiga"]]), []);
    expect(lista.map((v) => v.id)).toEqual(["v1", "v2"]);
    expect(lista[0]).toMatchObject({ numero: 7, atual: true, empresa: "Empresa Nova", admissao: "2024-09-01", saida: null, rescisao: null });
    expect(lista[1]).toMatchObject({ numero: 90, empresa: "Empresa Antiga", admissao: "2018-03-05", saida: "2024-06-15" });
  });

  test("a rescisão aparece no vínculo dela; a sem vínculo é a do atual", () => {
    const itens = [
      { id: "p1", vinculoId: "v2", details: { vinculoNumero: 90 }, amount: "2800.00", dueDate: d("2024-06-24"), paymentDate: d("2024-06-24") },
      { id: "p2", vinculoId: null, details: null, amount: "100.00", dueDate: d("2026-12-01"), paymentDate: null },
    ];
    const lista = montarListaVinculos(emp, linhas, new Map(), itens);
    expect(lista[0].rescisao).toEqual({ itemId: "p2", valor: 100, vencimento: "2026-12-01", paga: false, movida: false });
    expect(lista[1].rescisao).toEqual({ itemId: "p1", valor: 2800, vencimento: "2024-06-24", paga: true, movida: false });
  });
});

describe("validarRescisaoVinculo", () => {
  test("líquido = bruto do termo menos descontos", () => {
    const r = validarRescisaoVinculo({ grossAmount: 3000.5, otherDiscount: 200.5, otherDiscountLabel: "INSS", dueDate: "2024-06-24" });
    expect(r).toEqual({ ok: true, dados: { bruto: 3000.5, desconto: 200.5, rotuloDesconto: "INSS", liquido: 2800, gorjeta: 0, vencimento: d("2024-06-24"), notas: null } });
  });

  test.each([
    [{ grossAmount: 0, dueDate: "2024-06-24" }],
    [{ grossAmount: 100, otherDiscount: 100, dueDate: "2024-06-24" }],
    [{ grossAmount: 100, otherDiscount: -1, dueDate: "2024-06-24" }],
    [{ grossAmount: 100 }],
    [{ grossAmount: 2_000_000, dueDate: "2024-06-24" }],
  ])("recusa %o", (corpo) => {
    expect(validarRescisaoVinculo(corpo).ok).toBe(false);
  });
});

test("gorjeta do termo não passa do bruto", () => {
  expect(validarRescisaoVinculo({ grossAmount: 100, gorjeta: 101, dueDate: "2024-06-24" }).ok).toBe(false);
  expect(validarRescisaoVinculo({ grossAmount: 100, gorjeta: 30, dueDate: "2024-06-24" })).toMatchObject({ ok: true, dados: { gorjeta: 30 } });
});

test("competências do vínculo anterior não pegam o mês do desligamento atual", () => {
  const noPeriodo = competenciasDoVinculo(d("2018-03-05"), d("2024-06-15"), d("2024-06-20"));
  expect(noPeriodo(2024, 5)).toBe(true);
  expect(noPeriodo(2024, 6)).toBe(false);
  expect(noPeriodo(2024, 7)).toBe(false);
});

test("rescisões de vínculos diferentes no mesmo mês não são o mesmo pagamento", () => {
  const base = { employeeId: "e1", type: "RESCISAO", competenceYear: 2026, competenceMonth: 9 };
  expect(mesmoPagamento({ ...base, id: "a", vinculoId: "v2" }, { ...base, id: "b", vinculoId: null })).toBe(false);
  expect(mesmoPagamento({ ...base, id: "a" }, { ...base, id: "b" })).toBe(true);
});

test("distingue a rescisão lançada pelo vínculo da que foi movida para ele", () => {
  expect(lancadaPeloVinculo({ vinculoNumero: 3 })).toBe(true);
  expect(lancadaPeloVinculo({ grossAmount: 10 })).toBe(false);
  expect(lancadaPeloVinculo(null)).toBe(false);
});

test("vencimento fora de 2000–2100 é recusado", () => {
  expect(validarRescisaoVinculo({ grossAmount: 100, dueDate: "0224-06-24" }).ok).toBe(false);
});
