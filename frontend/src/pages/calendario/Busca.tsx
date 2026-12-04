import type { CalendarLayer, CalendarView } from "../../api/client";
import { Ficha, type AbrirAnotacao } from "./ConteudoDoDia";
import { porExtenso, quantidade } from "./logica";
import { buscar, type Periodo } from "./visoes";

type Props = { texto: string; visao: CalendarView; periodo: Periodo; escondidas: CalendarLayer[]; aoAbrirDia?: (data: string) => void; aoAbrirAnotacao: AbrirAnotacao };

const curta = (iso: string) => `${iso.slice(8)}/${iso.slice(5, 7)}`;

/** Resultados dentro do que está carregado; o alcance é dito, para ninguém achar que procurou em tudo. */
export function Busca({ texto, visao, periodo, escondidas, aoAbrirDia, aoAbrirAnotacao }: Props) {
  const dias = buscar(visao, periodo.dias, escondidas, texto);
  const total = dias.reduce((soma, d) => soma + d.itens.length, 0);
  const alcance = periodo.inicio === periodo.fim ? `em ${curta(periodo.inicio)}` : `entre ${curta(periodo.inicio)} e ${curta(periodo.fim)}`;
  return (
    <div className="cal-agenda">
      <p className="cal-nota" role="status">
        {total ? `${quantidade(total, "resultado", "resultados")} ${alcance}, nas camadas visíveis.` : `Nada encontrado ${alcance}. Dias fora desse período não entram na busca.`}
      </p>
      {dias.map(({ data, itens }) => (
        <section key={data} className="cal-dia" aria-label={porExtenso(data)}>
          <h2 className="cal-dia-cabeca">
            {aoAbrirDia ? <button type="button" className="cal-dia-titulo" onClick={() => aoAbrirDia(data)}>{porExtenso(data)}</button> : <span className="cal-dia-titulo">{porExtenso(data)}</span>}
          </h2>
          <ul className="cal-fichas">{itens.map((i) => <Ficha key={i.id} item={i} data={data} aoAbrirAnotacao={aoAbrirAnotacao} />)}</ul>
        </section>
      ))}
    </div>
  );
}
