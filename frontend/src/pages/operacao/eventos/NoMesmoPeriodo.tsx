import type { EventOnPeriod } from "../../../api/client";
import { intervalo, type Rascunho } from "./lancamento";

type Props = {
  rascunhos: Rascunho[];
  /** Cada item é um evento já lançado nos mesmos dias, ou o grupo inteiro de uma coligação. */
  grupos: EventOnPeriod[][];
  juntarCom: string[];
  podeJuntar: boolean;
  onMarcarNovo: (chave: number, junto: boolean) => void;
  onMarcarGrupo: (ids: string[], junto: boolean) => void;
};

// Quem cai nos mesmos dias. Cair junto não é ser feito junto: a coligação é marcada à mão.
export function NoMesmoPeriodo({ rascunhos, grupos, juntarCom, podeJuntar, onMarcarNovo, onMarcarGrupo }: Props) {
  const varios = rascunhos.length > 1;
  if (!varios && grupos.length === 0) return null;
  const repetidos = grupos.flat().filter((e) => rascunhos.some((r) => r.serie === e.seriesId));

  return (
    <fieldset className="evt-periodo">
      <legend>Algum é feito junto (coligação)?</legend>
      <p className="evt-base">
        Marque só os que são um evento conjunto. Sem marcar, ficam como eventos separados que caem nos mesmos dias.
      </p>

      {repetidos.map((e) => (
        <p key={e.editionId} className="evt-aviso" role="alert">
          {e.seriesName} já está lançado em {intervalo(e.dates)}. Confira para não lançar duas vezes.
        </p>
      ))}

      {varios && rascunhos.map((r, i) => (
        <label key={r.chave} className="evt-marcar">
          <input type="checkbox" checked={r.junto} onChange={(e) => onMarcarNovo(r.chave, e.target.checked)} />
          <span><strong>{r.titulo.trim() || `Evento ${i + 1}`}</strong> <small>lançando agora</small></span>
        </label>
      ))}

      {grupos.map((grupo) => {
        const ids = grupo.map((e) => e.editionId);
        const datas = [...new Set(grupo.flatMap((e) => e.dates))].sort();
        const nome = grupo.map((e) => e.seriesName).join(" + ");
        const detalhe = `${intervalo(datas)} · já lançado${grupo.length > 1 ? " em coligação" : ""}`;
        return podeJuntar ? (
          <label key={ids[0]} className="evt-marcar">
            <input type="checkbox" checked={ids.every((id) => juntarCom.includes(id))} onChange={(e) => onMarcarGrupo(ids, e.target.checked)} />
            <span><strong>{nome}</strong> <small>{detalhe}</small></span>
          </label>
        ) : (
          <p key={ids[0]} className="evt-marcar"><span><strong>{nome}</strong> <small>{detalhe}</small></span></p>
        );
      })}
    </fieldset>
  );
}
