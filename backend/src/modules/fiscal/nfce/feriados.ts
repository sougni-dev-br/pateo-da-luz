// Feriados de São Paulo (capital) para o prazo da contingência: nacionais, estadual, municipal e móveis.
// Cópia própria do fiscal (mesma lista de payroll/holidays.ts): o PDV não importa módulos do ERP (fronteira A1).

function pascoa(ano: number): { mes: number; dia: number } {
  // Algoritmo de Gauss (Computus anônimo gregoriano).
  const a = ano % 19;
  const b = Math.floor(ano / 100);
  const c = ano % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  return { mes: Math.floor((h + l - 7 * m + 114) / 31), dia: ((h + l - 7 * m + 114) % 31) + 1 };
}

const chave = (mes: number, dia: number) => `${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;

const FIXOS: Array<[number, number]> = [
  [1, 1], [1, 25], [4, 21], [5, 1], [7, 9], [9, 7], [10, 12], [11, 2], [11, 15], [11, 20], [12, 25],
];
/**
 * Dias contados a partir da Páscoa: Sexta-feira Santa e Corpus Christi. O Carnaval fica de fora de propósito: é ponto
 * facultativo, e contá-lo como feriado adiaria o prazo da contingência (a conta tem de ser conservadora).
 */
const MOVEIS = [-2, 60];

/** "MM-DD" dos feriados de São Paulo no ano. */
export function feriadosDeSaoPaulo(ano: number): Set<string> {
  const dias = new Set(FIXOS.map(([m, d]) => chave(m, d)));
  const p = pascoa(ano);
  for (const delta of MOVEIS) {
    const d = new Date(Date.UTC(ano, p.mes - 1, p.dia + delta));
    dias.add(chave(d.getUTCMonth() + 1, d.getUTCDate()));
  }
  return dias;
}
