// A moldura do começo do aparelho: restaurante, situação da loja e avisos.
import { type ReactNode } from "react";

import { type EuDoAparelho } from "../../api/pdv";
import { Aviso, BarraTopo } from "../../ui";
import { AvisoDaLoja, ChipsDaLoja, useSituacaoDaLoja } from "./SituacaoDaLoja";
import { useAvisoDeAtualizacao } from "./avisoDeAtualizacao";
import { VERSAO_DAS_TELAS } from "./versaoDoPdv";
import "./entrada.css";

export function InicioDoAparelho({ eu, aoVoltar, children }: { eu: EuDoAparelho; aoVoltar?: () => void; children: ReactNode }) {
  const situacao = useSituacaoDaLoja();
  const atualizacao = useAvisoDeAtualizacao();
  const caixa = eu.turnoAberto ? "Caixa aberto" : "Caixa fechado";
  return (
    <main className="sh sh-inicio">
      <BarraTopo
        titulo={situacao?.restaurante ?? eu.terminal.nome}
        subtitulo={situacao?.restaurante ? `${eu.terminal.nome} · ${caixa}` : caixa}
        chips={<ChipsDaLoja situacao={situacao} />}
        aoVoltar={aoVoltar}
      />
      <AvisoDaLoja situacao={situacao} />
      {atualizacao?.disponivel && (
        <Aviso tom="aviso" titulo={`Há uma atualização do PDV (${atualizacao.versao})`}>Peça ao gestor: ele vê o que mudou em Gestão, aba Atualização.</Aviso>
      )}
      {children}
      {VERSAO_DAS_TELAS && <p className="sh-versao">Shine PDV {VERSAO_DAS_TELAS}</p>}
    </main>
  );
}
