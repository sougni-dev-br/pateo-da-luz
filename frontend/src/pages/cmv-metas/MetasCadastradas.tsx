import { Pencil, Trash2 } from "lucide-react";
import type { ListaMetasCmv } from "../../api/client";
import { EmptyState, IconButton } from "../../design-system";
import { Esqueleto, pct } from "./compartilhado";
import { agruparVigencias, descreverPeriodo, type FaixaDeMeta, type MetasDoEscopo } from "./vigencias";

type Props = {
  cadastro: ListaMetasCmv | null;
  carregando: boolean;
  /** aaaa-mm de hoje: decide o que está valendo, agendado ou encerrado. */
  mesAtual: string;
  podeAlterar: boolean;
  podeRemover: boolean;
  onAlterar: (grupo: MetasDoEscopo, faixa: FaixaDeMeta) => void;
  onRemover: (grupo: MetasDoEscopo, faixa: FaixaDeMeta) => void;
};

const SELO: Record<FaixaDeMeta["situacao"], string | null> = { VALENDO: "Valendo", AGENDADA: "Agendada", ENCERRADA: null };

function LinhaDaFaixa({ grupo, faixa, podeAlterar, podeRemover, onAlterar, onRemover }: {
  grupo: MetasDoEscopo; faixa: FaixaDeMeta; podeAlterar: boolean; podeRemover: boolean;
  onAlterar: Props["onAlterar"]; onRemover: Props["onRemover"];
}) {
  const selo = SELO[faixa.situacao];
  const periodo = descreverPeriodo(faixa);
  // Setor antigo não tem divisão: dá para remover, mas não para recriar com outro valor.
  const alteravel = podeAlterar && faixa.situacao !== "ENCERRADA" && grupo.escopo !== "SETOR";
  return (
    <li className={`mt-faixa mt-faixa--${faixa.situacao.toLowerCase()}`}>
      <span className="mt-faixa-valores">
        <strong>{pct(faixa.alvoPercentual)}</strong>
        <span className="mt-sub">alerta {pct(faixa.alertaPercentual)}</span>
      </span>
      <span className="mt-faixa-periodo">
        {selo && <span className="mt-faixa-selo">{selo}</span>}
        {periodo}
        {faixa.ids.length > 1 && <span className="mt-sub"> · {faixa.ids.length} meses cadastrados</span>}
      </span>
      {faixa.observacao && <span className="mt-faixa-obs">{faixa.observacao}</span>}
      <span className="mt-faixa-acoes">
        {alteravel && (
          <IconButton size="sm" icon={<Pencil size={15} aria-hidden />} label={`Alterar a meta ${grupo.escopo === "GERAL" ? "geral" : `de ${grupo.nome}`} (${periodo})`} onClick={() => onAlterar(grupo, faixa)} />
        )}
        {podeRemover && (
          <IconButton size="sm" variant="danger" icon={<Trash2 size={15} aria-hidden />} label={`Remover a meta ${grupo.escopo === "GERAL" ? "geral" : `de ${grupo.nome}`} (${periodo})`} onClick={() => onRemover(grupo, faixa)} />
        )}
      </span>
    </li>
  );
}

/**
 * Metas por escopo (Geral, depois cada divisão). Meses seguidos com a mesma meta aparecem como uma linha;
 * a que vale hoje (e a agendada) fica à vista, e as que já terminaram ficam recolhidas.
 */
export function MetasCadastradas({ cadastro, carregando, mesAtual, podeAlterar, podeRemover, onAlterar, onRemover }: Props) {
  if (!cadastro) {
    return carregando ? <div className="mt-esqueleto-lista" aria-hidden>{[0, 1, 2].map((i) => <Esqueleto key={i} altura={44} />)}</div> : null;
  }
  if (cadastro.metas.length === 0) {
    return <EmptyState title="Nenhuma meta cadastrada" description="Crie a meta geral do restaurante para o painel começar a classificar os meses." />;
  }
  const grupos = agruparVigencias(cadastro.metas, mesAtual);
  const props = { podeAlterar, podeRemover, onAlterar, onRemover };
  return (
    <ul className="mt-metas">
      {grupos.map((g) => {
        // A que vale hoje vem primeiro; as agendadas, depois.
        const atuais = [...g.faixas.filter((f) => f.situacao === "VALENDO"), ...g.faixas.filter((f) => f.situacao === "AGENDADA")];
        const antigas = g.faixas.filter((f) => f.situacao === "ENCERRADA");
        return (
          <li key={g.chave} className="mt-metas-grupo">
            <h4 className={g.divisao ? `mt-metas-nome mt-div--${g.divisao.toLowerCase()}` : "mt-metas-nome"}>{g.nome}</h4>
            {atuais.length > 0
              ? <ul className="mt-faixas">{atuais.map((f) => <LinhaDaFaixa key={f.ids[0]} grupo={g} faixa={f} {...props} />)}</ul>
              : <p className="mt-sub">Sem meta valendo hoje.</p>}
            {antigas.length > 0 && (
              <details className="mt-metas-antigas">
                <summary>Anteriores ({antigas.length})</summary>
                <ul className="mt-faixas">{antigas.map((f) => <LinhaDaFaixa key={f.ids[0]} grupo={g} faixa={f} {...props} />)}</ul>
              </details>
            )}
          </li>
        );
      })}
    </ul>
  );
}
