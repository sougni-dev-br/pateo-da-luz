import * as Dialogo from "@radix-ui/react-dialog";
import { AlertTriangle, ExternalLink, Info, OctagonAlert, Plus, X } from "lucide-react";
import { Link } from "react-router-dom";

import type { CalendarItem, CalendarLayer, CalendarView } from "../../api/client";
import { Button } from "../../design-system";
import { useDialogoAcessivel } from "../planejamento/useDialogoAcessivel";
import { useEstreito } from "../planejamento/useEstreito";
import { CAMADAS, escalaDoMes, fontesEm, horaNoDia, NOME_DO_PORTE, porExtenso, resumoDoDia, TURNOS, type ResumoDoDia } from "./logica";

type AbrirAnotacao = (id: string, ocorrencia: string) => void;
type Props = {
  data: string | null; visao: CalendarView | null; escondidas: CalendarLayer[]; aoFechar: () => void;
  /** Ausente quando a pessoa não pode criar. */
  aoNova?: () => void;
  aoAbrirAnotacao: AbrirAnotacao;
};

/** Anotações ainda são editadas aqui no Calendário, não numa outra tela. */
const abreNaOrigem = (item: CalendarItem) => item.linkOrigem !== null && item.origem !== "anotacoes";

const ICONE_DA_GRAVIDADE = { conflito: OctagonAlert, atencao: AlertTriangle, info: Info };

/** Item com horário mas sem turno definido não pode ficar sob "Dia todo". */
function grupos(itens: CalendarItem[]) {
  return TURNOS.flatMap(({ turno, nome }) => {
    const doTurno = itens.filter((i) => i.turno === turno);
    if (turno !== "DIA_TODO") return [{ nome, itens: doTurno }];
    return [{ nome, itens: doTurno.filter((i) => i.diaInteiro) }, { nome: "Com horário", itens: doTurno.filter((i) => !i.diaInteiro) }];
  }).filter((g) => g.itens.length > 0);
}

function Ficha({ item, data, aoAbrirAnotacao }: { item: CalendarItem; data: string; aoAbrirAnotacao: AbrirAnotacao }) {
  // "anotacoes:<id>:<dia em que a ocorrência começa>"
  const [, anotacao, ocorrencia] = item.origem === "anotacoes" ? item.id.split(":") : [];
  const detalhes = [horaNoDia(item, data).texto, CAMADAS[item.origem].nome, item.prioridade === "NORMAL" ? null : item.prioridade === "URGENTE" ? "Urgente" : "Importante", item.status === "CONCLUIDA" ? "Concluída" : null];
  return (
    <li className="cal-ficha" style={{ borderLeftColor: item.cor }}>
      <strong className={item.status === "CONCLUIDA" ? "cal-feito" : undefined}>{item.titulo}</strong>
      <small>{detalhes.filter(Boolean).join(" · ")}</small>
      {anotacao && (
        <button type="button" className="cal-origem cal-origem-botao" aria-label={`Abrir anotação: ${item.titulo}`} onClick={() => aoAbrirAnotacao(anotacao, ocorrencia)}>
          Abrir anotação
        </button>
      )}
      {abreNaOrigem(item) && (
        <Link to={item.linkOrigem!} className="cal-origem" aria-label={`Abrir ${CAMADAS[item.origem].origem}: ${item.titulo}`}>
          Abrir {CAMADAS[item.origem].origem} <ExternalLink size={13} aria-hidden />
        </Link>
      )}
    </li>
  );
}

/** A gaveta cobre o aviso das camadas (no celular, a tela toda): ela repete o que ficou de fora. */
function Ausencias({ fontes }: { fontes: CalendarView["fontes"] }) {
  const comErro = fontesEm(fontes, "erro");
  const semPermissao = fontesEm(fontes, "sem_permissao");
  const indisponiveis = fontesEm(fontes, "indisponivel");
  return (
    <>
      {comErro && <p className="cal-alerta cal-alerta-atencao"><AlertTriangle size={16} aria-hidden /><span>Não carregou: {comErro}. Pode haver itens que não aparecem aqui.</span></p>}
      {semPermissao && <p className="cal-nota">Sem permissão para ver: {semPermissao}.</p>}
      {indisponiveis && <p className="cal-nota">Ainda indisponível: {indisponiveis}.</p>}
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

function Conteudo({ data, resumo, fontes, aoAbrirAnotacao }: { data: string; resumo: ResumoDoDia; fontes: CalendarView["fontes"]; aoAbrirAnotacao: AbrirAnotacao }) {
  const { datas, itens, folgas, alertas, previsao, porte } = resumo;
  const vazio = !datas.length && !itens.length && !folgas.length && !alertas.length && !porte && !fontes.some((f) => f.estado === "erro");
  return (
    <>
      {datas.map((d) => <p key={d.id} className="cal-data-grande" style={{ borderLeftColor: d.cor }}>{d.titulo}{d.tipo === "feriado" ? " · feriado" : ""}{d.status === "ALTA_DEMANDA" ? " · alta demanda" : ""}</p>)}
      {alertas.map((a, i) => {
        const Icone = ICONE_DA_GRAVIDADE[a.gravidade];
        return (
          <p key={`${a.tipo}-${i}`} className={`cal-alerta cal-alerta-${a.gravidade}`}>
            <Icone size={16} aria-hidden />
            <span>{a.mensagem}</span>
          </p>
        );
      })}
      <Buffet data={data} porte={porte} previsao={previsao} leuEscala={fontes.some((f) => f.camada === "folgas" && f.estado === "ok")} />
      {grupos(itens).map((g) => (
        <section key={g.nome}>
          <h3 className="cal-turno">{g.nome}</h3>
          <ul className="cal-fichas">{g.itens.map((i) => <Ficha key={i.id} item={i} data={data} aoAbrirAnotacao={aoAbrirAnotacao} />)}</ul>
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
      <Ausencias fontes={fontes} />
    </>
  );
}

/** Gaveta à direita no computador, tela cheia no celular. */
export function PainelDoDia({ data, visao, escondidas, aoFechar, aoNova, aoAbrirAnotacao }: Props) {
  const estreito = useEstreito();
  const aberto = data !== null && visao !== null;
  useDialogoAcessivel(aberto);
  if (!aberto) return null;
  return (
    <Dialogo.Root open onOpenChange={(abrir) => !abrir && aoFechar()}>
      <Dialogo.Portal>
        <Dialogo.Overlay className="radix-dialog-overlay" />
        <Dialogo.Content className={`cal-gaveta${estreito ? " cal-gaveta-cheia" : ""}`} aria-describedby={undefined}>
          <header className="cal-gaveta-cabeca">
            <Dialogo.Title className="cal-gaveta-titulo">{porExtenso(data)}</Dialogo.Title>
            <Dialogo.Close className="cal-fechar" aria-label="Fechar"><X size={20} aria-hidden /></Dialogo.Close>
          </header>
          <div className="cal-gaveta-corpo">
            {aoNova && <Button size="sm" className="cal-nova-no-dia" leadingIcon={<Plus size={16} />} onClick={aoNova}>Nova anotação neste dia</Button>}
            <Conteudo data={data} resumo={resumoDoDia(visao, data, escondidas)} fontes={visao.fontes} aoAbrirAnotacao={aoAbrirAnotacao} />
          </div>
        </Dialogo.Content>
      </Dialogo.Portal>
    </Dialogo.Root>
  );
}
