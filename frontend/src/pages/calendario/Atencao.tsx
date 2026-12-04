import { useState } from "react";

import type { CalendarView } from "../../api/client";
import { Button } from "../../design-system";
import { ICONE_DA_GRAVIDADE } from "./ConteudoDoDia";
import { diaEMes, NOME_DA_GRAVIDADE } from "./logica";
import { alertasEmAberto } from "./visoes";

const A_VISTA = 3;

/** Conflitos e prazos do período carregado, de hoje em diante. Só sinaliza: nada é alterado nos módulos. */
export function Atencao({ visao, aoAbrirDia }: { visao: CalendarView; aoAbrirDia: (data: string) => void }) {
  const [todos, setTodos] = useState(false);
  const alertas = alertasEmAberto(visao);
  if (alertas.length === 0) return null;
  return (
    <section className="cal-atencao" aria-label="Atenção">
      <h2 className="cal-turno">Atenção</h2>
      <ul className="cal-fichas">
        {(todos ? alertas : alertas.slice(0, A_VISTA)).map((a, i) => {
          const Icone = ICONE_DA_GRAVIDADE[a.gravidade];
          return (
            <li key={`${a.data}-${a.tipo}-${i}`}>
              <button type="button" className={`cal-alerta cal-alerta-${a.gravidade} cal-alerta-botao`} onClick={() => aoAbrirDia(a.data)}>
                <Icone size={16} aria-hidden />
                <span><strong className="cal-gravidade">{NOME_DA_GRAVIDADE[a.gravidade]}</strong> · {diaEMes(a.data)}: {a.mensagem}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {alertas.length > A_VISTA && (
        <Button variant="secondary" size="sm" className="cal-anteriores" aria-expanded={todos} onClick={() => setTodos((v) => !v)}>
          {todos ? "Mostrar menos" : `Ver todos (${alertas.length})`}
        </Button>
      )}
    </section>
  );
}
