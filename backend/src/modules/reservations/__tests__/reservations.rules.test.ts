import { describe, expect, test } from "vitest";

import { codigoDaReserva, DESFAZER, erroDeTransicao, hojeEmSaoPaulo, lotacao, PROXIMOS, STATUS, totalPrevisto } from "../reservations.rules.js";

const HOJE = "2026-10-10";

describe("status", () => {
  const permitidas = [
    "PRE_RESERVA>CONFIRMADA", "PRE_RESERVA>CHEGOU", "PRE_RESERVA>CANCELADA", "PRE_RESERVA>NO_SHOW",
    "CONFIRMADA>CHEGOU", "CONFIRMADA>CANCELADA", "CONFIRMADA>NO_SHOW", "CHEGOU>CONCLUIDA",
  ];
  const todas = STATUS.flatMap((de) => STATUS.map((para) => [de, para] as const));

  test.each(todas)("%s → %s", (de, para) => {
    const erro = erroDeTransicao(de, para, HOJE, HOJE);
    if (permitidas.includes(`${de}>${para}`)) expect(erro).toBeNull();
    else expect(erro).toMatch(/não pode/i);
  });

  test("a lista de próximos passos é a mesma tabela", () => {
    expect(STATUS.flatMap((de) => PROXIMOS[de].map((para) => `${de}>${para}`)).sort()).toEqual([...permitidas].sort());
  });

  test("no-show e chegada só valem na data da reserva ou depois", () => {
    expect(erroDeTransicao("CONFIRMADA", "NO_SHOW", "2026-10-11", HOJE)).toMatch(/data da reserva/i);
    expect(erroDeTransicao("CONFIRMADA", "CHEGOU", "2026-10-11", HOJE)).toMatch(/data da reserva/i);
    expect(erroDeTransicao("CONFIRMADA", "NO_SHOW", "2026-10-09", HOJE)).toBeNull();
    expect(erroDeTransicao("CONFIRMADA", "CANCELADA", "2026-10-11", HOJE)).toBeNull();
  });

  test("desfazer volta um passo definido", () => {
    expect(DESFAZER).toEqual({ CONCLUIDA: "CHEGOU", CHEGOU: "CONFIRMADA", NO_SHOW: "CONFIRMADA", CANCELADA: "PRE_RESERVA" });
  });
});

describe("datas e contas", () => {
  test("hoje é o dia em São Paulo, não em UTC", () => {
    expect(hojeEmSaoPaulo(new Date("2026-10-10T02:30:00Z"))).toBe("2026-10-09");
    expect(hojeEmSaoPaulo(new Date("2026-10-10T03:00:00Z"))).toBe("2026-10-10");
  });

  test("pessoas previstas somam adultos e crianças", () => {
    expect(totalPrevisto({ adults: 4, childrenPaid: 2, childrenFree: 1 })).toBe(7);
  });

  test("código tem o ano e seis dígitos", () => {
    expect(codigoDaReserva(2026, 123)).toBe("RES-2026-000123");
  });
});

describe("lotação", () => {
  const reserva = (status: string, adults: number, extra: object = {}) =>
    ({ date: "2026-10-10", shift: "ALMOCO", status, adults, childrenPaid: 0, childrenFree: 0, actualPeople: null, ...extra }) as never;

  test("soma o que ocupa lugar, destaca pré-reserva e ignora cancelada e no-show", () => {
    const [linha] = lotacao(
      [reserva("PRE_RESERVA", 10), reserva("CONFIRMADA", 20), reserva("CHEGOU", 8, { actualPeople: 12 }),
        reserva("CONCLUIDA", 5, { actualPeople: 4 }), reserva("CANCELADA", 99), reserva("NO_SHOW", 99)],
      [{ shift: "ALMOCO", capacity: 100 }], 80,
    );
    expect(linha).toEqual({ date: "2026-10-10", shift: "ALMOCO", people: 46, preReservationPeople: 10, reservations: 4, capacity: 100, level: "OK" });
  });

  test.each([[79, "OK"], [80, "WARNING"], [99, "WARNING"], [100, "FULL"], [130, "FULL"]])("%i de 100 é %s", (pessoas, nivel) => {
    expect(lotacao([reserva("CONFIRMADA", pessoas)], [{ shift: "ALMOCO", capacity: 100 }], 80)[0].level).toBe(nivel);
  });

  test("sem capacidade cadastrada não há indicador", () => {
    expect(lotacao([reserva("CONFIRMADA", 500)], [{ shift: "ALMOCO", capacity: null }], 80)[0]).toMatchObject({ capacity: null, level: null });
  });

  test("separa por dia e turno, em ordem", () => {
    const linhas = lotacao(
      [reserva("CONFIRMADA", 1, { date: "2026-10-11" }), reserva("CONFIRMADA", 2, { shift: "JANTAR" }), reserva("CONFIRMADA", 3)],
      [], 80,
    );
    expect(linhas.map((l) => `${l.date} ${l.shift} ${l.people}`)).toEqual(["2026-10-10 ALMOCO 3", "2026-10-10 JANTAR 2", "2026-10-11 ALMOCO 1"]);
  });
});
