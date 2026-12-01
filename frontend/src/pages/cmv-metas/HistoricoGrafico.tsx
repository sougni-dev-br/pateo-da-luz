import { useLayoutEffect, useRef } from "react";
import type { HistoricoMetaCmv } from "../../api/client";

const pct = (v: number) => `${v.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
const pctInteiro = (v: number) => `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
const mesCurto = (mes: string) => {
  const [a, m] = mes.split("-").map(Number);
  const nome = new Date(Date.UTC(a, m - 1, 1)).toLocaleDateString("pt-BR", { month: "short", timeZone: "UTC" }).replace(".", "");
  return `${nome}/${String(a).slice(2)}`;
};

const SITUACAO: Record<HistoricoMetaCmv["status"], string> = { VERDE: "dentro da meta", AMARELO: "em alerta", VERMELHO: "acima da meta", SEM_DADOS: "sem dados" };

/** Escala do eixo: passo redondo com 4 a 6 marcas e o topo arredondado para cima, com folga para o número em cima da coluna. */
export function escalaDoHistorico(historico: HistoricoMetaCmv[]): { topo: number; marcas: number[] } {
  const maior = Math.max(...historico.flatMap((h) => [h.realizadoPercentual ?? 0, h.alvoPercentual ?? 0]), 1);
  const alvo = maior * 1.15;
  // Passo "redondo" que dê no máximo 5 intervalos: 10, 20, 25, 50, 100, 200, 250, 500…
  const passos = [1, 2, 2.5, 5].flatMap((b) => [10, 100, 1000].map((e) => b * e)).sort((a, b) => a - b);
  const passo = passos.find((p) => alvo / p <= 5) ?? Math.ceil(alvo / 5);
  const topo = Math.ceil(alvo / passo) * passo;
  const marcas: number[] = [];
  for (let v = 0; v <= topo; v += passo) marcas.push(v);
  return { topo, marcas };
}

/**
 * Realizado de cada mês em colunas, numa escala com linhas de referência. A meta de cada mês é um traço
 * e vai escrita embaixo do mês: ela pode mudar de um mês para outro. A cor é o semáforo, em tom suave
 * com a borda de cima forte, e a situação vai escrita para quem não vê a cor.
 */
export function HistoricoGrafico({ historico }: { historico: HistoricoMetaCmv[] }) {
  const { topo, marcas } = escalaDoHistorico(historico);
  const altura = (v: number) => `${(v / topo) * 100}%`;
  // Uma coluna por mês (6 no histórico do mês; até 24 no período). Com muitos meses a coluna fica estreita:
  // some a linha de apoio e, acima de 13, o número em cima da coluna (a tabela traz os valores).
  const n = historico.length;
  const densidade = n > 13 ? " mt-hist--muito-denso" : n > 8 ? " mt-hist--denso" : "";
  // Quando não cabe e rola de lado, abre mostrando os meses mais recentes (o fim do período).
  const rolagem = useRef<HTMLDivElement>(null);
  const ultimoMes = historico[n - 1]?.mes;
  useLayoutEffect(() => {
    const r = rolagem.current;
    if (r) r.scrollLeft = r.scrollWidth;
  }, [n, ultimoMes]);
  return (
    <div className="mt-hist-quadro">
      <div className="mt-hist-eixo" aria-hidden>
        {marcas.map((m) => <span key={m} style={{ bottom: altura(m) }}>{pctInteiro(m)}</span>)}
      </div>
      <div
        className="mt-hist-rolagem"
        ref={rolagem}
        {...(densidade ? { tabIndex: 0, role: "region", "aria-label": "Gráfico mês a mês; role para os lados para ver os outros meses" } : {})}
      >
      <ol className={`mt-hist${densidade}`} style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))`, ["--mt-hist-n" as string]: n }} aria-label="Realizado de CMV por mês, com a meta de cada mês">
        {historico.map((h) => (
          <li key={h.mes} className="mt-hist-mes">
            <div className="mt-hist-area">
              {marcas.slice(1).map((m) => <span key={m} className="mt-hist-grade" style={{ bottom: altura(m) }} aria-hidden />)}
              {h.realizadoPercentual != null && (
                <span className={`mt-hist-coluna mt-${h.status.toLowerCase()}`} style={{ height: altura(h.realizadoPercentual) }}>
                  <span className="mt-hist-valor">{pct(h.realizadoPercentual)}</span>
                </span>
              )}
              {h.alvoPercentual != null && (
                <span className="mt-hist-meta" style={{ bottom: altura(h.alvoPercentual) }} title={`Meta ${pct(h.alvoPercentual)}`} aria-hidden />
              )}
            </div>
            <span className="mt-hist-rotulo">{mesCurto(h.mes)}</span>
            <span className="mt-hist-alvo" aria-hidden>{h.alvoPercentual != null ? `meta ${pctInteiro(h.alvoPercentual)}` : "sem meta"}</span>
            <span className="mt-sub" aria-hidden>{h.realizadoPercentual == null ? "sem dados" : h.base === "CMV_REAL" ? "CMV real" : "compras"}</span>
            <span className="mt-sr">
              {h.realizadoPercentual == null ? "sem dados" : `${h.base === "CMV_REAL" ? "CMV real" : "compras"}`}
              {h.alvoPercentual != null ? `, meta ${pct(h.alvoPercentual)}, ${SITUACAO[h.status]}` : ", sem meta"}
            </span>
          </li>
        ))}
      </ol>
      </div>
    </div>
  );
}
