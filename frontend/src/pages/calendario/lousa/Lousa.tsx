import { LogOut, Maximize } from "lucide-react";
import { useState } from "react";

import type { CalendarBoardView } from "../../../api/client";
import "../calendario.css";
import { diaEMes, nomeDoDia } from "../logica";
import "./lousa.css";
import { tituloDe } from "./periodo";
import { Quadro } from "./Quadro";
import { useAgora, useLousa, type BuscarLousa } from "./useLousa";

/** Depois disso sem resposta (aparelho dormiu, aba parada), os dados contam como antigos. */
const VELHO_MS = 11 * 60_000;
const VISOES: Array<{ valor: CalendarBoardView; nome: string }> = [{ valor: "semana", nome: "Semana" }, { valor: "mes", nome: "Mês" }];

// Sempre no fuso da casa: uma TV configurada em outro fuso não pode mudar a hora nem o dia.
const NO_FUSO = { timeZone: "America/Sao_Paulo" } as const;
const hora = (d: Date) => d.toLocaleTimeString("pt-BR", { ...NO_FUSO, hour: "2-digit", minute: "2-digit" });
const diaDe = (d: Date) => d.toLocaleDateString("en-CA", NO_FUSO);
const curta = (d: Date) => d.toLocaleDateString("pt-BR", { ...NO_FUSO, day: "2-digit", month: "2-digit" });
const alternarTelaCheia = () => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen());

type PropsDosAvisos = ReturnType<typeof useLousa> & { antigo: boolean; hoje: string };

function Avisos({ dados, em, falhou, recusado, antigo, hoje }: PropsDosAvisos) {
  const mensagem =
    recusado === 401 ? "Este link da lousa foi encerrado. Peça um novo ao administrador."
    : recusado === 403 ? "Você não tem permissão para ver a lousa."
    : antigo && em ? `Não foi possível atualizar. Os dados abaixo são ${diaDe(em) === hoje ? "das" : `de ${curta(em)} às`} ${hora(em)} e podem estar desatualizados.`
    : !dados && falhou ? "Não foi possível carregar a lousa. Tentando de novo…"
    : dados?.falhas.length ? `Não carregou: ${dados.falhas.join(", ")}. Pode haver itens que não aparecem aqui.`
    : null;
  return mensagem ? <p className="lousa-aviso" role="alert">{mensagem}</p> : null;
}

type Props = { buscar: BuscarLousa; visaoInicial?: CalendarBoardView; aoMudarVisao?: (visao: CalendarBoardView) => void; aoSair?: () => void };

/** Tela cheia para a TV: letra grande, alto contraste, atualização sozinha. */
export function Lousa({ buscar, visaoInicial = "semana", aoMudarVisao, aoSair }: Props) {
  const [visao, setVisao] = useState(visaoInicial);
  const agora = useAgora();
  const hoje = diaDe(agora);
  const estado = useLousa(buscar, visao, hoje);
  const { dados, em, falhou, recusado } = estado;
  const antigo = em !== null && (falhou || agora.getTime() - em.getTime() > VELHO_MS);
  const trocar = (nova: CalendarBoardView) => {
    setVisao(nova);
    aoMudarVisao?.(nova);
  };
  return (
    <main className="lousa">
      <header className="lousa-cabeca">
        <div className="lousa-titulos">
          <h1>{dados ? tituloDe(dados) : "Calendário"}</h1>
          <p>{em ? `Atualizado ${diaDe(em) === hoje ? "às" : `em ${curta(em)} às`} ${hora(em)}` : "Ainda sem dados"}</p>
        </div>
        <div className="lousa-agora">
          <p className="lousa-relogio" role="timer" aria-label="Relógio">{hora(agora)}</p>
          <p className="lousa-data-de-hoje">{nomeDoDia(hoje)}, {diaEMes(hoje)}</p>
        </div>
        <div className="lousa-botoes">
          {!recusado && VISOES.map((v) => <button key={v.valor} type="button" aria-pressed={visao === v.valor} onClick={() => trocar(v.valor)}>{v.nome}</button>)}
          {typeof document.documentElement.requestFullscreen === "function" && <button type="button" aria-label="Tela cheia" onClick={alternarTelaCheia}><Maximize size={20} aria-hidden /></button>}
          {aoSair && <button type="button" onClick={aoSair}><LogOut size={20} aria-hidden /> Sair da lousa</button>}
        </div>
      </header>
      <Avisos {...estado} antigo={antigo} hoje={hoje} />
      {dados ? <Quadro dados={dados} /> : !falhou && !recusado && <p className="lousa-carregando" role="status">Carregando a lousa…</p>}
    </main>
  );
}
