// Moldura comum das telas de eventos, no desenho das telas de Reservas.
import type { ReactNode } from "react";

import { Alert } from "../../../design-system";
import { Cabecalho } from "../Cabecalho";
import { SEM_VER_EVENTOS } from "./formato";
import "../reservas.css";
import "../detalhe.css";
import "./eventos.css";

type Props = { sobre?: string; titulo: string; situacao?: ReactNode; acoes?: ReactNode; ocupada?: boolean; children: ReactNode };

export function Moldura({ sobre = "Reservas & Eventos", titulo, situacao = "", acoes, ocupada, children }: Props) {
  return (
    <div className="rs-pagina">
      <Cabecalho sobre={sobre} titulo={titulo} situacao={situacao}>{acoes}</Cabecalho>
      <section className="panel rs-tela ev-tela" aria-busy={ocupada}>{children}</section>
    </div>
  );
}

export const SemPermissao = ({ titulo }: { titulo: string }) => (
  <Moldura titulo={titulo}><Alert tone="warning" role="alert">{SEM_VER_EVENTOS}</Alert></Moldura>
);
