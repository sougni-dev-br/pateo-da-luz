// Regras da tela do Radar de insumos que não dependem do React: filtro, rótulos e leitura do fator.
import type { LinhaDoRadar, SituacaoDoPreco } from "../../../api/client";

export type FiltroDoRadar = { situacao: SituacaoDoPreco | "TODOS"; categoria: string; busca: string };
export const FILTRO_INICIAL: FiltroDoRadar = { situacao: "TODOS", categoria: "", busca: "" };

const semAcento = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function filtrarRadar(linhas: LinhaDoRadar[], filtro: FiltroDoRadar): LinhaDoRadar[] {
  const busca = semAcento(filtro.busca.trim());
  return linhas.filter((l) =>
    (filtro.situacao === "TODOS" || l.situacao === filtro.situacao) &&
    (!filtro.categoria || l.category === filtro.categoria) &&
    (!busca || semAcento(l.name).includes(busca)));
}

export function resumirRadar(linhas: LinhaDoRadar[]) {
  const soma = (situacao: SituacaoDoPreco) => linhas.filter((l) => l.situacao === situacao).reduce((s, l) => s + l.impacto, 0);
  return {
    subiram: linhas.filter((l) => l.situacao === "SUBIU").length,
    cairam: linhas.filter((l) => l.situacao === "CAIU").length,
    // Quanto a alta custou e quanto a queda poupou nos últimos 30 dias, só dos insumos que mudaram de faixa.
    custoDaAlta: soma("SUBIU"),
    ganhoDaQueda: -soma("CAIU"),
  };
}

export function categoriasDoRadar(linhas: LinhaDoRadar[]): string[] {
  return [...new Set(linhas.map((l) => l.category).filter((c): c is string => !!c))].sort((a, b) => a.localeCompare(b, "pt-BR"));
}

/** "1,1" ou "1.1" → 1,1; vazio ou fora de 0,2–5 → null (a tela não pergunta ao servidor). */
export function lerFator(texto: string): number | null {
  const n = Number(texto.trim().replace(",", "."));
  return Number.isFinite(n) && n >= 0.2 && n <= 5 ? n : null;
}

export const pct = (v: number) => `${v > 0 ? "+" : ""}${Math.round(v * 100)}%`;

/** 0,46 → "46% mais barato"; −0,12 → "12% mais caro"; 0 → "mesmo preço". */
export function rotuloDaEconomia(economia: number): string {
  const pontos = Math.round(Math.abs(economia) * 100);
  if (pontos === 0) return "mesmo preço";
  return economia > 0 ? `${pontos}% mais barato` : `${pontos}% mais caro`;
}
