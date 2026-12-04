// Período de vários meses na tela de Metas: atalhos, leitura do endereço (?de=aaaa-mm&ate=aaaa-mm) e nomes.
// A unidade é o mês, como a meta e o ciclo do CMV real.

/** Igual ao backend (MAXIMO_DE_MESES_NO_PERIODO): até 2 anos de uma vez. */
export const MAXIMO_DE_MESES = 24;

export type Periodo = { de: string; ate: string };

export type Atalho = "3m" | "6m" | "12m" | "ano" | "ano-passado";

export const ATALHOS: Array<{ id: Atalho; rotulo: string }> = [
  { id: "3m", rotulo: "Últimos 3 meses" },
  { id: "6m", rotulo: "Últimos 6 meses" },
  { id: "12m", rotulo: "Últimos 12 meses" },
  { id: "ano", rotulo: "Este ano" },
  { id: "ano-passado", rotulo: "Ano passado" },
];

const MES = /^\d{4}-(0[1-9]|1[0-2])$/;
export const ehMes = (v: string | null | undefined): v is string => typeof v === "string" && MES.test(v);

/** Soma (ou tira) meses de um aaaa-mm. */
export function somarMeses(mes: string, delta: number): string {
  const [a, m] = mes.split("-").map(Number);
  const d = new Date(Date.UTC(a, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function contarMeses({ de, ate }: Periodo): number {
  const [a0, m0] = de.split("-").map(Number);
  const [a1, m1] = ate.split("-").map(Number);
  return (a1 - a0) * 12 + (m1 - m0) + 1;
}

/** Período de um atalho, contado a partir do mês atual (que entra até hoje). */
export function periodoDoAtalho(atalho: Atalho, mesAtual: string): Periodo {
  const ano = mesAtual.slice(0, 4);
  switch (atalho) {
    case "3m": return { de: somarMeses(mesAtual, -2), ate: mesAtual };
    case "6m": return { de: somarMeses(mesAtual, -5), ate: mesAtual };
    case "12m": return { de: somarMeses(mesAtual, -11), ate: mesAtual };
    case "ano": return { de: `${ano}-01`, ate: mesAtual };
    case "ano-passado": return { de: `${Number(ano) - 1}-01`, ate: `${Number(ano) - 1}-12` };
  }
}

/**
 * Atalhos que dão exatamente este período (para marcar os botões); vazio se foi escolhido à mão.
 * Pode ser mais de um: em dezembro, "Este ano" e "Últimos 12 meses" são o mesmo período.
 */
export function atalhosDoPeriodo(p: Periodo, mesAtual: string): Atalho[] {
  return ATALHOS.filter((a) => {
    const x = periodoDoAtalho(a.id, mesAtual);
    return x.de === p.de && x.ate === p.ate;
  }).map((a) => a.id);
}

/** O que há de errado no período, em palavras; null se ele pode ser consultado. */
export function problemaDoPeriodo(p: Periodo, mesAtual: string): string | null {
  if (p.de > p.ate) return "O mês inicial vem depois do final.";
  if (p.ate > mesAtual) return "O período não pode passar do mês atual.";
  if (contarMeses(p) > MAXIMO_DE_MESES) return `Escolha até ${MAXIMO_DE_MESES} meses.`;
  return null;
}

/** Período pedido no endereço: os dois meses precisam estar escritos direito; se não, a tela fica no modo mês. */
export function periodoDaUrl(params: URLSearchParams): Periodo | null {
  const de = params.get("de");
  const ate = params.get("ate");
  return ehMes(de) && ehMes(ate) ? { de, ate } : null;
}

const nomeCurto = (mes: string) => {
  const [a, m] = mes.split("-").map(Number);
  const nome = new Date(Date.UTC(a, m - 1, 1)).toLocaleDateString("pt-BR", { month: "short", timeZone: "UTC" }).replace(".", "");
  return `${nome}/${a}`;
};
const nomeLongo = (mes: string) => {
  const [a, m] = mes.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, 1)).toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" });
};

/** "jul/2026 a set/2026 · 3 meses"; um mês só vira "julho de 2026". */
export function nomeDoPeriodo(p: Periodo): string {
  const n = contarMeses(p);
  if (n === 1) return nomeLongo(p.de);
  if (p.de.endsWith("-01") && p.ate.endsWith("-12") && p.de.slice(0, 4) === p.ate.slice(0, 4)) return `Ano de ${p.de.slice(0, 4)}`;
  return `${nomeCurto(p.de)} a ${nomeCurto(p.ate)} · ${n} meses`;
}
