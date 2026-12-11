// Helper único de fuso do PDV. O servidor roda em UTC; dia e hora da operação são os de São Paulo.

const FUSO = "America/Sao_Paulo";

// Um só: criar o formatador custa caro, e um relatório de um ano chama isto dezenas de milhares de vezes.
const formato = new Intl.DateTimeFormat("en-CA", {
  timeZone: FUSO, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short",
});

const partes = (agora: Date) => {
  const mapa = Object.fromEntries(formato.formatToParts(agora).map((p) => [p.type, p.value]));
  return mapa as Record<"year" | "month" | "day" | "hour" | "minute" | "weekday", string>;
};

const DIAS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "AAAA-MM-DD" em São Paulo. */
export const diaEmSaoPaulo = (agora = new Date()) => {
  const p = partes(agora);
  return `${p.year}-${p.month}-${p.day}`;
};

/** "HH:MM" em São Paulo. */
export const horaEmSaoPaulo = (agora = new Date()) => {
  const p = partes(agora);
  return `${p.hour}:${p.minute}`;
};

/** 0 = domingo … 6 = sábado, em São Paulo. */
export const diaDaSemanaEmSaoPaulo = (agora = new Date()) => DIAS.indexOf(partes(agora).weekday);

/** Coluna @db.Date: meia-noite UTC do dia. */
export const dataDaColuna = (dia: string) => new Date(`${dia}T00:00:00Z`);
export const diaDaColuna = (data: Date) => data.toISOString().slice(0, 10);

/**
 * A faixa vale em [inicio, fim). Faixa que vira a noite (22:00–02:00) é aceita.
 * Faixa com início igual ao fim vale o dia todo.
 */
export function horaNaFaixa(hora: string, inicio: string, fim: string) {
  if (inicio === fim) return true;
  if (inicio < fim) return hora >= inicio && hora < fim;
  return hora >= inicio || hora < fim;
}
