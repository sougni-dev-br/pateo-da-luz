// O funil: quantos eventos (e quanto) há em cada etapa. Tocar numa etapa filtra a lista.
import type { EventoDaLista } from "../../../api/reservationEvents";
import { ETAPAS_DO_EVENTO, type EtapaDoEvento } from "../../../api/reservations";
import { Money } from "../../../design-system";
import { ETAPA } from "./formato";

type Props = { eventos: EventoDaLista[]; comValores: boolean; etapa: EtapaDoEvento | ""; onEtapa: (etapa: EtapaDoEvento | "") => void };

const somaDe = (eventos: EventoDaLista[]) => eventos.reduce((soma, e) => soma + Math.round((e.total ?? 0) * 100), 0) / 100;

export function FunilComercial({ eventos, comValores, etapa, onEtapa }: Props) {
  const passos = [
    { chave: "" as const, rotulo: "Todos", daEtapa: eventos },
    ...ETAPAS_DO_EVENTO.map((e) => ({ chave: e, rotulo: ETAPA[e].rotulo, daEtapa: eventos.filter((x) => x.commercialStatus === e) })),
  ];
  return (
    <div className="ev-funil" role="group" aria-label="Funil comercial">
      {passos.map((p) => (
        <button key={p.chave || "todos"} type="button" className={`ev-passo ev-passo--${(p.chave || "todos").toLowerCase()}`}
          aria-pressed={etapa === p.chave} onClick={() => onEtapa(p.chave)}>
          <span className="ev-passo-nome">{p.rotulo}</span>
          <strong>{p.daEtapa.length}</strong>
          {comValores && p.chave !== "" && <small><Money value={somaDe(p.daEtapa)} /></small>}
        </button>
      ))}
    </div>
  );
}
