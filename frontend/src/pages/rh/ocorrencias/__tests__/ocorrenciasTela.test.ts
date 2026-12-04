import { describe, expect, test } from "vitest";
import type { Ocorrencia } from "../../../../api/client";
import { competenciaDoDia, competenciaDoEndereco, dataSugerida, dividirIgual, filtrarOcorrencias, lerPontos, lerValor, nomeDaCompetencia, placarDoCiclo, pontosTexto, somarMeses } from "../ocorrenciasTela";

describe("ciclo da gorjeta (26→25)", () => {
  test("até o dia 25 é o próprio mês; do 26 em diante, o seguinte", () => {
    expect(competenciaDoDia("2026-11-25")).toEqual({ ano: 2026, mes: 11 });
    expect(competenciaDoDia("2026-11-26")).toEqual({ ano: 2026, mes: 12 });
    expect(competenciaDoDia("2026-12-31")).toEqual({ ano: 2027, mes: 1 });
  });

  test("navega entre meses virando o ano", () => {
    expect(somarMeses({ ano: 2026, mes: 12 }, 1)).toEqual({ ano: 2027, mes: 1 });
    expect(somarMeses({ ano: 2026, mes: 1 }, -1)).toEqual({ ano: 2025, mes: 12 });
  });

  test("endereço inválido cai no ciclo de hoje", () => {
    expect(competenciaDoEndereco("2026-07", "2026-11-30")).toEqual({ ano: 2026, mes: 7 });
    expect(competenciaDoEndereco("2026-13", "2026-11-30")).toEqual({ ano: 2026, mes: 12 });
    expect(competenciaDoEndereco(null, "2026-11-10")).toEqual({ ano: 2026, mes: 11 });
  });

  test("data sugerida: hoje no ciclo atual; último dia num ciclo passado; nunca futura", () => {
    expect(dataSugerida({ inicio: "2026-11-26", fim: "2026-12-25", situacao: "ABERTO" }, "2026-11-30")).toBe("2026-11-30");
    expect(dataSugerida({ inicio: "2026-09-26", fim: "2026-10-25", situacao: "ABERTO" }, "2026-11-30")).toBe("2026-10-25");
    expect(dataSugerida({ inicio: "2026-12-26", fim: "2027-01-25", situacao: "SEM_APURACAO" }, "2026-11-30")).toBe("2026-11-30");
  });

  test("textos", () => {
    expect(nomeDaCompetencia({ ano: 2026, mes: 12 })).toBe("dezembro de 2026");
    expect(pontosTexto(1)).toBe("1 pt");
    expect(pontosTexto(2.5)).toBe("2,5 pts");
  });
});

describe("filtrarOcorrencias", () => {
  const o = (id: string, employeeId: string, cancelada = false) => ({ id, employeeId, canceladoEm: cancelada ? "2026-11-30T10:00:00Z" : null }) as Ocorrencia;
  const lista = [o("1", "a"), o("2", "b"), o("3", "a", true)];

  test("esconde canceladas por padrão e filtra por pessoa", () => {
    expect(filtrarOcorrencias(lista, { pessoa: null, mostrarCanceladas: false }).map((x) => x.id)).toEqual(["1", "2"]);
    expect(filtrarOcorrencias(lista, { pessoa: "a", mostrarCanceladas: true }).map((x) => x.id)).toEqual(["1", "3"]);
  });
});

describe("lerPontos", () => {
  test("aceita fração com vírgula ou ponto", () => {
    expect(lerPontos("0,25")).toBe(0.25);
    expect(lerPontos("1.5")).toBe(1.5);
    expect(lerPontos(" 3 ")).toBe(3);
    expect(lerPontos(",5")).toBe(0.5);
  });
  test("recusa vazio, zero, negativo, texto, mais de 2 casas e acima de 100", () => {
    for (const v of ["", "0", "0,00", "-1", "abc", "1,255", "1,2,3", "100,5"]) expect(lerPontos(v)).toBeNull();
    expect(lerPontos("100")).toBe(100);
  });
});

describe("ocorrência em R$", () => {
  test("lê valor com vírgula, ponto de milhar ou R$; recusa zero e mais de 2 casas", () => {
    expect(lerValor("280")).toBe(280);
    expect(lerValor("93,34")).toBe(93.34);
    expect(lerValor("R$ 1.234,50")).toBe(1234.5);
    expect(lerValor("12.5")).toBe(12.5);
    expect(lerValor("0")).toBeNull();
    expect(lerValor("1,234")).toBeNull();
    expect(lerValor("abc")).toBeNull();
  });

  test("divide igual em centavos, sobra para os primeiros", () => {
    expect(dividirIgual(280, 3)).toEqual([93.34, 93.33, 93.33]);
    expect(dividirIgual(280, 0)).toEqual([]);
  });

  test("placar junta pontos e R$ por pessoa e ignora cobrança cancelada", () => {
    const placar = placarDoCiclo(
      [{ employeeId: "a", quantidade: 1, pontos: 2 }],
      [
        { employeeId: "b", valorTotal: 93.33, status: "ABERTA" },
        { employeeId: "a", valorTotal: 93.34, status: "QUITADA" },
        { employeeId: "b", valorTotal: 50, status: "CANCELADA" },
      ],
    );
    expect(placar).toEqual([
      { employeeId: "a", quantidade: 1, pontos: 2, cobrancas: 1, reais: 93.34 },
      { employeeId: "b", quantidade: 0, pontos: 0, cobrancas: 1, reais: 93.33 },
    ]);
  });
});
