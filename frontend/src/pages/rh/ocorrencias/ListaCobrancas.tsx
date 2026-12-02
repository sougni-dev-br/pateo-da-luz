// Ocorrências em R$ do ciclo: cada parte com o já descontado e o saldo. Corrigir e cancelar
// ficam em Apuração de gorjeta → Vales → Cobranças erradas (permissões da gorjeta).
import type { TipCobranca } from "../../../api/client";
import { StatusBadge, useFormatCurrency } from "../../../design-system";
import { diaBr } from "./ocorrenciasTela";

const SITUACAO = {
  ABERTA: { tom: "warning", texto: "Descontando" },
  QUITADA: { tom: "success", texto: "Quitada" },
  CANCELADA: { tom: "neutral", texto: "Cancelada" },
} as const;

export function ListaCobrancas({ cobrancas }: { cobrancas: TipCobranca[] }) {
  const moeda = useFormatCurrency();
  return (
    <ul className="oc-lista">
      {cobrancas.map((c) => {
        const cancelada = c.status === "CANCELADA";
        const situacao = SITUACAO[c.status];
        return (
          <li key={c.id} className={`oc-item oc-item--reais${cancelada ? " oc-item--cancelada" : ""}`}>
            <div className="oc-item-pontos">
              <span aria-hidden="true">{cancelada ? "—" : `−${moeda(c.valorTotal)}`}</span>
              <span className="oc-sr">{cancelada ? "Cancelada, não desconta" : `Desconta ${moeda(c.valorTotal)} da gorjeta`}</span>
            </div>
            <div className="oc-item-corpo">
              <p className="oc-item-titulo">
                <strong>{c.nome}</strong>
                <span className="oc-chip">Cobrança errada{c.referencia ? ` · ${c.referencia}` : ""}</span>
                <span className="oc-sub">{diaBr(c.ocorrenciaEm)}</span>
                <StatusBadge tone={situacao.tom}>{situacao.texto}</StatusBadge>
              </p>
              <p className="oc-item-texto">{c.descricao}</p>
              <p className="oc-sub">
                {cancelada
                  ? `Cancelada por ${c.canceladoPor ?? "—"}: ${c.motivoCancelamento ?? ""}`
                  : `Já descontado ${moeda(c.jaDescontado)} · falta ${moeda(c.saldo)}${c.perdoado > 0 ? ` · perdoado ${moeda(c.perdoado)}` : ""}`}
                {` · lançada por ${c.lancadoPor ?? "—"}`}
              </p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
