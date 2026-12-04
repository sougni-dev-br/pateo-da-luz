import { describe, expect, it } from "vitest";
import { cancelarSchema, competenciaDoDia, ocorrenciaSchema, pontosDaOcorrencia, resumirPorPessoa, tipoSchema } from "../ocorrencias.js";

describe("pontosDaOcorrencia", () => {
  it("usa os pontos do tipo quando não informados", () => {
    expect(pontosDaOcorrencia({ pontos: null, motivoPontos: null }, 2)).toEqual({ pontos: 2, motivoPontos: null });
  });

  it("pontos iguais ao do tipo descartam o motivo", () => {
    expect(pontosDaOcorrencia({ pontos: 2, motivoPontos: "qualquer coisa" }, 2)).toEqual({ pontos: 2, motivoPontos: null });
  });

  it("pontos diferentes exigem motivo", () => {
    expect(pontosDaOcorrencia({ pontos: 4, motivoPontos: null }, 2)).toEqual({ erro: "O tipo desconta 2 pts. Para usar 4 pts, explique o motivo." });
    expect(pontosDaOcorrencia({ pontos: 4, motivoPontos: "ok" }, 2)).toHaveProperty("erro");
    expect(pontosDaOcorrencia({ pontos: 4, motivoPontos: "Reincidente na semana" }, 2)).toEqual({ pontos: 4, motivoPontos: "Reincidente na semana" });
  });
});

describe("pontosDaOcorrencia na correção", () => {
  const gravada = { pontos: 2, motivoPontos: null };

  it("manter os pontos já gravados não pede motivo, mesmo com o tipo valendo outro valor agora", () => {
    expect(pontosDaOcorrencia({ pontos: 2, motivoPontos: null }, 3, gravada)).toEqual({ pontos: 2, motivoPontos: null });
    expect(pontosDaOcorrencia({ pontos: 4, motivoPontos: null }, 2, { pontos: 4, motivoPontos: "Reincidente" })).toEqual({ pontos: 4, motivoPontos: "Reincidente" });
  });

  it("mudar para outro valor fora do padrão continua pedindo motivo", () => {
    expect(pontosDaOcorrencia({ pontos: 5, motivoPontos: null }, 3, gravada)).toHaveProperty("erro");
  });
});

describe("competenciaDoDia (ciclo 26→25)", () => {
  it("até o dia 25 é o próprio mês", () => {
    expect(competenciaDoDia("2026-11-25")).toEqual({ ano: 2026, mes: 11 });
    expect(competenciaDoDia("2026-11-01")).toEqual({ ano: 2026, mes: 11 });
  });

  it("do dia 26 em diante é o mês seguinte, virando o ano em dezembro", () => {
    expect(competenciaDoDia("2026-11-26")).toEqual({ ano: 2026, mes: 12 });
    expect(competenciaDoDia("2026-12-28")).toEqual({ ano: 2027, mes: 1 });
  });
});

describe("resumirPorPessoa", () => {
  it("soma por pessoa, ignora canceladas e ordena por pontos", () => {
    const resumo = resumirPorPessoa([
      { employeeId: "a", pontos: 1.5, cancelada: false },
      { employeeId: "b", pontos: 3, cancelada: false },
      { employeeId: "a", pontos: 1, cancelada: false },
      { employeeId: "b", pontos: 10, cancelada: true },
      { employeeId: "c", pontos: 5, cancelada: true },
    ]);
    expect(resumo).toEqual([
      { employeeId: "b", quantidade: 1, pontos: 3 },
      { employeeId: "a", quantidade: 2, pontos: 2.5 },
    ]);
  });
});

describe("validação", () => {
  const base = { employeeId: "e1", tipoId: "t1", data: "2026-11-30", descricao: "Chegou 20 min atrasado" };

  it("aceita uma ocorrência sem pontos (usa os do tipo)", () => {
    expect(ocorrenciaSchema.safeParse(base).success).toBe(true);
  });

  it("recusa data inválida, descrição curta e pontos zero ou negativos", () => {
    expect(ocorrenciaSchema.safeParse({ ...base, data: "2026-02-30" }).success).toBe(false);
    expect(ocorrenciaSchema.safeParse({ ...base, descricao: "ab" }).success).toBe(false);
    expect(ocorrenciaSchema.safeParse({ ...base, pontos: 0 }).success).toBe(false);
    expect(ocorrenciaSchema.safeParse({ ...base, pontos: -1 }).success).toBe(false);
  });

  it("arredonda pontos do tipo a centavos e limita o máximo", () => {
    expect(tipoSchema.parse({ nome: "Atraso", pontos: 1.234 }).pontos).toBe(1.23);
    expect(tipoSchema.safeParse({ nome: "Atraso", pontos: 101 }).success).toBe(false);
  });

  it("cancelar exige motivo", () => {
    expect(cancelarSchema.safeParse({ motivo: "" }).success).toBe(false);
    expect(cancelarSchema.safeParse({ motivo: "Lançado na pessoa errada" }).success).toBe(true);
  });
});
