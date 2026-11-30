import { describe, expect, test } from "vitest";
import { semanasDaGrade } from "../semanasDaGrade";

// Faixa "1ª semana, 2ª semana…" sobre os dias da Escala (só na tela). A semana começa no domingo, como a conta
// das folgas previstas; os dias antes do 1º domingo são o fim da semana do mês anterior.
const diasDe = (ano: number, mes: number) => {
  const ultimo = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  return Array.from({ length: ultimo }, (_, i) => ({ day: i + 1, dow: new Date(Date.UTC(ano, mes - 1, i + 1)).getUTCDay() }));
};

describe("semanas da grade", () => {
  test("dezembro/2026 (dia 1º numa terça): 01–05 é a semana que veio de novembro; depois 1ª a 4ª", () => {
    const s = semanasDaGrade(2026, 12, diasDe(2026, 12));
    expect(s.map((x) => [x.rotulo, x.primeiroDia, x.dias])).toEqual([
      ["sem. de 29/11", 1, 5],
      ["1ª semana", 6, 7],
      ["2ª semana", 13, 7],
      ["3ª semana", 20, 7],
      ["4ª semana", 27, 5],
    ]);
    expect(s[0].titulo).toBe("Semana de 29/11 a 05/12 (começou em novembro)");
    expect(s[4].titulo).toBe("4ª semana: 27/12 a 02/01");
  });

  test("mês que começa no domingo (novembro/2026): só semanas inteiras do mês", () => {
    const s = semanasDaGrade(2026, 11, diasDe(2026, 11));
    expect(s.map((x) => [x.rotulo, x.primeiroDia, x.dias])).toEqual([
      ["1ª semana", 1, 7], ["2ª semana", 8, 7], ["3ª semana", 15, 7], ["4ª semana", 22, 7], ["5ª semana", 29, 2],
    ]);
  });

  test("as faixas cobrem todos os dias do mês, sem buraco", () => {
    for (const [a, m] of [[2026, 12], [2027, 1], [2027, 2], [2026, 11]]) {
      const s = semanasDaGrade(a, m, diasDe(a, m));
      expect(s.reduce((t, x) => t + x.dias, 0)).toBe(diasDe(a, m).length);
    }
  });
});
