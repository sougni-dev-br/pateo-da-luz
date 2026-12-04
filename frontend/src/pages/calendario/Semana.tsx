import type { CalendarLayer, CalendarView } from "../../api/client";
import type { AbrirAnotacao } from "./ConteudoDoDia";
import { ImprimirSemana } from "./ImprimirSemana";
import { DiaNaLista } from "./ListaDeDias";
import { resumoDoDia } from "./logica";

type Props = { visao: CalendarView; dias: string[]; escondidas: CalendarLayer[]; aoAbrirDia: (data: string) => void; aoAbrirAnotacao: AbrirAnotacao };

/** Sete colunas no computador; um dia embaixo do outro onde não cabem. */
export function Semana({ visao, dias, escondidas, aoAbrirDia, aoAbrirAnotacao }: Props) {
  return (
    <div className="cal-semana-inteira">
      <ImprimirSemana visao={visao} dias={dias} escondidas={escondidas} />
      <div className="cal-sete">
        {dias.map((data) => <DiaNaLista key={data} data={data} resumo={resumoDoDia(visao, data, escondidas)} hoje={visao.hoje} aoAbrirDia={aoAbrirDia} aoAbrirAnotacao={aoAbrirAnotacao} />)}
      </div>
    </div>
  );
}
