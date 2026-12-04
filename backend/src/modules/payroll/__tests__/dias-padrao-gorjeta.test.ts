import { describe, expect, test } from "vitest";
import { diasPadraoDaCompetencia } from "../tip-rateio.js";

// Mês cheio da gorjeta: 26 dias na 6×1; 22 na 5×2, que o Pateo começou em 01/12/2026. A competência 12/2026
// (26/11 a 25/12) já é quase toda 5×2.
describe("dias padrão da gorjeta por competência", () => {
  test("até novembro/2026: 26", () => {
    expect(diasPadraoDaCompetencia(2026, 9)).toBe(26);
    expect(diasPadraoDaCompetencia(2026, 11)).toBe(26);
  });
  test("a partir de dezembro/2026: 22", () => {
    expect(diasPadraoDaCompetencia(2026, 12)).toBe(22);
    expect(diasPadraoDaCompetencia(2027, 1)).toBe(22);
    expect(diasPadraoDaCompetencia(2028, 6)).toBe(22);
  });
});
