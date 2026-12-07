import { useState } from "react";

import type { CalendarArea, CalendarCategory, CalendarPriority, CalendarRecurrence, CalendarShift } from "../../../api/client";
import { Select, Switch, TextField, Textarea } from "../../../design-system";
import { TURNOS } from "../logica";
import type { Erros, Formulario } from "./formulario";
import { QuemVe, type QuemVeProps } from "./QuemVe";

const PRIORIDADES = [{ value: "NORMAL", label: "Normal" }, { value: "IMPORTANTE", label: "Importante" }, { value: "URGENTE", label: "Urgente" }];
const REPETICOES = [{ value: "NENHUMA", label: "Não repete" }, { value: "SEMANAL", label: "Toda semana" }, { value: "MENSAL", label: "Todo mês" }, { value: "ANUAL", label: "Todo ano" }];
const SEMANA = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];

type Props = {
  valor: Formulario; erros: Erros; categorias: CalendarCategory[]; ambientes: CalendarArea[]; completo: boolean; aoMudar: (novo: Formulario) => void;
  quemVe: Pick<QuemVeProps, "opcoes" | "podeMudar" | "podeEscolher" | "euId" | "atuais">;
};

const bloqueia = (categorias: CalendarCategory[], id: string) => categorias.find((c) => c.id === id)?.effect === "BLOQUEIO_AMBIENTE";

export function CamposDaAnotacao({ valor, erros, categorias, ambientes, completo, aoMudar, quemVe }: Props) {
  const [aberto, setAberto] = useState(completo);
  const mudar = (campos: Partial<Formulario>) => aoMudar({ ...valor, ...campos });
  const restrita = valor.visibility !== "PUBLICA";
  // Ninguém fecha o dia sem os outros verem o motivo: o servidor recusaria.
  const permitidas = restrita ? categorias.filter((c) => c.effect === "NENHUM") : categorias;
  const mudarQuemVe = (visibility: Formulario["visibility"]) => {
    const perdeCategoria = visibility !== "PUBLICA" && categorias.some((c) => c.id === valor.categoryId && c.effect !== "NENHUM");
    mudar({ visibility, ...(perdeCategoria ? { categoryId: "" } : {}) });
  };
  return (
    <>
      <TextField label="Título" value={valor.title} maxLength={160} error={erros.title} onChange={(e) => mudar({ title: e.target.value })} />
      <div className="cal-linha">
        <Select label="Categoria" placeholder="Escolha…" value={valor.categoryId} error={erros.categoryId}
          options={permitidas.map((c) => ({ value: c.id, label: c.name }))}
          // Numa categoria sem bloqueio o campo some: o ambiente não pode seguir escondido.
          onChange={(e) => mudar({ categoryId: e.target.value, ...(bloqueia(categorias, e.target.value) ? {} : { areaId: null }) })} />
        <TextField label="Data" type="date" value={valor.startDate} error={erros.startDate}
          // O fim acompanha o início enquanto a anotação for de um dia só.
          onChange={(e) => mudar({ startDate: e.target.value, ...(valor.endDate === valor.startDate ? { endDate: e.target.value } : {}) })} />
      </div>
      {bloqueia(categorias, valor.categoryId) && <Ambiente ambientes={ambientes} escolhido={valor.areaId} mudar={mudar} />}
      {permitidas.length < categorias.length && <p className="cal-nota">Categorias que fecham o dia ou bloqueiam ambiente só valem em anotação pública.</p>}
      <QuemVe {...quemVe} valor={valor} erro={erros.destinatarios} aoMudarTipo={mudarQuemVe} aoMudar={mudar} />
      {!aberto && <button type="button" className="cal-mais-opcoes" onClick={() => setAberto(true)}>Mais opções</button>}
      {aberto && <Opcoes valor={valor} erros={erros} mudar={mudar} />}
    </>
  );
}

function Ambiente({ ambientes, escolhido, mudar }: { ambientes: CalendarArea[]; escolhido: string | null; mudar: (campos: Partial<Formulario>) => void }) {
  // Um ambiente desativado só continua na lista se a anotação já era dele.
  const visiveis = ambientes.filter((a) => a.isActive || a.id === escolhido);
  return (
    <Select label="Ambiente" value={escolhido ?? ""}
      hint={visiveis.length ? "Sem ambiente, o Calendário não acusa reservas no lugar bloqueado." : "Nenhum ambiente cadastrado nas Reservas."}
      options={[{ value: "", label: "Nenhum ambiente" }, ...visiveis.map((a) => ({ value: a.id, label: a.isActive ? a.name : `${a.name} (desativado)` }))]}
      onChange={(e) => mudar({ areaId: e.target.value || null })} />
  );
}

function Opcoes({ valor, erros, mudar }: { valor: Formulario; erros: Erros; mudar: (campos: Partial<Formulario>) => void }) {
  const alternarDia = (d: number) => mudar({ weekdays: valor.weekdays.includes(d) ? valor.weekdays.filter((x) => x !== d) : [...valor.weekdays, d].sort() });
  return (
    <>
      <label className="cal-chave"><Switch checked={valor.allDay} label="Dia inteiro" onChange={(allDay) => mudar({ allDay })} /> Dia inteiro</label>
      {!valor.allDay && (
        <div className="cal-linha">
          <TextField label="Começa às" type="time" value={valor.startTime} error={erros.startTime} onChange={(e) => mudar({ startTime: e.target.value })} />
          <TextField label="Termina às" type="time" value={valor.endTime} onChange={(e) => mudar({ endTime: e.target.value })} />
        </div>
      )}
      <div className="cal-linha">
        <TextField label="Data final" type="date" value={valor.endDate} min={valor.startDate} error={erros.endDate} onChange={(e) => mudar({ endDate: e.target.value })} />
        <Select label="Turno" value={valor.shift} options={TURNOS.map((t) => ({ value: t.turno, label: t.nome }))} onChange={(e) => mudar({ shift: e.target.value as CalendarShift })} />
      </div>
      <div className="cal-linha">
        <Select label="Prioridade" value={valor.priority} options={PRIORIDADES} onChange={(e) => mudar({ priority: e.target.value as CalendarPriority })} />
        <Select label="Repete" value={valor.recurrence} options={REPETICOES} onChange={(e) => mudar({ recurrence: e.target.value as CalendarRecurrence })} />
      </div>
      {valor.recurrence === "SEMANAL" && (
        <fieldset className="cal-dias-semana">
          <legend>Dias da semana (sem marcar, vale o dia da data)</legend>
          {SEMANA.map((nome, d) => (
            <button key={nome} type="button" className="cal-chip" aria-label={nome} aria-pressed={valor.weekdays.includes(d)} onClick={() => alternarDia(d)}>{nome.slice(0, 3)}</button>
          ))}
        </fieldset>
      )}
      {valor.recurrence !== "NENHUMA" && (
        <TextField label="Repetir até" type="date" value={valor.recurrenceUntil} min={valor.startDate} hint="Em branco, repete sem fim." onChange={(e) => mudar({ recurrenceUntil: e.target.value })} />
      )}
      <Textarea label="Descrição" value={valor.description} maxLength={4000} onChange={(e) => mudar({ description: e.target.value })} />
      {valor.visibility === "PUBLICA" && (
        <label className="cal-chave"><Switch checked={valor.showOnBoard} label="Mostrar no Modo Lousa" onChange={(showOnBoard) => mudar({ showOnBoard })} /> Mostrar no Modo Lousa (TV)</label>
      )}
    </>
  );
}
