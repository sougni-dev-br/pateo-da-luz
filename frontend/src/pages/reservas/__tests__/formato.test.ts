import { describe, expect, test } from "vitest";

import {
  diaPorExtenso, digitosDoTelefone, enderecoDaAgenda, horaInicialDoTurno, lerFiltros, novoIdentificador,
  diaValido, periodoDaVisao, situacaoDoPeriodo, somarDias, tituloDoPeriodo, telefoneLegivel, telefonePronto, textoDaLotacao, moverPeriodo,
} from "../formato";

describe("períodos da agenda", () => {
  test("dia é o próprio dia", () => {
    expect(periodoDaVisao("dia", "2026-12-04")).toEqual({ from: "2026-12-04", to: "2026-12-04" });
  });

  test("semana vai de segunda a domingo, inclusive quando a data é domingo", () => {
    expect(periodoDaVisao("semana", "2026-12-04")).toEqual({ from: "2026-11-30", to: "2026-12-06" });
    expect(periodoDaVisao("semana", "2026-12-06")).toEqual({ from: "2026-11-30", to: "2026-12-06" });
    expect(periodoDaVisao("semana", "2026-11-30")).toEqual({ from: "2026-11-30", to: "2026-12-06" });
  });

  test("mês vai do primeiro ao último dia", () => {
    expect(periodoDaVisao("mes", "2028-02-10")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(periodoDaVisao("mes", "2026-12-31")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  });

  test("avançar e voltar respeitam a visão; mês não pula fevereiro", () => {
    expect(moverPeriodo("dia", "2026-12-31", 1)).toBe("2027-01-01");
    expect(moverPeriodo("semana", "2026-12-04", -1)).toBe("2026-11-27");
    expect(moverPeriodo("mes", "2027-01-31", 1)).toBe("2027-02-01");
    expect(somarDias("2026-03-01", -1)).toBe("2026-02-28");
  });

  test("data por extenso não depende do fuso", () => {
    expect(diaPorExtenso("2026-12-04")).toBe("sexta-feira, 04/12/2026");
  });
});

describe("cabeçalho da agenda", () => {
  test("título no formato de cada visão", () => {
    expect(tituloDoPeriodo("dia", "2026-12-04")).toBe("4 de dezembro 2026");
    expect(tituloDoPeriodo("semana", "2026-12-04")).toBe("30/11 a 06/12/2026");
    expect(tituloDoPeriodo("mes", "2026-12-04")).toBe("Dezembro 2026");
  });

  test("situação do dia em relação a hoje", () => {
    const de = (dia: string) => situacaoDoPeriodo("dia", dia, "2026-12-04").texto;
    expect(de("2026-12-04")).toBe("Sexta-feira · hoje");
    expect(de("2026-12-05")).toBe("Sábado · amanhã");
    expect(de("2026-12-10")).toBe("Quinta-feira · dia futuro");
    expect(de("2026-12-03")).toBe("Quinta-feira · dia encerrado");
  });

  test("semana e mês em andamento mostram o dia; os demais, não", () => {
    expect(situacaoDoPeriodo("semana", "2026-12-04", "2026-12-04")).toMatchObject({ atual: true, texto: "Em andamento · dia 5 de 7" });
    expect(situacaoDoPeriodo("mes", "2026-12-20", "2026-12-04")).toMatchObject({ atual: true, texto: "Em andamento · dia 4 de 31" });
    expect(situacaoDoPeriodo("semana", "2026-11-20", "2026-12-04")).toEqual({ atual: false, texto: "Semana encerrada", andamento: null });
    expect(situacaoDoPeriodo("mes", "2027-01-10", "2026-12-04")).toEqual({ atual: false, texto: "Mês ainda não começou", andamento: null });
  });

  test("ano absurdo no endereço é recusado (não trava a montagem do período)", () => {
    expect(diaValido("9999-12-31")).toBe(false);
    expect(diaValido("2026-12-31")).toBe(true);
  });
});

describe("filtros no endereço", () => {
  test("valores desconhecidos ou datas impossíveis caem no padrão", () => {
    const filtros = lerFiltros(new URLSearchParams("visao=ano&data=2026-02-30&turno=NOITE&status=X"), "2026-12-04");
    expect(filtros).toEqual({ visao: "dia", data: "2026-12-04", turno: "", status: "", tipo: "" });
  });

  test("lê e escreve os mesmos filtros, omitindo os vazios", () => {
    const filtros = { visao: "semana", data: "2026-12-10", turno: "JANTAR", status: "", tipo: "t1" } as const;
    const endereco = enderecoDaAgenda(filtros);
    expect(endereco).toEqual({ visao: "semana", data: "2026-12-10", turno: "JANTAR", tipo: "t1" });
    expect(lerFiltros(new URLSearchParams(endereco), "2026-12-04")).toEqual(filtros);
  });
});

describe("telefone", () => {
  test("só consulta quando há número completo", () => {
    expect(telefonePronto("(11) 9000")).toBe(false);
    expect(telefonePronto("(11) 90000-0001")).toBe(true);
    expect(telefonePronto("11 3000-0001")).toBe(true);
    expect(telefonePronto("+351 900 000 001")).toBe(true);
    expect(digitosDoTelefone("(11) 90000-0001")).toBe("11900000001");
  });

  test("mostra número brasileiro legível e deixa o estrangeiro como está", () => {
    expect(telefoneLegivel("+5511900000001")).toBe("(11) 90000-0001");
    expect(telefoneLegivel("+351900000001")).toBe("+351900000001");
    expect(telefoneLegivel(null)).toBe("");
  });
});

describe("lotação e cadastro", () => {
  test("texto da lotação com e sem capacidade", () => {
    expect(textoDaLotacao(30, 80)).toBe("30 de 80 pessoas");
    expect(textoDaLotacao(1, null)).toBe("1 pessoa");
    expect(textoDaLotacao(0, null)).toBe("0 pessoas");
  });

  test("turno inicial segue a hora do dia", () => {
    expect(horaInicialDoTurno(new Date(2026, 11, 4, 10, 0))).toBe("ALMOCO");
    expect(horaInicialDoTurno(new Date(2026, 11, 4, 16, 0))).toBe("JANTAR");
  });

  test("identificador do formulário é aceito pelo servidor, mesmo sem randomUUID", () => {
    const aceito = /^[A-Za-z0-9-]{8,64}$/;
    expect(novoIdentificador()).toMatch(aceito);
    expect(novoIdentificador(null)).toMatch(aceito);
    expect(novoIdentificador(null)).not.toBe(novoIdentificador(null));
  });
});
