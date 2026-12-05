// Moldura comum das telas de clientes, no desenho das telas de Reservas.
import type { ReactNode } from "react";

import { Alert } from "../../../design-system";
import { Cabecalho } from "../Cabecalho";
import "../reservas.css";
// Ficha, histórico, colunas e campos travados são os mesmos do detalhe da reserva.
import "../detalhe.css";
import "./clientes.css";

type Props = { sobre?: string; titulo: string; situacao?: ReactNode; acoes?: ReactNode; ocupada?: boolean; children: ReactNode };

export function Moldura({ sobre = "Reservas & Eventos", titulo, situacao = "", acoes, ocupada, children }: Props) {
  return (
    <div className="rs-pagina">
      <Cabecalho sobre={sobre} titulo={titulo} situacao={situacao}>{acoes}</Cabecalho>
      <section className="panel rs-tela cl-tela" aria-busy={ocupada}>{children}</section>
    </div>
  );
}

export const SemPermissao = ({ titulo, mensagem }: { titulo: string; mensagem: string }) => (
  <Moldura titulo={titulo}><Alert tone="warning">{mensagem}</Alert></Moldura>
);

export const SEM_VER_CLIENTES = "Você não tem permissão para ver clientes. Peça acesso ao administrador.";
