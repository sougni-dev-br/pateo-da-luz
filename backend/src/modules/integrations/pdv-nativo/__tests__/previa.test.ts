import { describe, expect, test } from "vitest";

import { dinheiro } from "../../../../shared/dinheiro.js";
import { montarDia, suspeitasDeVendaDupla, type DadosDoDiaDoPdv, type NumerosDoTurno } from "../previa.js";

// Valores fictícios. As regras da tradução estão em docs/pdv/PLANO_INTEGRACAO_ERP.md §3.1.
const formas = (f: Partial<Record<string, string>>) =>
  Object.entries(f).map(([forma, valor]) => ({ forma: forma as never, valor: dinheiro(valor!) }));

function numeros(extra: Partial<NumerosDoTurno> = {}): NumerosDoTurno {
  return {
    total: dinheiro("1045.00"), taxaServico: dinheiro("95.00"), descontos: dinheiro("50.00"), cortesias: dinheiro("0"),
    contas: 4, contasComPessoas: 3, pessoas: 7, formas: formas({ DINHEIRO: "245.00", CREDITO: "800.00" }), contasEmAberto: 0,
    ...extra,
  };
}

function dia(extra: Partial<DadosDoDiaDoPdv> = {}): DadosDoDiaDoPdv {
  return {
    data: "2026-12-01",
    hoje: "2026-12-10",
    turnos: [{ numero: 1, conferido: true, numeros: numeros() }],
    linhasSalao: [],
    travado: false,
    inicio: null,
    suspeitas: [],
    ...extra,
  };
}

const codigos = (d: ReturnType<typeof montarDia>) => d.achados.map((a) => a.codigo);

describe("montarDia", () => {
  test("traduz o turno para os campos do faturamento: bruto com taxa, líquido sem taxa", () => {
    const r = montarDia(dia());

    expect(r.status).toBe("PRONTO");
    expect(r.proposta).toMatchObject({
      grossAmount: "1045.00", serviceAmount: "95.00", netAmount: "950.00", discounts: "50.00",
      tickets: 4, peopleServed: 7, cashAmount: "245.00", creditAmount: "800.00", debitAmount: "0.00", pixAmount: "0.00", voucherAmount: "0.00",
    });
  });

  test("soma os dois turnos e mantém cada um no seu campo", () => {
    const r = montarDia(dia({
      turnos: [
        { numero: 1, conferido: true, numeros: numeros() },
        { numero: 2, conferido: true, numeros: numeros({ total: dinheiro("110.00"), taxaServico: dinheiro("10.00"), descontos: dinheiro("0"), contas: 1, contasComPessoas: 1, pessoas: 2, formas: formas({ PIX_ESTATICO: "110.00" }) }) },
      ],
    }));

    expect(r.proposta).toMatchObject({ grossAmount: "1155.00", serviceAmount: "105.00", netAmount: "1050.00", tickets: 5, peopleServed: 9, pixAmount: "110.00" });
    expect(r.turnos.map((t) => [t.numero, t.total, t.serviceAmount])).toEqual([[1, "1045.00", "95.00"], [2, "110.00", "10.00"]]);
  });

  test("cortesia entra nos descontos informados; vales e outro vão para o mesmo campo", () => {
    const r = montarDia(dia({
      turnos: [{ numero: 1, conferido: true, numeros: numeros({ cortesias: dinheiro("30.00"), formas: formas({ VALE_ALIMENTACAO: "20.00", VALE_REFEICAO: "30.00", OUTRO: "5.00", DEBITO: "990.00" }) }) }],
    }));

    expect(r.proposta).toMatchObject({ discounts: "80.00", voucherAmount: "55.00", debitAmount: "990.00" });
  });

  test("sem pessoas informadas fica vazio, não zero", () => {
    const r = montarDia(dia({ turnos: [{ numero: 1, conferido: true, numeros: numeros({ contasComPessoas: 0, pessoas: 0 }) }] }));

    expect(r.proposta?.peopleServed).toBeNull();
  });

  test("turno sem conferência impede o dia e não revela nenhum valor dele (conferência cega)", () => {
    const r = montarDia(dia({
      turnos: [
        { numero: 1, conferido: true, numeros: numeros() },
        { numero: 2, conferido: false, numeros: numeros({ total: dinheiro("777.00") }) },
      ],
      linhasSalao: [{ origem: "AGILE_PDV", bruto: "500.00", servico: "45.00", tickets: 3 }],
    }));

    expect(r.status).toBe("IMPEDIDO");
    expect(codigos(r)).toContain("TURNO_NAO_CONFERIDO");
    expect(r.proposta).toBeNull();
    expect(r.salaoDepois).toBeNull();
    expect(r.turnos[1]).toEqual({ numero: 2, conferido: false, total: null, serviceAmount: null, tickets: null });
    expect(JSON.stringify(r)).not.toContain("777");
  });

  test("conta aberta impede o dia", () => {
    const r = montarDia(dia({ turnos: [{ numero: 1, conferido: true, numeros: numeros({ contasEmAberto: 2 }) }] }));

    expect(r.status).toBe("IMPEDIDO");
    expect(codigos(r)).toContain("CONTA_ABERTA");
  });

  test("período travado e linha de outra origem impedem; a linha do Agile não", () => {
    const agile = { origem: "AGILE_PDV", bruto: "500.00", servico: "45.00", tickets: 3 };
    expect(montarDia(dia({ linhasSalao: [agile] })).status).toBe("PRONTO");

    const r = montarDia(dia({ travado: true, linhasSalao: [agile, { origem: null, bruto: "10.00", servico: "0", tickets: 1 }] }));

    expect(codigos(r)).toEqual(["PERIODO_TRAVADO", "OUTRA_ORIGEM"]);
    expect(r.status).toBe("IMPEDIDO");
  });

  test("mostra o que o Agile já gravou e quanto o Salão ficaria com a soma", () => {
    const r = montarDia(dia({ linhasSalao: [{ origem: "AGILE_PDV", bruto: "500.00", servico: "45.00", tickets: 3 }] }));

    expect(r.agile).toEqual({ grossAmount: "500.00", serviceAmount: "45.00", tickets: 3 });
    expect(r.salaoDepois).toEqual({ grossAmount: "1545.00", serviceAmount: "140.00", tickets: 7 });
  });

  test("dia impedido não mostra como o Salão ficaria: nada seria gravado", () => {
    const r = montarDia(dia({ travado: true }));

    expect(r.proposta).not.toBeNull();
    expect(r.salaoDepois).toBeNull();
  });

  test("o dia de hoje ainda pode mudar: pede atenção", () => {
    const r = montarDia(dia({ hoje: "2026-12-01" }));

    expect(r.status).toBe("ATENCAO");
    expect(codigos(r)).toEqual(["DIA_EM_ANDAMENTO"]);
  });

  test("a linha nativa que já existe é substituída, não somada", () => {
    const r = montarDia(dia({ linhasSalao: [{ origem: "PDV_NATIVO", bruto: "900.00", servico: "80.00", tickets: 3 }] }));

    expect(r.salaoDepois?.grossAmount).toBe("1045.00");
    expect(r.status).toBe("PRONTO");
  });

  test("antes da data de início configurada: impede, é teste", () => {
    expect(codigos(montarDia(dia({ inicio: "2026-12-02" })))).toContain("ANTES_DO_INICIO");
    expect(montarDia(dia({ inicio: "2026-12-01" })).status).toBe("PRONTO");
  });

  test("suspeita de venda nos dois sistemas pede atenção, sem impedir", () => {
    const r = montarDia(dia({ suspeitas: [{ turno: 1, valor: "120.00", horaAgile: "12:10", horaPdv: "12:15" }] }));

    expect(r.status).toBe("ATENCAO");
    expect(r.achados[0]).toMatchObject({ valor: "120.00", mensagem: expect.stringContaining("1º turno") });
  });

  test("suspeita de turno não conferido não aparece", () => {
    const r = montarDia(dia({
      turnos: [{ numero: 1, conferido: false, numeros: numeros() }],
      suspeitas: [{ turno: 1, valor: "120.00", horaAgile: "12:10", horaPdv: "12:15" }],
    }));

    expect(codigos(r)).not.toContain("VENDA_EM_DOIS_SISTEMAS");
    expect(JSON.stringify(r)).not.toContain("120");
  });
});

