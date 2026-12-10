// Tela 1 do Shine PDV: parear este aparelho.
import { ChevronRight } from "lucide-react";
import { useState, type FormEvent } from "react";

import { aparelhoPdv } from "../../api/pdv";
import { Aviso, Botao, Campo, CampoCodigo, Logotipo } from "../../ui";
import "./entrada.css";

const PASSOS = [
  "Abra a Gestão no computador do caixa.",
  "Toque em Cadastros › Aparelhos e em “Parear em” no terminal.",
  "Digite aqui o código que aparecer na tela."
];

/** Só no servidor da loja o PDV funciona sem internet: no PDV da nuvem a frase seria falsa. */
const NA_LOJA = import.meta.env.VITE_PDV_DA_LOJA === "true";

export function Pareamento({ aoParear }: { aoParear: () => void }) {
  const [codigo, setCodigo] = useState("");
  const [nome, setNome] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function parear(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    setEnviando(true);
    try {
      await aparelhoPdv.parear(codigo, nome.trim());
      aoParear();
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : "Não foi possível parear.");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <main className="sh sh-parear">
      <aside className="sh-parear__guia" aria-label="Como parear">
        <Logotipo tamanho={72} />
        <ol>
          {PASSOS.map((passo, i) => <li key={passo}><span className="sh-disp" aria-hidden>{i + 1}</span>{passo}</li>)}
        </ol>
        {NA_LOJA && <p className="sh-parear__nota">Este aparelho vende mesmo sem internet. Ele só precisa da rede da loja.</p>}
      </aside>
      <form className="sh-parear__form" onSubmit={parear} autoComplete="off">
        <span className="sh-parear__logo"><Logotipo /></span>
        <div>
          <h1 className="sh-disp sh-titulo">Parear este aparelho</h1>
          <p className="sh-parear__explica">
            No computador do caixa, abra Gestão › Cadastros › Aparelhos, gere o código do terminal e digite aqui.
            O código vale 10 minutos e serve uma vez só.
          </p>
        </div>
        <CampoCodigo rotulo="Código de pareamento" valor={codigo} aoMudar={setCodigo} placeholder="ABCD-EF23" autoFocus
          ajuda="8 letras ou números. O hífen entra sozinho." />
        <Campo rotulo="Nome deste aparelho (opcional)" value={nome} maxLength={40} onChange={(e) => setNome(e.target.value)}
          placeholder="Ex.: Celular do salão 1" ajuda="Aparece na lista de aparelhos do gestor." />
        {erro && <Aviso tom="erro" titulo={erro} />}
        <Botao type="submit" tamanho="xg" cheio disabled={enviando || codigo.replace("-", "").length !== 8}>
          {enviando ? "Pareando…" : "Parear"}<ChevronRight size={22} aria-hidden />
        </Botao>
      </form>
    </main>
  );
}
