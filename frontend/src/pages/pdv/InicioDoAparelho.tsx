// A moldura do começo do aparelho: restaurante, situação da loja e avisos.
import { Download } from "lucide-react";
import { type ReactNode, useState } from "react";

import { type EuDoAparelho } from "../../api/pdv";
import { Aviso, BarraTopo } from "../../ui";
import { AvisoDaLoja, ChipsDaLoja, useSituacaoDaLoja } from "./SituacaoDaLoja";
import { useAvisoDeAtualizacao } from "./avisoDeAtualizacao";
import { VERSAO_DAS_TELAS } from "./versaoDoPdv";
import "./entrada.css";

export function InicioDoAparelho({ eu, aoVoltar, children }: { eu: EuDoAparelho; aoVoltar?: () => void; children: ReactNode }) {
  const situacao = useSituacaoDaLoja();
  const atualizacao = useAvisoDeAtualizacao();
  const [detalhe, setDetalhe] = useState(false);
  const caixa = eu.turnoAberto ? "Caixa aberto" : "Caixa fechado";
  return (
    <main className="sh sh-inicio">
      <BarraTopo
        titulo={situacao?.restaurante ?? eu.terminal.nome}
        subtitulo={situacao?.restaurante ? `${eu.terminal.nome} · ${caixa}` : caixa}
        chips={(
          <>
            <ChipsDaLoja situacao={situacao} />
            {/* Informa sem ocupar a tela: o detalhe abre ao toque. */}
            {atualizacao?.disponivel && (
              <button type="button" className="sh-chip sh-chip--aviso sh-chip--botao" aria-expanded={detalhe} aria-controls="sh-aviso-atualizacao" onClick={() => setDetalhe((aberto) => !aberto)}>
                <Download size={16} aria-hidden />
                Atualização {atualizacao.versao}
              </button>
            )}
          </>
        )}
        aoVoltar={aoVoltar}
      />
      <AvisoDaLoja situacao={situacao} />
      {atualizacao?.disponivel && detalhe && (
        <div id="sh-aviso-atualizacao">
          <Aviso tom="aviso" titulo={`Há uma atualização do PDV (${atualizacao.versao})`}>Peça ao gestor: ele vê o que mudou em Gestão, aba Atualização.</Aviso>
        </div>
      )}
      {children}
      {VERSAO_DAS_TELAS && <p className="sh-versao">Shine PDV {VERSAO_DAS_TELAS}</p>}
    </main>
  );
}
