import { describe, expect, test } from "vitest";
import { FIM_DA_6X1, folgasPrevistasDoMes, limiteDeDiasSeguidos, regimeVencido } from "../regraDescanso";

describe("regra de descanso pela data (EC 141/2026: fim da 6×1 em 16/12/2026)", () => {
  test("a virada é 16/12/2026", () => {
    expect(FIM_DA_6X1).toBe("2026-12-16");
  });

  test("dias seguidos: 6×1 aceita 6 até 15/12/2026; a partir de 16/12, todo mundo no máximo 5", () => {
    expect(limiteDeDiasSeguidos("SEIS_POR_UM", "2026-12-15")).toBe(6);
    expect(limiteDeDiasSeguidos("SEIS_POR_UM", "2026-12-16")).toBe(5);
    expect(limiteDeDiasSeguidos("CINCO_POR_DOIS", "2026-11-30")).toBe(5);
    expect(limiteDeDiasSeguidos("DESCONHECIDO", "2026-12-01")).toBe(6);
  });

  test("novembro/2026 (5 domingos) segue o regime do cadastro: 5 folgas no 6×1, 10 no 5×2", () => {
    expect(folgasPrevistasDoMes(2026, 11, "SEIS_POR_UM")).toBe(5);
    expect(folgasPrevistasDoMes(2026, 11, "CINCO_POR_DOIS")).toBe(10);
  });

  test("dezembro/2026: a semana que termina a partir de 16/12 já pede 2 folgas, mesmo no 6×1", () => {
    // Domingos 6, 13, 20 e 27. Semanas: 06–12 (1), 13–19 (2: termina depois da virada), 20–26 (2), 27–02/01 (2) = 7.
    expect(folgasPrevistasDoMes(2026, 12, "SEIS_POR_UM")).toBe(7);
    expect(folgasPrevistasDoMes(2026, 12, "CINCO_POR_DOIS")).toBe(8);
  });

  test("janeiro/2027 em diante: 2 por semana para todos", () => {
    expect(folgasPrevistasDoMes(2027, 1, "SEIS_POR_UM")).toBe(10);
    expect(folgasPrevistasDoMes(2027, 2, "SEIS_POR_UM")).toBe(8);
  });

  test("só as semanas que o filtro aceita contam (quem entrou no meio do mês)", () => {
    expect(folgasPrevistasDoMes(2027, 1, "CINCO_POR_DOIS", (dia) => dia >= 17)).toBe(6);
  });

  test("regime 6×1 no cadastro vence quando o mês chega a 16/12/2026", () => {
    expect(regimeVencido("SEIS_POR_UM", 2026, 11)).toBe(false);
    expect(regimeVencido("SEIS_POR_UM", 2026, 12)).toBe(true);
    expect(regimeVencido("SEIS_POR_UM", 2027, 3)).toBe(true);
    expect(regimeVencido("CINCO_POR_DOIS", 2027, 3)).toBe(false);
  });
});
