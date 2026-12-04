// Página da TV (/lousa#<código>): fora do login e do menu. O código vem depois do "#", que o
// navegador nunca manda ao servidor; ele só segue num cabeçalho da chamada.
import { useEffect, useMemo, useState } from "react";

import type { CalendarBoardView } from "../../../api/client";
import "./lousa.css";
import { Lousa } from "./Lousa";
import { buscarComCodigo, codigoDoEndereco, recarregandoUmaVezPorDia } from "./publico";

const visaoDoEndereco = (): CalendarBoardView => (new URLSearchParams(window.location.search).get("visao") === "mes" ? "mes" : "semana");

/** A TV pode recarregar sozinha: a visão escolhida fica no endereço. */
const guardarVisao = (visao: CalendarBoardView) => window.history.replaceState(null, "", `${window.location.pathname}?visao=${visao}${window.location.hash}`);

export default function LousaPublica() {
  const [codigo, setCodigo] = useState(() => codigoDoEndereco(window.location.hash));
  const buscar = useMemo(() => (codigo ? recarregandoUmaVezPorDia(buscarComCodigo(codigo)) : null), [codigo]);
  useEffect(() => {
    document.title = "Lousa — Pateo da Luz";
    const mudou = () => setCodigo(codigoDoEndereco(window.location.hash));
    window.addEventListener("hashchange", mudou);
    return () => window.removeEventListener("hashchange", mudou);
  }, []);
  if (!buscar) {
    return <main className="lousa"><p className="lousa-aviso" role="alert">Link da lousa incompleto. Abra o endereço inteiro que o administrador gerou.</p></main>;
  }
  return <Lousa key={codigo} buscar={buscar} visaoInicial={visaoDoEndereco()} aoMudarVisao={guardarVisao} />;
}
