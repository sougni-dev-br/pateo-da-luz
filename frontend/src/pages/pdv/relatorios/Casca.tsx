// A moldura das telas de relatório: cobre a tela inteira, com a barra do Shine e as abas.
import { type ReactNode } from "react";

import { Aviso, BarraTopo, Botao } from "../../../ui";
import "./painel.css";

type Props = {
  titulo: string; aoVoltar: () => void; abas?: ReactNode; children: ReactNode;
  loja?: string | null; lidoAs: string; turnoAberto?: { numero: number } | null;
  erro: string | null; carregando: boolean; aoTentar: () => void;
};

export function Casca({ titulo, aoVoltar, abas, children, loja, lidoAs, turnoAberto, erro, carregando, aoTentar }: Props) {
  return (
    <main className="sh sh-painel">
      <BarraTopo
        titulo={titulo}
        subtitulo={[loja, lidoAs && `atualizado às ${lidoAs}`].filter(Boolean).join(" · ") || undefined}
        aoVoltar={aoVoltar}
        chips={turnoAberto && <span className="sh-chip sh-chip--ok">{turnoAberto.numero}º turno aberto</span>}
      />
      <div className="sh-painel__miolo">
        {abas}
        {erro && <Aviso tom="erro" titulo={erro}><Botao variante="secundario" onClick={aoTentar}>Tentar de novo</Botao></Aviso>}
        {carregando && !erro && <p role="status">Carregando…</p>}
        {children}
      </div>
    </main>
  );
}
