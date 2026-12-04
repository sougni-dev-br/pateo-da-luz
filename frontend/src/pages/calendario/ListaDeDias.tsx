import { Users } from "lucide-react";

import { Alertas, Ficha, type AbrirAnotacao } from "./ConteudoDoDia";
import { diaEMes, NOME_DO_PORTE, nomeDoDia, porExtenso, rotuloDaData, type ResumoDoDia } from "./logica";

type Props = { data: string; resumo: ResumoDoDia; hoje: string; aoAbrirDia: (data: string) => void; aoAbrirAnotacao: AbrirAnotacao };

/** Um dia em lista (Semana e Agenda). O título abre o painel do dia. */
export function DiaNaLista({ data, resumo, hoje, aoAbrirDia, aoAbrirAnotacao }: Props) {
  const { datas, itens, folgas, alertas, porte, previsao } = resumo;
  const classes = ["cal-dia", data < hoje && "cal-dia-passado", data === hoje && "cal-dia-hoje"].filter(Boolean).join(" ");
  const vazio = !datas.length && !itens.length && !folgas.length && !alertas.length && !porte;
  return (
    <section className={classes} aria-label={`${diaEMes(data)}, ${nomeDoDia(data)}`}>
      <h2 className="cal-dia-cabeca">
        <button type="button" className="cal-dia-titulo" aria-label={`Abrir o dia ${diaEMes(data)}`} aria-current={data === hoje ? "date" : undefined} onClick={() => aoAbrirDia(data)}>
          {porExtenso(data)}
        </button>
      </h2>
      {datas.map((d) => <p key={d.id} className="cal-data-grande" style={{ borderLeftColor: d.cor }}>{rotuloDaData(d)}</p>)}
      {porte && <p className={`cal-porte cal-porte-${porte.toLowerCase()}`}>Buffet {NOME_DO_PORTE[porte]}</p>}
      <Alertas alertas={alertas} />
      {itens.length > 0 && <ul className="cal-fichas">{itens.map((i) => <Ficha key={i.id} item={i} data={data} aoAbrirAnotacao={aoAbrirAnotacao} />)}</ul>}
      {folgas.length > 0 && <p className="cal-nota"><Users size={13} aria-hidden /> {folgas.length} fora da escala</p>}
      {previsao && <p className="cal-nota">Almoço ~{previsao.almoco}</p>}
      {vazio && <p className="cal-nota">Nada marcado.</p>}
    </section>
  );
}
