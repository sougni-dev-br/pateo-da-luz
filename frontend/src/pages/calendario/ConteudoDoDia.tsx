import { AlertTriangle, ExternalLink, Info, OctagonAlert } from "lucide-react";
import { Link } from "react-router-dom";

import type { CalendarItem, CalendarView } from "../../api/client";
import { MarcaDeQuemVe } from "./MarcaDeQuemVe";
import { CAMADAS, escalaDoMes, fontesEm, horaNoDia, NOME_DO_PORTE, ressalvasDe, rotuloDaData, situacaoDe, TURNOS, type ResumoDoDia } from "./logica";

export type AbrirAnotacao = (id: string, ocorrencia: string) => void;

/** Anotações são editadas aqui no Calendário, não numa outra tela. */
const abreNaOrigem = (item: CalendarItem) => item.linkOrigem !== null && item.origem !== "anotacoes";

export const ICONE_DA_GRAVIDADE = { conflito: OctagonAlert, atencao: AlertTriangle, info: Info };

/** Item com horário mas sem turno definido não pode ficar sob "Dia todo". Com `fixos`, os turnos vazios aparecem. */
function grupos(itens: CalendarItem[], fixos: boolean) {
  return TURNOS.flatMap(({ turno, nome }) => {
    const doTurno = itens.filter((i) => i.turno === turno);
    if (turno !== "DIA_TODO") return [{ nome, itens: doTurno, fixo: fixos }];
    return [
      { nome, itens: doTurno.filter((i) => i.diaInteiro), fixo: false },
      { nome: "Com horário", itens: doTurno.filter((i) => !i.diaInteiro), fixo: false },
    ];
  }).filter((g) => g.fixo || g.itens.length > 0);
}

export function Ficha({ item, data, aoAbrirAnotacao }: { item: CalendarItem; data: string; aoAbrirAnotacao: AbrirAnotacao }) {
  // "anotacoes:<id>:<dia em que a ocorrência começa>"
  const [, anotacao, ocorrencia] = item.origem === "anotacoes" ? item.id.split(":") : [];
  const detalhes = [horaNoDia(item, data).texto, CAMADAS[item.origem].nome, item.ambienteNome, item.prioridade === "NORMAL" ? null : item.prioridade === "URGENTE" ? "Urgente" : "Importante", situacaoDe(item)];
  return (
    <li className="cal-ficha" style={{ borderLeftColor: item.cor }}>
      <strong className={item.status === "CONCLUIDA" ? "cal-feito" : undefined}>{item.titulo}</strong>
      <small>{detalhes.filter(Boolean).join(" · ")}{item.visibilidade && <> · <MarcaDeQuemVe tipo={item.visibilidade} /></>}</small>
      {anotacao && (
        <button type="button" className="cal-origem cal-origem-botao" aria-label={`Abrir anotação: ${item.titulo}`} onClick={() => aoAbrirAnotacao(anotacao, ocorrencia)}>
          Abrir anotação
        </button>
      )}
      {abreNaOrigem(item) && (
        <Link to={item.linkOrigem!} className="cal-origem" aria-label={`Abrir ${CAMADAS[item.origem].origem}: ${item.titulo}`}>
          <span>Abrir<span className="cal-onde"> {CAMADAS[item.origem].origem}</span></span> <ExternalLink size={13} aria-hidden />
        </Link>
      )}
    </li>
  );
}

/** Onde o aviso das camadas fica coberto (gaveta; no celular, a tela toda), o que ficou de fora é repetido. */
export function Ausencias({ fontes }: { fontes: CalendarView["fontes"] }) {
  const comErro = fontesEm(fontes, "erro");
  const semPermissao = fontesEm(fontes, "sem_permissao");
  const indisponiveis = fontesEm(fontes, "indisponivel");
  return (
    <>
      {comErro && <p className="cal-alerta cal-alerta-atencao"><AlertTriangle size={16} aria-hidden /><span>Não carregou: {comErro}. Pode haver itens que não aparecem aqui.</span></p>}
      {semPermissao && <p className="cal-nota">Sem permissão para ver: {semPermissao}.</p>}
      {indisponiveis && <p className="cal-nota">Ainda indisponível: {indisponiveis}.</p>}
      {ressalvasDe(fontes).map((r) => <p key={r} className="cal-nota">{r}</p>)}
    </>
  );
}

