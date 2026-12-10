import { describe, expect, test } from "vitest";
import type { ConciliacaoSalao } from "../../api/client";
import { avisoDaConciliacao } from "./conciliacao";

const resposta = (dias: ConciliacaoSalao["dias"]): ConciliacaoSalao => {
  const resumo = { OK: 0, ERRO: 0, ALERTA: 0, SEM_MOVIMENTO: 0, NAO_VERIFICAVEL: 0 };
  for (const d of dias) resumo[d.status] += 1;
  return { inicio: "2026-12-01", fim: "2026-12-07", resumo, dias };
};

describe("avisoDaConciliacao", () => {
  test("sem resposta (falhou ou carregando): nada na tela", () => {
    expect(avisoDaConciliacao(null)).toBeNull();
  });

  test("tudo batendo: linha discreta com quantos dias conferidos", () => {
    const aviso = avisoDaConciliacao(resposta([
      { data: "2026-12-02", status: "OK", achados: [] },
      { data: "2026-12-01", status: "OK", achados: [] }
    ]));

    expect(aviso).toEqual({ tom: "ok", titulo: "2 dias conferidos com as vendas do Agile: todos batem.", dias: [] });
  });

  test("dia com erro vira aviso de erro e lista só os dias com problema, com a explicação", () => {
    const aviso = avisoDaConciliacao(resposta([
      { data: "2026-12-03", status: "ERRO", achados: [{ codigo: "AGILE_DIVERGENTE", gravidade: "ERRO", mensagem: "Não bate.", diferenca: 80.5 }] },
      { data: "2026-12-02", status: "OK", achados: [] }
    ]));

    expect(aviso?.tom).toBe("error");
    expect(aviso?.titulo).toBe("1 dia não bate com as vendas do Agile.");
    expect(aviso?.dias).toEqual([{ data: "2026-12-03", mensagens: ["Não bate."] }]);
  });

  test("só alerta: aviso amarelo", () => {
    const aviso = avisoDaConciliacao(resposta([
      { data: "2026-12-03", status: "ALERTA", achados: [{ codigo: "NATIVO_SEM_CONFERENCIA", gravidade: "ALERTA", mensagem: "Linha nativa." }] }
    ]));

    expect(aviso?.tom).toBe("warning");
    expect(aviso?.titulo).toBe("1 dia com ponto de atenção na conferência com o Agile.");
  });

  test("dias sem venda guardada não contam como conferidos nem como problema", () => {
    const aviso = avisoDaConciliacao(resposta([
      { data: "2026-12-02", status: "NAO_VERIFICAVEL", achados: [] },
      { data: "2026-12-01", status: "SEM_MOVIMENTO", achados: [] }
    ]));

    expect(aviso).toBeNull();
  });
});
