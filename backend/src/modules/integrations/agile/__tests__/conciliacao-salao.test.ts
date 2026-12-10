import { describe, expect, test } from "vitest";
import { conciliarDia, resumirConciliacao, type DadosDoDia } from "../conciliacao-salao.js";

// Conciliação diária do Salão, parte do Agile (A8). As regras que leem pedido, pagamento e
// turno do PDV nativo entram depois que a Fase 1 do PDV for mesclada.
const base = (parcial: Partial<DadosDoDia> = {}): DadosDoDia => ({
  data: "2026-12-05",
  passado: true,
  linhasSalao: [{ origem: "AGILE_PDV", bruto: 1000, tickets: 10 }],
  agile: { vendasRecebidas: 10, totalRecebido: 1000 },
  travado: false,
  ...parcial
});

const codigos = (dia: DadosDoDia) => conciliarDia(dia).achados.map((a) => a.codigo);

describe("conciliarDia", () => {
  test("uma linha do Agile que bate com as vendas do Agile: OK", () => {
    const r = conciliarDia(base());

    expect(r.status).toBe("OK");
    expect(r.achados).toEqual([]);
  });

  test("diferença de centavo arredondado não acusa (soma de flutuantes)", () => {
    expect(conciliarDia(base({ agile: { vendasRecebidas: 10, totalRecebido: 1000.004 } })).status).toBe("OK");
  });

  test("duas linhas do Agile no mesmo dia: ERRO de duplicidade", () => {
    const r = conciliarDia(base({
      linhasSalao: [{ origem: "AGILE_PDV", bruto: 1000, tickets: 10 }, { origem: "AGILE_PDV", bruto: 1000, tickets: 10 }]
    }));

    expect(r.status).toBe("ERRO");
    expect(codigos(base({
      linhasSalao: [{ origem: "AGILE_PDV", bruto: 1000, tickets: 10 }, { origem: "AGILE_PDV", bruto: 1000, tickets: 10 }]
    }))).toContain("AGILE_DUPLICADO");
  });

  test.each([[null], ["planilha"]])("linha de outra origem (%s) no Salão: ERRO", (origem) => {
    const dia = base({ linhasSalao: [{ origem: "AGILE_PDV", bruto: 1000, tickets: 10 }, { origem, bruto: 50, tickets: 1 }] });

    expect(conciliarDia(dia).status).toBe("ERRO");
    expect(codigos(dia)).toContain("OUTRA_ORIGEM");
  });

  test("linha do PDV nativo: ALERTA (ainda sem conferência das vendas nativas), sem somar ao Agile", () => {
    const dia = base({ linhasSalao: [{ origem: "AGILE_PDV", bruto: 1000, tickets: 10 }, { origem: "PDV_NATIVO", bruto: 300, tickets: 3 }] });

    const r = conciliarDia(dia);

    expect(r.status).toBe("ALERTA");
    expect(codigos(dia)).toEqual(["NATIVO_SEM_CONFERENCIA"]);
  });

  test("valor do Salão diferente das vendas do Agile: ERRO com a diferença", () => {
    const dia = base({ agile: { vendasRecebidas: 11, totalRecebido: 1080.5 } });

    const r = conciliarDia(dia);

    expect(r.status).toBe("ERRO");
    expect(r.achados[0]).toMatchObject({ codigo: "AGILE_DIVERGENTE", diferenca: 80.5 });
  });

  test("divergência num dia travado explica que o sync não pôde gravar", () => {
    const r = conciliarDia(base({ agile: { vendasRecebidas: 11, totalRecebido: 1080.5 }, travado: true }));

    expect(r.achados[0].mensagem).toMatch(/travado/);
  });

  test("dia passado com vendas do Agile e sem linha no Salão: ERRO (faturamento não entrou)", () => {
    const dia = base({ linhasSalao: [] });

    expect(conciliarDia(dia).status).toBe("ERRO");
    expect(codigos(dia)).toEqual(["SEM_LINHA_DO_AGILE"]);
  });

  test("hoje, ainda sem linha: não acusa (o agente roda às 16h e às 22h)", () => {
    expect(conciliarDia(base({ linhasSalao: [], passado: false })).status).toBe("OK");
  });

  test("sem venda e sem linha: SEM_MOVIMENTO", () => {
    expect(conciliarDia(base({ linhasSalao: [], agile: { vendasRecebidas: 0, totalRecebido: 0 } })).status).toBe("SEM_MOVIMENTO");
  });

  test("sem vendas detalhadas guardadas (dia anterior ao detalhe): NAO_VERIFICAVEL, não ERRO", () => {
    const r = conciliarDia(base({ agile: null }));

    expect(r.status).toBe("NAO_VERIFICAVEL");
    expect(r.achados).toEqual([]);
  });

  test("ERRO vence ALERTA quando há os dois", () => {
    const dia = base({
      linhasSalao: [{ origem: "AGILE_PDV", bruto: 900, tickets: 9 }, { origem: "PDV_NATIVO", bruto: 300, tickets: 3 }]
    });

    expect(conciliarDia(dia).status).toBe("ERRO");
  });
});

describe("resumirConciliacao", () => {
  test("conta os dias por status", () => {
    const dias = [
      conciliarDia(base()),
      conciliarDia(base({ data: "2026-12-04", linhasSalao: [] })),
      conciliarDia(base({ data: "2026-12-03", agile: null }))
    ];

    expect(resumirConciliacao(dias)).toEqual({ OK: 1, ERRO: 1, ALERTA: 0, SEM_MOVIMENTO: 0, NAO_VERIFICAVEL: 1 });
  });
});