describe("suspeitasDeVendaDupla", () => {
  const pdv = { turno: 1, total: dinheiro("120.00"), hora: "12:15" };
  const agile = { turno: "Almoço", total: "120.00", hora: "12:10" };

  test("mesmo total, mesmo turno e até 30 minutos", () => {
    expect(suspeitasDeVendaDupla([pdv], [agile])).toEqual([{ turno: 1, valor: "120.00", horaAgile: "12:10", horaPdv: "12:15" }]);
  });

  test.each([
    ["total diferente", { ...agile, total: "120.01" }],
    ["outro turno", { ...agile, turno: "Jantar" }],
    ["mais de 30 minutos", { ...agile, hora: "11:44" }],
  ])("não suspeita: %s", (_nome, venda) => {
    expect(suspeitasDeVendaDupla([pdv], [venda])).toEqual([]);
  });

  test("venda do Agile sem hora continua suspeita pelo total e turno", () => {
    expect(suspeitasDeVendaDupla([pdv], [{ ...agile, hora: null }])).toHaveLength(1);
  });

  test("a virada da meia-noite conta como poucos minutos", () => {
    expect(suspeitasDeVendaDupla([{ ...pdv, turno: 2, hora: "00:05" }], [{ ...agile, turno: "Jantar", hora: "23:50" }])).toHaveLength(1);
  });

  test("casa pela hora mais próxima, não pela ordem em que veio", () => {
    const contas = [{ ...pdv, hora: "12:00" }, { ...pdv, hora: "12:50" }];
    const vendas = [{ ...agile, hora: "12:30" }, { ...agile, hora: "11:45" }];

    expect(suspeitasDeVendaDupla(contas, vendas).map((s) => [s.horaPdv, s.horaAgile])).toEqual([["12:00", "11:45"], ["12:50", "12:30"]]);
  });

  test("cada venda do Agile casa com uma conta só", () => {
    expect(suspeitasDeVendaDupla([pdv, { ...pdv, hora: "12:20" }], [agile])).toHaveLength(1);
  });
});
