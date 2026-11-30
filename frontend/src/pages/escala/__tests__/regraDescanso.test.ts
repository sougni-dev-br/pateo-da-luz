import { describe, expect, test } from "vitest";
import { INICIO_5X2, folgasPrevistasDoMes, limiteDeDiasSeguidos, regimeVencido } from "../regraDescanso";

// O Pateo começou a escala 5×2 em 01/12/2026 (a EC 141/2026 exige a partir de 16/12/2026).
describe("regra de descanso pela data (5×2 no Pateo desde 01/12/2026)", () => {
  test("a virada é 01/12/2026", () => {
    expect(INICIO_5X2).toBe("2026-12-01");
  });

  test("dias seguidos: 6×1 aceita 6 até 30/11/2026; a partir de 01/12, todo mundo no máximo 5", () => {
    expect(limiteDeDiasSeguidos("SEIS_POR_UM", "2026-11-30")).toBe(6);
    expect(limiteDeDiasSeguidos("SEIS_POR_UM", "2026-12-01")).toBe(5);
    expect(limiteDeDiasSeguidos("CINCO_POR_DOIS", "2026-11-30")).toBe(5);
    expect(limiteDeDiasSeguidos("DESCONHECIDO", "2026-11-15")).toBe(6);
  });

  test("outubro/2026 segue o regime do cadastro: 4 folgas no 6×1, 8 no 5×2", () => {
    expect(folgasPrevistasDoMes(2026, 10, "SEIS_POR_UM")).toBe(4);
    expect(folgasPrevistasDoMes(2026, 10, "CINCO_POR_DOIS")).toBe(8);
  });

  test("novembro/2026: a semana de 29/11 começa no 6×1 e conta 1 folga (a 5×2 começa numa terça)", () => {
    expect(folgasPrevistasDoMes(2026, 11, "SEIS_POR_UM")).toBe(5);
    expect(folgasPrevistasDoMes(2026, 11, "CINCO_POR_DOIS")).toBe(10);
  });

  test("dezembro/2026 em diante: 2 por semana para todos", () => {
    expect(folgasPrevistasDoMes(2026, 12, "SEIS_POR_UM")).toBe(8);
    expect(folgasPrevistasDoMes(2027, 1, "SEIS_POR_UM")).toBe(10);
    expect(folgasPrevistasDoMes(2027, 2, "SEIS_POR_UM")).toBe(8);
  });

  test("só as semanas que o filtro aceita contam (quem entrou no meio do mês)", () => {
    expect(folgasPrevistasDoMes(2027, 1, "CINCO_POR_DOIS", (dia) => dia >= 17)).toBe(6);
  });

  test("regime 6×1 no cadastro vence quando o mês chega a 01/12/2026", () => {
    expect(regimeVencido("SEIS_POR_UM", 2026, 11)).toBe(false);
    expect(regimeVencido("SEIS_POR_UM", 2026, 12)).toBe(true);
    expect(regimeVencido("SEIS_POR_UM", 2027, 3)).toBe(true);
    expect(regimeVencido("CINCO_POR_DOIS", 2027, 3)).toBe(false);
  });
});
