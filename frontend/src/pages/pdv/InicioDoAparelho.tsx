// A moldura do começo do aparelho: restaurante, situação da loja e avisos.
import { type ReactNode } from "react";

import { type EuDoAparelho } from "../../api/pdv";
import { BarraTopo } from "../../ui";
import { AvisoDaLoja, ChipsDaLoja, useSituacaoDaLoja } from "./SituacaoDaLoja";
import "./entrada.css";

export function InicioDoAparelho({ eu, aoVoltar, children }: { eu: EuDoAparelho; aoVoltar?: () => void; children: ReactNode }) {
  const situacao = useSituacaoDaLoja();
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
      {children}
    </main>
  );
}