export function Alertas({ alertas }: { alertas: ResumoDoDia["alertas"] }) {
  return (
    <>
      {alertas.map((a, i) => {
        const Icone = ICONE_DA_GRAVIDADE[a.gravidade];
        return (
          <p key={`${a.tipo}-${i}`} className={`cal-alerta cal-alerta-${a.gravidade}`}>
            <Icone size={16} aria-hidden />
            <span>{a.mensagem}</span>
          </p>
        );
      })}
    </>
  );
}

/** O que a Escala marcou para o buffet e o que a previsão do Painel sugere. */
function Buffet({ data, porte, previsao, leuEscala }: { data: string; porte: ResumoDoDia["porte"]; previsao: ResumoDoDia["previsao"]; leuEscala: boolean }) {
  const diverge = porte && previsao && porte !== previsao.tamanho;
  return (
    <>
      {porte && (
        <p className="cal-porte-dia">
          <strong className={`cal-porte cal-porte-${porte.toLowerCase()}`}>Buffet {NOME_DO_PORTE[porte]} · marcado na Escala</strong>
          <Link to={escalaDoMes(data)} className="cal-origem">Abrir a Escala <ExternalLink size={13} aria-hidden /></Link>
        </p>
      )}
      {previsao && <p className="cal-previsao">Previsão de almoço: {previsao.almoco} · sugere buffet {NOME_DO_PORTE[previsao.tamanho]}{previsao.poucaBase ? " (pouca base)" : ""}</p>}
      {diverge && (
        <p className="cal-alerta cal-alerta-atencao">
          <AlertTriangle size={16} aria-hidden />
          <span>A Escala marca buffet {NOME_DO_PORTE[porte]}, mas a previsão sugere {NOME_DO_PORTE[previsao.tamanho]}.</span>
        </p>
      )}
      {!porte && previsao && leuEscala && <p className="cal-nota">A Escala ainda não tem o porte deste dia.</p>}
    </>
  );
}

type Props = { data: string; resumo: ResumoDoDia; fontes: CalendarView["fontes"]; aoAbrirAnotacao: AbrirAnotacao; porTurno?: boolean };

/** Um dia inteiro: marcadores, alertas, buffet, itens por turno e quem está fora. */
export function ConteudoDoDia({ data, resumo, fontes, aoAbrirAnotacao, porTurno = false }: Props) {
  const { datas, itens, folgas, alertas, previsao, porte } = resumo;
  const vazio = !porTurno && !datas.length && !itens.length && !folgas.length && !alertas.length && !porte && !fontes.some((f) => f.estado === "erro");
  return (
    <>
      {datas.map((d) => <p key={d.id} className="cal-data-grande" style={{ borderLeftColor: d.cor }}>{rotuloDaData(d)}</p>)}
      <Alertas alertas={alertas} />
      <Buffet data={data} porte={porte} previsao={previsao} leuEscala={fontes.some((f) => f.camada === "folgas" && f.estado === "ok")} />
      {grupos(itens, porTurno).map((g) => (
        <section key={g.nome}>
          <h3 className="cal-turno">{g.nome}</h3>
          {g.itens.length
            ? <ul className="cal-fichas">{g.itens.map((i) => <Ficha key={i.id} item={i} data={data} aoAbrirAnotacao={aoAbrirAnotacao} />)}</ul>
            : <p className="cal-nota">Nada marcado.</p>}
        </section>
      ))}
      {folgas.length > 0 && (
        <section>
          <h3 className="cal-turno">Fora da escala ({folgas.length})</h3>
          <ul className="cal-folgas">{folgas.map((f) => <li key={f.id}>{f.titulo}</li>)}</ul>
          {!porte && <Link to={escalaDoMes(data)} className="cal-origem">Abrir a Escala <ExternalLink size={13} aria-hidden /></Link>}
        </section>
      )}
      {vazio && <p className="cal-nota">Nada marcado neste dia nas camadas visíveis.</p>}
    </>
  );
}
