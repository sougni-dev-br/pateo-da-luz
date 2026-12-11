// A área de relatórios: as abas e a tela escolhida. As telas que ainda não existem não têm aba.
import { useState } from "react";

import { type FiltroDeVendas } from "../../../api/pdvRelatorios";
import { PainelDoDia } from "./PainelDoDia";
import { Produtos } from "./Produtos";
import { Vendas } from "./Vendas";

const ABAS = [{ chave: "painel", rotulo: "Painel do dia" }, { chave: "vendas", rotulo: "Vendas" }, { chave: "produtos", rotulo: "Produtos" }] as const;
type Aba = (typeof ABAS)[number]["chave"];

export function Relatorios({ aoVoltar }: { aoVoltar: () => void }) {
  const [aba, setAba] = useState<Aba>("painel");
  const [inicial, setInicial] = useState<FiltroDeVendas>({});
  const abrir = (nova: Aba, filtro: FiltroDeVendas = {}) => { setInicial(filtro); setAba(nova); };
  const abas = (
    <nav className="sh-painel__abas" aria-label="Relatórios">
      {ABAS.map((a) => <button key={a.chave} type="button" aria-current={aba === a.chave ? "page" : undefined} onClick={() => abrir(a.chave)}>{a.rotulo}</button>)}
    </nav>
  );
  if (aba === "produtos") return <Produtos aoVoltar={aoVoltar} abas={abas} />;
  return aba === "painel"
    ? <PainelDoDia aoVoltar={aoVoltar} abas={abas} aoDetalhar={(periodo) => abrir("vendas", periodo)} />
    : <Vendas aoVoltar={aoVoltar} abas={abas} inicial={inicial} />;
}
