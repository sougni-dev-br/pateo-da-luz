// A área de relatórios: as abas e a tela escolhida. As telas que ainda não existem não têm aba.
import { useEffect, useState } from "react";

import { acessoAosRelatorios, type FiltroDeVendas } from "../../../api/pdvRelatorios";
import { Atendentes } from "./Atendentes";
import { Cancelamentos } from "./Cancelamentos";
import { Pagamentos } from "./Pagamentos";
import { PainelDoDia } from "./PainelDoDia";
import { Produtos } from "./Produtos";
import { Vendas } from "./Vendas";

const ABAS = [{ chave: "painel", rotulo: "Painel do dia" }, { chave: "vendas", rotulo: "Vendas" }, { chave: "produtos", rotulo: "Produtos" },
  { chave: "atendentes", rotulo: "Atendentes", aprovar: true },
  { chave: "pagamentos", rotulo: "Pagamentos", aprovar: true }, { chave: "cancelamentos", rotulo: "Cancelamentos", aprovar: true }] as const;
type Aba = (typeof ABAS)[number]["chave"];

export function Relatorios({ aoVoltar }: { aoVoltar: () => void }) {
  const [aba, setAba] = useState<Aba>("painel");
  const [inicial, setInicial] = useState<FiltroDeVendas>({});
  const [detalhar, setDetalhar] = useState(false);
  // Sem resposta, as abas de detalhe não aparecem: quem manda é o servidor, que recusa de qualquer forma.
  useEffect(() => {
    let vivo = true;
    acessoAosRelatorios().then((a) => vivo && setDetalhar(a.detalhar), () => {});
    return () => { vivo = false; };
  }, []);
  const abrir = (nova: Aba, filtro: FiltroDeVendas = {}) => { setInicial(filtro); setAba(nova); };
  const abas = (
    <nav className="sh-painel__abas" aria-label="Relatórios">
      {ABAS.filter((a) => !("aprovar" in a) || detalhar).map((a) => <button key={a.chave} type="button" aria-current={aba === a.chave ? "page" : undefined} onClick={() => abrir(a.chave)}>{a.rotulo}</button>)}
    </nav>
  );
  if (aba === "atendentes") return <Atendentes aoVoltar={aoVoltar} abas={abas} />;
  if (aba === "pagamentos") return <Pagamentos aoVoltar={aoVoltar} abas={abas} />;
  if (aba === "cancelamentos") return <Cancelamentos aoVoltar={aoVoltar} abas={abas} />;
  if (aba === "produtos") return <Produtos aoVoltar={aoVoltar} abas={abas} />;
  return aba === "painel"
    ? <PainelDoDia aoVoltar={aoVoltar} abas={abas} aoDetalhar={(periodo) => abrir("vendas", periodo)} />
    : <Vendas aoVoltar={aoVoltar} abas={abas} inicial={inicial} />;
}
