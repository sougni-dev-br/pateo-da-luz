import { Bell } from "lucide-react";
import { useState } from "react";

import type { CalendarView } from "../../api/client";
import { Button } from "../../design-system";
import { ICONE_DA_GRAVIDADE, type AbrirAnotacao } from "./ConteudoDoDia";
import { diaEMes, horaNoDia, NOME_DA_GRAVIDADE } from "./logica";
import { MarcaDeQuemVe } from "./MarcaDeQuemVe";
import { alertasEmAberto, lembretesEmAberto } from "./visoes";

const A_VISTA = 3;

/** Com a lista recolhida, os conflitos não podem esconder todos os lembretes: o último lugar é de um, o urgente se houver. */
function recolhida<T>(alertas: T[], lembretes: T[], urgente: number) {
  if (alertas.length < A_VISTA || lembretes.length === 0) return [...alertas, ...lembretes].slice(0, A_VISTA);
  return [...alertas.slice(0, A_VISTA - 1), lembretes[Math.max(urgente, 0)]];
}

type Props = { visao: CalendarView; aoAbrirDia: (data: string) => void; aoAbrirAnotacao: AbrirAnotacao };

/** Conflitos do período carregado e lembretes próximos, de hoje em diante. Só sinaliza: nada é alterado nos módulos. */
export function Atencao({ visao, aoAbrirDia, aoAbrirAnotacao }: Props) {
  const [todos, setTodos] = useState(false);
  const alertas = alertasEmAberto(visao).map((a, i) => {
    const Icone = ICONE_DA_GRAVIDADE[a.gravidade];
    return (
      <li key={`${a.data}-${a.tipo}-${i}`}>
        <button type="button" className={`cal-alerta cal-alerta-${a.gravidade} cal-alerta-botao`} onClick={() => aoAbrirDia(a.data)}>
          <Icone size={16} aria-hidden />
          <span><strong className="cal-gravidade">{NOME_DA_GRAVIDADE[a.gravidade]}</strong> · {diaEMes(a.data)}: {a.mensagem}</span>
        </button>
      </li>
    );
  });
  // Só o que está carregado: no fim do mês, os primeiros dias do seguinte entram quando o mês virar.
  const proximos = lembretesEmAberto(visao);
  const lembretes = proximos.map(({ item, data }) => {
    // "anotacoes:<id>:<dia em que a ocorrência começa>"
    const [, id, ocorrencia] = item.id.split(":");
    const hora = horaNoDia(item, data).texto;
    return (
      <li key={item.id}>
        <button type="button" className={`cal-alerta cal-alerta-${item.prioridade === "URGENTE" ? "atencao" : "info"} cal-alerta-botao`} onClick={() => aoAbrirAnotacao(id, ocorrencia)}>
          <Bell size={16} aria-hidden />
          <span>
            <strong>{item.prioridade === "URGENTE" ? "Urgente" : "Lembrete"}</strong> · {diaEMes(data)}{hora ? `, ${hora}` : ""}: {item.titulo}
            {item.visibilidade && <> · <MarcaDeQuemVe tipo={item.visibilidade} /></>}
          </span>
        </button>
      </li>
    );
  });
  const linhas = [...alertas, ...lembretes];
  const aVista = recolhida(alertas, lembretes, proximos.findIndex((l) => l.item.prioridade === "URGENTE"));
  if (linhas.length === 0) return null;
  return (
    <section className="cal-atencao" aria-label="Atenção">
      <h2 className="cal-turno">Atenção</h2>
      <ul className="cal-fichas">{todos ? linhas : aVista}</ul>
      {linhas.length > A_VISTA && (
        <Button variant="secondary" size="sm" className="cal-anteriores" aria-expanded={todos} onClick={() => setTodos((v) => !v)}>
          {todos ? "Mostrar menos" : `Ver todos (${linhas.length})`}
        </Button>
      )}
    </section>
  );
}
