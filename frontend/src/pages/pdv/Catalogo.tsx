import { Search } from "lucide-react";
import { forwardRef, useMemo, useState } from "react";

import type { Catalogo as CatalogoDados, ProdutoDoCatalogo } from "../../api/pdv";
import { EmptyState } from "../../design-system";
import { reais } from "../../lib/dinheiro";

const semAcento = (texto: string) => texto.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Atalho ou código exato primeiro; depois o nome que começa com o texto; depois o que contém. */
export function buscarProdutos(produtos: ProdutoDoCatalogo[], termo: string): ProdutoDoCatalogo[] {
  const t = semAcento(termo.trim());
  if (!t) return produtos;
  const exato = produtos.filter((p) => semAcento(p.atalho ?? "") === t || semAcento(p.codigo) === t);
  const comeca = produtos.filter((p) => !exato.includes(p) && semAcento(p.nome).startsWith(t));
  const contem = produtos.filter((p) => !exato.includes(p) && !comeca.includes(p) && (semAcento(p.nome).includes(t) || semAcento(p.codigo).includes(t)));
  return [...exato, ...comeca, ...contem];
}

type Props = {
  catalogo: CatalogoDados | null;
  erro: string | null;
  desabilitado: boolean;
  aoEscolher: (produto: ProdutoDoCatalogo) => void;
  // Busca vazia + Enter: o foco fica aqui depois de cada atalho, então o Enter seguinte lança o rascunho.
  aoEnterVazio?: () => void;
};

export const Catalogo = forwardRef<HTMLInputElement, Props>(function Catalogo({ catalogo, erro, desabilitado, aoEscolher, aoEnterVazio }, buscaRef) {
  const [termo, setTermo] = useState("");
  const [categoria, setCategoria] = useState<string | null>(null);

  const categorias = useMemo(() => {
    const mapa = new Map<string, string>();
    for (const p of catalogo?.produtos ?? []) mapa.set(p.categoriaId, p.categoria);
    return [...mapa].map(([id, nome]) => ({ id, nome }));
  }, [catalogo]);

  const lista = useMemo(() => {
    const base = (catalogo?.produtos ?? []).filter((p) => !categoria || termo || p.categoriaId === categoria);
    return buscarProdutos(base, termo);
  }, [catalogo, categoria, termo]);

  const escolher = (produto: ProdutoDoCatalogo) => {
    aoEscolher(produto);
    setTermo("");
  };

  return (
    <section className="pdv-catalogo" aria-label="Produtos">
      <label className="pdv-busca">
        <Search size={16} aria-hidden />
        <span className="sr-only">Buscar produto por nome, código ou atalho</span>
        <input
          ref={buscaRef} value={termo} onChange={(e) => setTermo(e.target.value)} placeholder="Buscar ( / )  nome, código ou atalho" disabled={desabilitado}
          onKeyDown={(e) => {
            if (e.key === "Enter" && lista[0] && termo.trim()) { e.preventDefault(); e.stopPropagation(); escolher(lista[0]); }
            else if (e.key === "Enter" && !termo.trim() && aoEnterVazio) { e.preventDefault(); e.stopPropagation(); aoEnterVazio(); }
            if (e.key === "Escape" && termo) { e.stopPropagation(); setTermo(""); }
          }}
          aria-describedby="pdv-busca-dica"
        />
      </label>
      <p id="pdv-busca-dica" className="sr-only">Enter lança o primeiro resultado; com a busca vazia, lança o rascunho na conta.</p>
      {categorias.length > 1 && (
        <div className="pdv-categorias" role="group" aria-label="Categorias">
          <button type="button" aria-pressed={categoria === null} onClick={() => setCategoria(null)}>Todas</button>
          {categorias.map((c) => <button key={c.id} type="button" aria-pressed={categoria === c.id} onClick={() => setCategoria(c.id)}>{c.nome}</button>)}
        </div>
      )}
      {erro && <p className="pdv-erro" role="alert">{erro}</p>}
      {catalogo && catalogo.produtos.length === 0 && <EmptyState title="Nenhum produto no PDV" description="Cadastre os produtos de venda em PDV › Cadastros." />}
      {catalogo && catalogo.produtos.length > 0 && lista.length === 0 && <p className="pdv-muted">Nada encontrado para “{termo}”.</p>}
      <ul className="pdv-produtos">
        {lista.map((p, i) => (
          <li key={p.id}>
            <button type="button" className={`pdv-produto${i === 0 && termo.trim() ? " pdv-produto-primeiro" : ""}`} disabled={desabilitado} onClick={() => escolher(p)}>
              <span className="pdv-produto-nome">{p.nome}</span>
              <span className="pdv-produto-meta">{p.atalho ? <kbd>{p.atalho}</kbd> : null}<span>{p.codigo}</span></span>
              <strong>{reais(p.preco)}{p.tipo === "PESO" ? "/kg" : ""}</strong>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
});
