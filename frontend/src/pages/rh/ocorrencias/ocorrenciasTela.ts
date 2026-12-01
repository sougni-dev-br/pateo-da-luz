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

export type FiltroLista = { pessoa: string | null; mostrarCanceladas: boolean };

export function filtrarOcorrencias(lista: readonly Ocorrencia[], filtro: FiltroLista): Ocorrencia[] {
  return lista.filter((o) => (!filtro.pessoa || o.employeeId === filtro.pessoa) && (filtro.mostrarCanceladas || !o.canceladoEm));
}
