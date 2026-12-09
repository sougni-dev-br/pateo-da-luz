// Períodos da tela DRE: mês, trimestre, semestre, ano ou intervalo livre.

export type FilterMode = "month" | "quarter" | "semester" | "year" | "range";

export type PeriodoDre = {
  mode: FilterMode;
  year: number;
  month: number;
  quarter: number;
  semester: number;
  from: string;
  to: string;
};

export type ConsultaDre = { year: number; month: number } | { year: number; period: string } | { from: string; to: string };

export const MESES = [
  "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
  "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro",
];

export const MODOS: Array<{ value: FilterMode; label: string }> = [
  { value: "month", label: "Mês" },
  { value: "quarter", label: "Trimestre" },
  { value: "semester", label: "Semestre" },
  { value: "year", label: "Ano" },
  { value: "range", label: "Livre" },
];

export function consultaDoPeriodo(p: PeriodoDre): ConsultaDre {
  switch (p.mode) {
    case "month": return { year: p.year, month: p.month };
    case "quarter": return { year: p.year, period: `q${p.quarter}` };
    case "semester": return { year: p.year, period: `s${p.semester}` };
    case "year": return { year: p.year, period: "y" };
    case "range": return { from: p.from, to: p.to };
  }
}

export function rotuloDoPeriodo(p: PeriodoDre): string {
  switch (p.mode) {
    case "month": return `${MESES[p.month - 1]} / ${p.year}`;
    case "quarter": return `${p.quarter}º trimestre / ${p.year}`;
    case "semester": return `${p.semester}º semestre / ${p.year}`;
    case "year": return `Ano ${p.year}`;
    case "range": return `${p.from} → ${p.to}`;
  }
}

/** Cabeçalho das colunas de comparação. `anterior` fica vazio no ano (é o mesmo que o ano anterior). */
export function rotulosDeComparacao(p: PeriodoDre): { anterior: string | null; anoAnterior: string } {
  switch (p.mode) {
    case "month": return { anterior: "Mês ant.", anoAnterior: `${MESES[p.month - 1]} ${p.year - 1}` };
    case "quarter": return { anterior: "Trim. ant.", anoAnterior: `${p.quarter}º tri ${p.year - 1}` };
    case "semester": return { anterior: "Sem. ant.", anoAnterior: `${p.semester}º sem ${p.year - 1}` };
    case "year": return { anterior: null, anoAnterior: `${p.year - 1}` };
    case "range": return { anterior: "Mês ant.", anoAnterior: "Ano ant." };
  }
}

/** Anda um período para trás (-1) ou para a frente (+1), virando o ano quando preciso. */
export function andarPeriodo(p: PeriodoDre, passo: -1 | 1): PeriodoDre {
  const girar = (atual: number, total: number) => {
    const zero = atual - 1 + passo;
    return { valor: ((zero % total) + total) % total + 1, anos: Math.floor(zero / total) };
  };
  if (p.mode === "month") { const g = girar(p.month, 12); return { ...p, month: g.valor, year: p.year + g.anos }; }
  if (p.mode === "quarter") { const g = girar(p.quarter, 4); return { ...p, quarter: g.valor, year: p.year + g.anos }; }
  if (p.mode === "semester") { const g = girar(p.semester, 2); return { ...p, semester: g.valor, year: p.year + g.anos }; }
  if (p.mode === "year") return { ...p, year: p.year + passo };
  return p;
}

/** Variação percentual do atual contra a base. Sem base (zero ou ausente) não há percentual. */
export function variacaoPercentual(atual: number, base: number | null | undefined): number | null {
  if (base == null || !Number.isFinite(base) || base === 0) return null;
  return ((atual - base) / Math.abs(base)) * 100;
}
