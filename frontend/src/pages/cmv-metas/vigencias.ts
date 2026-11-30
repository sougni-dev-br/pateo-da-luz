import type { MetaCmv } from "../../api/client";
import { DIVISOES } from "./divisoes";

export type SituacaoVigencia = "VALENDO" | "AGENDADA" | "ENCERRADA";

/** Meses seguidos com a mesma meta, o mesmo alerta e a mesma observação, vistos como uma coisa só. */
export type FaixaDeMeta = {
  ids: string[];
  /** aaaa-mm do primeiro mês. */
  inicio: string;
  /** aaaa-mm do último mês; null quando segue valendo sem fim. */
  fim: string | null;
  alvoPercentual: number;
  alertaPercentual: number;
  observacao: string | null;
  situacao: SituacaoVigencia;
};

export type MetasDoEscopo = {
  chave: string;
  nome: string;
  escopo: MetaCmv["escopo"];
  divisao: MetaCmv["divisao"];
  /** Mais recente primeiro. */
  faixas: FaixaDeMeta[];
};

const diaSeguinte = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

const situacao = (inicio: string, fim: string | null, mesAtual: string): SituacaoVigencia =>
  inicio > mesAtual ? "AGENDADA" : fim == null || fim >= mesAtual ? "VALENDO" : "ENCERRADA";

const nomeDoEscopo = (m: MetaCmv) => (m.escopo === "GERAL" ? "Geral" : m.divisaoNome ?? "Setor (antigo)");
const chaveDoEscopo = (m: MetaCmv) => (m.escopo === "GERAL" ? "GERAL" : m.escopo === "DIVISAO" ? `DIVISAO:${m.divisao}` : `SETOR:${m.id}`);
const ordemDoEscopo = (g: MetasDoEscopo) => {
  if (g.escopo === "GERAL") return -1;
  const i = DIVISOES.findIndex((d) => d.id === g.divisao);
  return i >= 0 ? i : DIVISOES.length;
};

/**
 * Junta as vigências de cada escopo em faixas: meses colados (o fim de uma na véspera do início da outra)
 * com os mesmos valores viram uma linha só. Cada faixa guarda os ids das vigências, para remover todas juntas.
 * `mesAtual` (aaaa-mm) decide o que está valendo, o que está agendado e o que já terminou.
 */
export function agruparVigencias(metas: MetaCmv[], mesAtual: string): MetasDoEscopo[] {
  const grupos = new Map<string, MetasDoEscopo & { itens: MetaCmv[] }>();
  for (const m of metas) {
    const chave = chaveDoEscopo(m);
    const g = grupos.get(chave) ?? { chave, nome: nomeDoEscopo(m), escopo: m.escopo, divisao: m.divisao, faixas: [], itens: [] };
    g.itens.push(m);
    grupos.set(chave, g);
  }
  const resultado: MetasDoEscopo[] = [];
  for (const { itens, ...g } of grupos.values()) {
    const ordenadas = [...itens].sort((a, b) => a.vigenciaInicio.localeCompare(b.vigenciaInicio));
    const faixas: Array<FaixaDeMeta & { fimDia: string | null }> = [];
    for (const m of ordenadas) {
      const ultima = faixas[faixas.length - 1];
      const colada = ultima?.fimDia != null && diaSeguinte(ultima.fimDia) === m.vigenciaInicio.slice(0, 10);
      // Mês futuro fica sozinho: alterar mexe numa vigência só, então a linha precisa ser uma só.
      const futura = m.vigenciaInicio.slice(0, 7) > mesAtual;
      const mesmosValores = ultima && ultima.alvoPercentual === m.alvoPercentual && ultima.alertaPercentual === m.alertaPercentual
        && (ultima.observacao ?? null) === (m.observacao ?? null);
      if (ultima && colada && mesmosValores && !futura) {
        faixas[faixas.length - 1] = { ...ultima, ids: [...ultima.ids, m.id], fimDia: m.vigenciaFim?.slice(0, 10) ?? null };
        continue;
      }
      faixas.push({
        ids: [m.id], inicio: m.vigenciaInicio.slice(0, 7), fim: null, fimDia: m.vigenciaFim?.slice(0, 10) ?? null,
        alvoPercentual: m.alvoPercentual, alertaPercentual: m.alertaPercentual, observacao: m.observacao ?? null, situacao: "VALENDO",
      });
    }
    const prontas = faixas.map(({ fimDia, ...f }) => {
      const fim = fimDia ? fimDia.slice(0, 7) : null;
      return { ...f, fim, situacao: situacao(f.inicio, fim, mesAtual) };
    });
    resultado.push({ ...g, faixas: prontas.reverse() });
  }
  return resultado.sort((a, b) => ordemDoEscopo(a) - ordemDoEscopo(b));
}

/** "07/2026" a partir de "2026-07". */
export const mesBarra = (mes: string) => mes.split("-").reverse().join("/");

/** Período da faixa em palavras: "desde 07/2026", "07/2026 a 10/2026", "só 11/2026", "a partir de 12/2026". */
export function descreverPeriodo(f: FaixaDeMeta): string {
  if (f.situacao === "AGENDADA") return f.fim ? `${mesBarra(f.inicio)} a ${mesBarra(f.fim)}` : `a partir de ${mesBarra(f.inicio)}`;
  if (f.fim == null) return `desde ${mesBarra(f.inicio)}`;
  if (f.fim === f.inicio) return `só ${mesBarra(f.inicio)}`;
  return `${mesBarra(f.inicio)} a ${mesBarra(f.fim)}`;
}
