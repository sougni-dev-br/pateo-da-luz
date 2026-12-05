import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";

import type { CalendarBoard, CalendarBoardItem } from "../../../api/client";
import { DIAS_DA_SEMANA, diaEMes, doDia, horaNoDia, NOME_DO_PORTE, nomeDoDia, rotuloDaData } from "../logica";
import { diasEntre } from "./periodo";
import { useCabem, useTamanho } from "./useCabem";

/** Quantos itens cabem numa célula do mês; o resto vira "+N". */
const NA_CELULA_DO_MES = 3;

/** Linhas por nome na semana, da mais folgada à mais apertada: só reduz enquanto algum item não couber. */
const LINHAS_DO_TITULO = [8, 4, 3, 2];

function Linha({ item, data }: { item: CalendarBoardItem; data: string }) {
  const hora = horaNoDia(item, data).texto;
  return (
    <li data-linha style={{ borderLeftColor: item.cor }} className={item.status === "CONCLUIDA" ? "lousa-item lousa-feito" : "lousa-item"}>
      {hora && <span className="lousa-hora">{hora}</span>}
      {item.prioridade === "URGENTE" && <span className="lousa-urgente">Urgente</span>}
      <span className="lousa-titulo">{item.titulo}</span>
    </li>
  );
}

function Dia({ dados, data, tamanho }: { dados: CalendarBoard; data: string; tamanho: string }) {
  const todos = doDia(dados.itens, data);
  const datas = todos.filter((i) => i.origem === "datas");
  const itens = todos.filter((i) => i.origem !== "datas");
  const porte = dados.porte.find((p) => p.data === data)?.tamanho;
  const noMes = dados.visao === "mes";
  const candidatos = noMes ? itens.slice(0, NA_CELULA_DO_MES) : itens;
  const base = JSON.stringify([tamanho, dados.visao, porte, datas.map((d) => d.titulo), candidatos.map((i) => [i.titulo, i.inicio])]);
  const [reducao, setReducao] = useState({ de: "", passo: 0 });
  const passo = reducao.de === base ? reducao.passo : 0;
  const linhas = LINHAS_DO_TITULO[passo];
  const total = datas.length + candidatos.length;
  const { ref, cabem } = useCabem(total, `${linhas}:${base}`);
  // Célula baixa: antes de esconder um item atrás do "+N", encurta os nomes e mede de novo.
  useLayoutEffect(() => {
    if (!noMes && cabem < total && passo < LINHAS_DO_TITULO.length - 1) setReducao({ de: base, passo: passo + 1 });
  }, [noMes, cabem, total, passo, base]);
  const datasNaTela = datas.slice(0, cabem);
  const visiveis = candidatos.slice(0, Math.max(0, cabem - datas.length));
  const escondidos = datas.length - datasNaTela.length + itens.length - visiveis.length;
  const vazio = !datas.length && !itens.length && !porte;
  const classes = [
    "lousa-dia", data < dados.hoje && "lousa-passado", data === dados.hoje && "lousa-hoje",
    noMes && !data.startsWith(dados.hoje.slice(0, 7)) && "lousa-fora", vazio && "lousa-vazio",
  ].filter(Boolean).join(" ");
  return (
    <section ref={ref} className={classes} style={noMes ? undefined : ({ "--linhas-do-titulo": linhas } as CSSProperties)} aria-label={`${diaEMes(data)}, ${nomeDoDia(data)}`} aria-current={data === dados.hoje ? "date" : undefined}>
      <div className="lousa-topo">
        <h2><span className="lousa-numero">{Number(data.slice(8))}</span> <span className="lousa-nome-do-dia">{nomeDoDia(data)}</span></h2>
        {porte && <p className={`cal-porte cal-porte-${porte.toLowerCase()}`}>Buffet {NOME_DO_PORTE[porte]}</p>}
      </div>
      {datasNaTela.map((d) => <p key={`${d.titulo}-${d.inicio}`} data-linha className="lousa-data" style={{ borderLeftColor: d.cor }}>{rotuloDaData(d)}</p>)}
      {visiveis.length > 0 && <ul>{visiveis.map((i, n) => <Linha key={`${i.titulo}-${i.inicio}-${n}`} item={i} data={data} />)}</ul>}
      {escondidos > 0 && <p className="lousa-mais">+{escondidos}</p>}
      {vazio && !noMes && <p className="lousa-mais">Nada marcado.</p>}
    </section>
  );
}

export function Quadro({ dados }: { dados: CalendarBoard }) {
  const quadro = useRef<HTMLDivElement>(null);
  const tamanho = useTamanho(quadro);
  return (
    <div ref={quadro} className={`lousa-quadro lousa-quadro-${dados.visao}`}>
      {dados.visao === "mes" && <div className="lousa-cabeca-dias" aria-hidden>{DIAS_DA_SEMANA.map((d) => <span key={d}>{d}</span>)}</div>}
      {diasEntre(dados.inicio, dados.fim).map((data) => <Dia key={data} dados={dados} data={data} tamanho={tamanho} />)}
    </div>
  );
}
