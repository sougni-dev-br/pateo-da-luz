import { ArrowLeft } from "lucide-react";
import { type ReactNode } from "react";
import "./base";
import { Simbolo } from "./Marca";
import "./BarraTopo.css";

/** Início: símbolo, título e ações. Contexto (com `aoVoltar`): voltar, título, subtítulo, chips e ações. */
export function BarraTopo({ titulo, subtitulo, aoVoltar, rotuloVoltar = "Voltar", textoVoltar, atalhoVoltar, chips, acoes }: {
  titulo: string;
  subtitulo?: ReactNode;
  aoVoltar?: () => void;
  rotuloVoltar?: string;
  /** Texto visível ao lado da seta (some no celular, mas continua sendo o nome do botão). */
  textoVoltar?: ReactNode;
  atalhoVoltar?: string;
  chips?: ReactNode;
  acoes?: ReactNode;
}) {
  return (
    <header className="sh-topo">
      {aoVoltar
        ? (
          <button type="button" className="sh-topo__botao" aria-label={textoVoltar ? undefined : rotuloVoltar} aria-keyshortcuts={atalhoVoltar} onClick={aoVoltar}>
            <ArrowLeft size={22} aria-hidden />
            {textoVoltar && <span className="sh-topo__texto">{textoVoltar}</span>}
          </button>
        )
        : <Simbolo />}
      <div className="sh-topo__titulos">
        {aoVoltar ? <h1 className="sh-topo__titulo">{titulo}</h1> : <p className="sh-topo__titulo">{titulo}</p>}
        {subtitulo && <p className="sh-topo__sub">{subtitulo}</p>}
      </div>
      {chips && <div className="sh-topo__chips">{chips}</div>}
      {acoes && <div className="sh-topo__acoes">{acoes}</div>}
    </header>
  );
}

/** Com `texto`, o texto é o nome do botão; sem ele, `rotulo` vira o aria-label do ícone. */
export function BotaoDoTopo({ rotulo, icone, texto, aoClicar }: { rotulo: string; icone: ReactNode; texto?: string; aoClicar: () => void }) {
  return (
    <button type="button" className="sh-topo__botao" aria-label={texto ? undefined : rotulo} onClick={aoClicar}>
      {icone}
      {texto && <span className="sh-topo__texto">{texto}</span>}
    </button>
  );
}
