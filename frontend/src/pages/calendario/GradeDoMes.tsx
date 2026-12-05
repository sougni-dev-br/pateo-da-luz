import { AlertTriangle, Info, OctagonAlert, Star, Users } from "lucide-react";

import type { CalendarItem, CalendarLayer, CalendarView } from "../../api/client";
import { MarcaDeQuemVe } from "./MarcaDeQuemVe";
import { DIAS_DA_SEMANA, diaEMes, gradeDoMes, horaNoDia, NOME_DA_GRAVIDADE, NOME_DO_PORTE, nomeDoDia, quantidade, resumoDoDia, type ResumoDoDia } from "./logica";

const ITENS_NA_CELULA = 3;

type Props = { competencia: string; visao: CalendarView; escondidas: CalendarLayer[]; aoAbrir: (data: string) => void };

const restritas = (r: ResumoDoDia) => r.itens.filter((i) => i.visibilidade && i.visibilidade !== "PUBLICA").length;

function rotulo(data: string, r: ResumoDoDia) {
  const partes = [
    ...r.datas.map((d) => (d.tipo === "feriado" ? `feriado: ${d.titulo}` : d.titulo)),
    r.porte ? `buffet ${NOME_DO_PORTE[r.porte]}` : "",
    r.itens.length ? quantidade(r.itens.length, "item", "itens") : "",
    restritas(r) ? quantidade(restritas(r), "anotação restrita", "anotações restritas") : "",
    r.folgas.length ? `${r.folgas.length} fora da escala` : "",
    r.gravidade ? `${quantidade(r.alertas.length, "alerta", "alertas")} de ${NOME_DA_GRAVIDADE[r.gravidade]}` : "",
    r.previsao ? `previsão de almoço ${r.previsao.almoco}` : "",
  ].filter(Boolean);
  return `${diaEMes(data)}, ${nomeDoDia(data)}${partes.length ? `: ${partes.join(", ")}` : ""}`;
}

const ICONE_DA_GRAVIDADE = { conflito: OctagonAlert, atencao: AlertTriangle, info: Info };

function Linha({ item, data }: { item: CalendarItem; data: string }) {
  const hora = horaNoDia(item, data).curto;
  return (
    <span className={`cal-item${item.status === "CONCLUIDA" ? " cal-feito" : ""}`} style={{ borderLeftColor: item.cor }}>
      {item.visibilidade && item.visibilidade !== "PUBLICA" && <MarcaDeQuemVe tipo={item.visibilidade} soIcone />}
      {hora && <b>{hora}</b>} {item.titulo}
    </span>
  );
}

function Celula({ data, resumo, foraDoMes, hoje, aoAbrir }: { data: string; resumo: ResumoDoDia; foraDoMes: boolean; hoje: string; aoAbrir: () => void }) {
  const classes = ["cal-celula", foraDoMes && "cal-fora", data < hoje && "cal-passado", data === hoje && "cal-hoje", resumo.datas.some((d) => d.tipo === "feriado") && "cal-feriado"];
  const Icone = resumo.gravidade ? ICONE_DA_GRAVIDADE[resumo.gravidade] : null;
  const resto = resumo.itens.length - ITENS_NA_CELULA;
  return (
    <button type="button" className={classes.filter(Boolean).join(" ")} aria-label={rotulo(data, resumo)} aria-current={data === hoje ? "date" : undefined} onClick={aoAbrir}>
      <span className="cal-topo">
        <span className="cal-numero">{Number(data.slice(8))}</span>
        {Icone && <Icone size={14} className={`cal-sinal cal-sinal-${resumo.gravidade}`} aria-hidden />}
      </span>
      {resumo.datas.map((d) => <span key={d.id} className="cal-data" style={{ color: d.cor }}>{d.titulo}</span>)}
      {resumo.porte && <span className={`cal-porte cal-porte-${resumo.porte.toLowerCase()}`}>Buffet {NOME_DO_PORTE[resumo.porte]}</span>}
      <span className="cal-itens">
        {resumo.itens.slice(0, ITENS_NA_CELULA).map((i) => <Linha key={i.id} item={i} data={data} />)}
        {resto > 0 && <span className="cal-mais">+{resto}</span>}
      </span>
      <span className="cal-rodape">
        {resumo.previsao && <span title="Previsão de almoço">Almoço ~{resumo.previsao.almoco}</span>}
        {resumo.folgas.length > 0 && <span><Users size={12} aria-hidden /> {resumo.folgas.length}</span>}
      </span>
      {/* No celular a célula é pequena: marcas no lugar dos títulos; o texto vai no rótulo. */}
      <span className="cal-pontos" aria-hidden>
        {resumo.porte && <b className={`cal-porte cal-porte-letra cal-porte-${resumo.porte.toLowerCase()}`}>{resumo.porte.charAt(0)}</b>}
        {resumo.datas.length > 0 && <Star size={10} className="cal-marca-data" style={{ color: resumo.datas[0].cor }} />}
        {resumo.itens.slice(0, ITENS_NA_CELULA).map((i) => <i key={i.id} style={{ background: i.cor }} />)}
        {resumo.folgas.length > 0 && <span className="cal-marca-folga"><Users size={9} />{resumo.folgas.length}</span>}
      </span>
    </button>
  );
}

export function GradeDoMes({ competencia, visao, escondidas, aoAbrir }: Props) {
  return (
    <div className="cal-grade">
      <div className="cal-semana cal-cabeca" aria-hidden>{DIAS_DA_SEMANA.map((d) => <span key={d}>{d}</span>)}</div>
      {gradeDoMes(competencia).semanas.map((semana) => (
        <div key={semana[0]} className="cal-semana">
          {semana.map((data) => (
            <Celula key={data} data={data} resumo={resumoDoDia(visao, data, escondidas)} foraDoMes={!data.startsWith(competencia)} hoje={visao.hoje} aoAbrir={() => aoAbrir(data)} />
          ))}
        </div>
      ))}
    </div>
  );
}
