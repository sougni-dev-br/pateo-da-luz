import type { LinhaPainelMetaCmv, StatusMetaCmv } from "../../api/client";
import { StatusBadge } from "../../design-system";
import type { StatusTone } from "../../design-system";

export const pct = (v: number | null | undefined) =>
  v == null ? "—" : `${v.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 2 })}%`;

export const dataCurta = (iso: string) => iso.split("-").reverse().join("/");

/**
 * Quanto custou além da meta, em R$: (realizado − meta) × faturamento. Positivo = gasto acima da meta.
 * Mesma conta do backend (desvioEmReais), para o mês e as divisões, que já vêm com os três números.
 */
export function desvioEmReais(realizado: number | null, alvo: number | null | undefined, faturamento: number): number | null {
  if (realizado == null || alvo == null || !(faturamento > 0)) return null;
  return ((realizado - alvo) / 100) * faturamento;
}

/** Rótulo do desvio: "Além da meta" (gastou a mais) ou "Abaixo da meta" (sobrou). */
export const rotuloDoDesvio = (desvio: number) => (desvio > 0 ? "Além da meta" : "Abaixo da meta");

const ROTULO: Record<Exclude<StatusMetaCmv, "SEM_DADOS">, string> = { VERDE: "Dentro da meta", AMARELO: "Em alerta", VERMELHO: "Acima da meta" };
/** A situação em palavras (tela, folha impressa e leitor de tela dizem a mesma coisa). */
export const textoDaSituacao = (status: StatusMetaCmv, temMeta: boolean) =>
  status === "SEM_DADOS" ? (temMeta ? "Sem faturamento no mês" : "Sem meta") : ROTULO[status];

const TOM: Record<StatusMetaCmv, StatusTone> = { VERDE: "success", AMARELO: "warning", VERMELHO: "danger", SEM_DADOS: "neutral" };

/** SEM_DADOS tem duas causas, e o texto diz qual: sem meta cadastrada, ou meta sem faturamento para comparar. */
export function Selo({ status, temMeta }: { status: StatusMetaCmv; temMeta: boolean }) {
  return <StatusBadge tone={TOM[status]}>{textoDaSituacao(status, temMeta)}</StatusBadge>;
}

/**
 * Realizado contra a meta numa barra. A escala vai até 120% da meta, para o estouro continuar visível;
 * as duas marcas (alerta e meta) ganham legenda escrita embaixo, porque a marca sozinha não diz qual é qual.
 */
export function Barra({ linha, legenda = true }: { linha: Pick<LinhaPainelMetaCmv, "realizadoPercentual" | "status"> & { meta: { alvoPercentual: number; alertaPercentual: number } | null }; legenda?: boolean }) {
  if (!linha.meta || linha.realizadoPercentual == null) return null;
  const { alvoPercentual, alertaPercentual } = linha.meta;
  const escala = alvoPercentual * 1.2;
  const largura = Math.min(100, (linha.realizadoPercentual / escala) * 100);
  return (
    <div className="mt-barra-bloco">
      <div className="mt-barra" role="img" aria-label={`Realizado ${pct(linha.realizadoPercentual)}; alerta em ${pct(alertaPercentual)}; meta ${pct(alvoPercentual)}`}>
        <div className={`mt-barra-cheia mt-${linha.status.toLowerCase()}`} style={{ width: `${largura}%` }} />
        <span className="mt-barra-marca" style={{ left: `${(alertaPercentual / escala) * 100}%` }} />
        <span className="mt-barra-marca mt-barra-meta" style={{ left: `${(alvoPercentual / escala) * 100}%` }} />
      </div>
      {legenda && (
        <p className="mt-barra-legenda" aria-hidden>
          <span className="mt-barra-chave mt-barra-chave--alerta">alerta {pct(alertaPercentual)}</span>
          <span className="mt-barra-chave mt-barra-chave--meta">meta {pct(alvoPercentual)}</span>
        </p>
      )}
    </div>
  );
}

/** Bloco cinza no formato do conteúdo que ainda vai chegar (sem "Carregando…" solto e sem a página pular). */
export function Esqueleto({ altura, largura, className }: { altura: number; largura?: string; className?: string }) {
  return <div className={["mt-esqueleto", className].filter(Boolean).join(" ")} style={{ height: altura, width: largura }} aria-hidden />;
}

/** Por que um comparativo não serve para comparar (dados faltando no ERP); null se serve. */
export function motivoIncompleto(r: { poucasNotas?: { meses: Array<{ mes: string; notas: number }>; semBase?: boolean }; mesesSemFaturamento?: number }): string | null {
  // Sem um mês normal para comparar, não dá para saber se as notas estão lançadas: não é tratado como completo.
  if (r.poucasNotas?.semBase) return "Não dá para conferir se as compras estão lançadas (sem um mês normal de referência)";
  const partes: string[] = [];
  const poucas = r.poucasNotas?.meses.length ?? 0;
  if (poucas > 0) partes.push(`${poucas} ${poucas === 1 ? "mês" : "meses"} com poucas notas lançadas`);
  if (r.mesesSemFaturamento) partes.push(`${r.mesesSemFaturamento} sem faturamento`);
  return partes.length > 0 ? `Incompleto no ERP: ${partes.join(" e ")}` : null;
}
