import { FileDown } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "../../../design-system";
import { useOculto } from "../../planejamento/useOculto";
import { FolhaDasMetas, type ConteudoDaFolha } from "./FolhaDasMetas";

// Mesmo padrão do Comparativo do Planejamento e do resumo do Fechamento: a folha só existe enquanto imprime
// (num portal fora da tela) e uma classe no <body> esconde o resto do sistema. O navegador usa o título da
// página como nome do arquivo ao salvar em PDF. Com "ocultar valores" ligado, o botão fica bloqueado.

const CLASSE_IMPRIMINDO = "imprimindo-metas-cmv";

type Props = {
  /** null enquanto os números da tela não chegaram. */
  conteudo: ConteudoDaFolha | null;
  /** Vira o nome do arquivo: "Metas de CMV - novembro de 2026 - Pateo da Luz". */
  titulo: string;
  usuario: string;
};

export function BotaoImprimirMetas({ conteudo, titulo, usuario }: Props) {
  const oculto = useOculto();
  const [imprimindo, setImprimindo] = useState(false);

  // Tudo o que o efeito muda ele mesmo desfaz na limpeza: se ele rodar de novo antes da impressão (o React faz
  // isso em desenvolvimento), o título "de antes" não vira o do PDF. A impressão sai na próxima volta do
  // navegador, depois da folha montada, e uma vez só (a limpeza cancela a chamada pendente).
  useEffect(() => {
    if (!imprimindo) return undefined;
    const tituloAntes = document.title;
    document.title = `Metas de CMV - ${titulo} - Pateo da Luz`;
    document.body.classList.add(CLASSE_IMPRIMINDO);
    const terminar = () => setImprimindo(false);
    window.addEventListener("afterprint", terminar);
    const chamada = window.setTimeout(() => window.print(), 0);
    return () => {
      window.clearTimeout(chamada);
      window.removeEventListener("afterprint", terminar);
      document.body.classList.remove(CLASSE_IMPRIMINDO);
      document.title = tituloAntes;
    };
  }, [imprimindo, titulo]);

  const dica = oculto ? "Mostre os valores para gerar o PDF" : !conteudo ? "Aguarde os números carregarem" : "Abre a impressão; escolha \"Salvar como PDF\"";
  return (
    <>
      <Button variant="secondary" onClick={() => setImprimindo(true)} disabled={oculto || !conteudo || imprimindo} title={dica}>
        <FileDown size={16} aria-hidden /> Gerar PDF
      </Button>
      {imprimindo && conteudo && createPortal(
        <div className="fmt-area" aria-hidden="true"><FolhaDasMetas conteudo={conteudo} geradoPor={usuario} geradoEm={new Date()} /></div>,
        document.body
      )}
    </>
  );
}
