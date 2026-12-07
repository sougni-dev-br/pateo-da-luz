import { STATUS_DA_RESERVA, TURNOS, type TipoDeReserva } from "../../api/reservations";
import { Select } from "../../design-system";
import { ROTULO_DA_VISAO, ROTULO_DO_TURNO, SITUACAO, VISOES, type FiltrosDaTela } from "./formato";

type Props = { filtros: FiltrosDaTela; tipos: TipoDeReserva[]; onMudar: (parte: Partial<FiltrosDaTela>) => void };

export function FiltrosDaAgenda({ filtros, tipos, onMudar }: Props) {
  const com = (todos: string, opcoes: Array<{ value: string; label: string }>) => [{ value: "", label: todos }, ...opcoes];
  const opcoesDeTipo = tipos.map((t) => ({ value: t.id, label: t.name }));
  // Filtro por um tipo que saiu da lista: sem esta opção o campo diria "Todos" com a lista filtrada.
  if (filtros.tipo && !tipos.some((t) => t.id === filtros.tipo)) {
    opcoesDeTipo.push({ value: filtros.tipo, label: tipos.length ? "Tipo desativado" : "Carregando…" });
  }
  return (
    <div className="rs-controles">
      <div className="rs-visoes" role="group" aria-label="Visão da agenda">
        {VISOES.map((v) => (
          <button key={v} type="button" aria-pressed={filtros.visao === v} onClick={() => onMudar({ visao: v })}>{ROTULO_DA_VISAO[v]}</button>
        ))}
      </div>
      <div className="rs-filtros">
        <Select label="Turno" value={filtros.turno} onChange={(e) => onMudar({ turno: e.target.value as FiltrosDaTela["turno"] })}
          options={com("Todos", TURNOS.map((t) => ({ value: t, label: ROTULO_DO_TURNO[t] })))} />
        <Select label="Tipo" value={filtros.tipo} onChange={(e) => onMudar({ tipo: e.target.value })} options={com("Todos", opcoesDeTipo)} />
        <Select label="Situação" value={filtros.status} onChange={(e) => onMudar({ status: e.target.value as FiltrosDaTela["status"] })}
          options={com("Todas", STATUS_DA_RESERVA.map((s) => ({ value: s, label: SITUACAO[s].rotulo })))} />
      </div>
    </div>
  );
}
