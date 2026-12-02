// Regras de tela das Ocorrências: ciclo da gorjeta (26→25), textos e filtro.
import type { CicloOcorrencias, Ocorrencia } from "../../../api/client";

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

export type Competencia = { ano: number; mes: number };

/** Competência do ciclo de um dia ISO: do dia 26 em diante já é o mês seguinte (igual ao backend). */
export function competenciaDoDia(iso: string): Competencia {
  const [a, m, d] = iso.split("-").map(Number);
  if (d < 26) return { ano: a, mes: m };
  return m === 12 ? { ano: a + 1, mes: 1 } : { ano: a, mes: m + 1 };
}

export function somarMeses(c: Competencia, n: number): Competencia {
  const total = c.ano * 12 + (c.mes - 1) + n;
  return { ano: Math.floor(total / 12), mes: (total % 12) + 1 };
}

export const nomeDaCompetencia = (c: Competencia) => `${MESES[c.mes - 1]} de ${c.ano}`;

export const diaBr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

export const PONTOS_MAXIMOS = 100;

/**
 * Lê os pontos digitados: aceita fração com vírgula ou ponto ("0,25", "1.5"), até 2 casas,
 * maior que zero e até 100 (os mesmos limites do backend). Fora disso devolve null.
 */
export function lerPontos(texto: string): number | null {
  const limpo = texto.trim().replace(",", ".");
  if (!/^\d*(\.\d{1,2})?$/.test(limpo) || limpo === "" || limpo === ".") return null;
  const n = Number(limpo);
  return n > 0 && n <= PONTOS_MAXIMOS ? n : null;
}

/** Pontos para o campo de texto, com vírgula. */
export const pontosParaCampo = (n: number) => String(n).replace(".", ",");

export const pontosTexto = (n: number) => `${n.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} ${Math.abs(n) === 1 ? "pt" : "pts"}`;

/** Lê "Competência" do endereço (?ciclo=2026-12); inválido ou ausente = ciclo de hoje. */
export function competenciaDoEndereco(valor: string | null, hoje: string): Competencia {
  const m = valor ? /^(\d{4})-(\d{2})$/.exec(valor) : null;
  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) return { ano: Number(m[1]), mes: Number(m[2]) };
  return competenciaDoDia(hoje);
}

export const competenciaParaEndereco = (c: Competencia) => `${c.ano}-${String(c.mes).padStart(2, "0")}`;

/** Data sugerida para uma nova ocorrência: hoje, se cair no ciclo; senão o último dia do ciclo (nunca futuro). */
export function dataSugerida(ciclo: CicloOcorrencias["ciclo"], hoje: string): string {
  if (hoje >= ciclo.inicio && hoje <= ciclo.fim) return hoje;
  return ciclo.fim < hoje ? ciclo.fim : hoje;
}

// ─── Ocorrência em R$ (cobrança errada dividida entre pessoas) ─────────────────

/** Lê um valor em R$ digitado ("280", "93,34", "1.234,50"): maior que zero, até 2 casas. Fora disso, null. */
export function lerValor(texto: string): number | null {
  let limpo = texto.trim().replace(/^R\$\s*/i, "");
  if (limpo.includes(",")) limpo = limpo.replace(/\./g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(limpo)) return null;
  const n = Number(limpo);
  return n > 0 && n <= 100_000 ? n : null;
}

/** Valor para o campo de texto, com vírgula e 2 casas. */
export const valorParaCampo = (n: number) => n.toFixed(2).replace(".", ",");

/** Partes iguais em centavos; a sobra vai para os primeiros (280 ÷ 3 = 93,34 + 93,33 + 93,33). Igual ao backend. */
export function dividirIgual(valorTotal: number, pessoas: number): number[] {
  if (pessoas <= 0) return [];
  const total = Math.round(valorTotal * 100);
  const base = Math.floor(total / pessoas);
  const sobra = total - base * pessoas;
  return Array.from({ length: pessoas }, (_, i) => (base + (i < sobra ? 1 : 0)) / 100);
}

export const somaEmCentavos = (valores: number[]) => valores.reduce((s, v) => s + Math.round(v * 100), 0);

export type LinhaPlacar = { employeeId: string; quantidade: number; pontos: number; cobrancas: number; reais: number };

/** Placar do ciclo: pontos (ocorrências) e R$ (cobranças não canceladas) por pessoa; mais pontos, depois mais R$, primeiro. */
export function placarDoCiclo(
  resumo: CicloOcorrencias["resumo"], cobrancas: ReadonlyArray<{ employeeId: string; valorTotal: number; status: string }>,
): LinhaPlacar[] {
  const mapa = new Map<string, LinhaPlacar>(resumo.map((r) => [r.employeeId, { ...r, cobrancas: 0, reais: 0 }]));
  for (const c of cobrancas) {
    if (c.status === "CANCELADA") continue;
    const atual = mapa.get(c.employeeId) ?? { employeeId: c.employeeId, quantidade: 0, pontos: 0, cobrancas: 0, reais: 0 };
    mapa.set(c.employeeId, { ...atual, cobrancas: atual.cobrancas + 1, reais: Math.round((atual.reais + c.valorTotal) * 100) / 100 });
  }
  return [...mapa.values()].sort((a, b) => b.pontos - a.pontos || b.reais - a.reais);
}

export type FiltroLista = { pessoa: string | null; mostrarCanceladas: boolean };

export function filtrarOcorrencias(lista: readonly Ocorrencia[], filtro: FiltroLista): Ocorrencia[] {
  return lista.filter((o) => (!filtro.pessoa || o.employeeId === filtro.pessoa) && (filtro.mostrarCanceladas || !o.canceladoEm));
}
