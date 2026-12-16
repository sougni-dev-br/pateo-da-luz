import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { forwardRef, useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";

import type { Catalogo as CatalogoDados, ProdutoDoCatalogo } from "../../api/pdv";
import { EmptyState } from "../../design-system";
import { reais } from "../../lib/dinheiro";
import { blocosDoNivel, caminhoAte, grupoEDescendentes, lerQuantidade } from "./grupos";

/** Blocos de grupo por página na faixa de cima: 2 fileiras de 4 no caixa; no celular, 2 de 2. */
export const BLOCOS_POR_PAGINA = 8;
export const BLOCOS_POR_PAGINA_ESTREITA = 4;
const TELA_ESTREITA = "(max-width: 900px)";

function useTelaEstreita() {
  return useSyncExternalStore(
    (avisar) => {
      if (typeof window.matchMedia !== "function") return () => undefined;
      const consulta = window.matchMedia(TELA_ESTREITA);
      consulta.addEventListener("change", avisar);
      return () => consulta.removeEventListener("change", avisar);
    },
    () => typeof window.matchMedia === "function" && window.matchMedia(TELA_ESTREITA).matches,
  );
}

export const semAcento = (texto: string) => texto.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Só dígitos: o operador digitou um código. O Enter então só lança o código exato, nunca um "parecido". */
export const ehCodigo = (termo: string) => /^\d+$/.test(termo.trim());

/** Código exato primeiro, depois atalho exato; depois o nome que começa com o texto; depois o que contém. */
export function buscarProdutos(produtos: ProdutoDoCatalogo[], termo: string): ProdutoDoCatalogo[] {
  const t = semAcento(termo.trim());
  if (!t) return produtos;
  const exato = [
    ...produtos.filter((p) => semAcento(p.codigo) === t),
    ...produtos.filter((p) => semAcento(p.atalho ?? "") === t && semAcento(p.codigo) !== t),
  ];
  const comeca = produtos.filter((p) => !exato.includes(p) && semAcento(p.nome).startsWith(t));
  const contem = produtos.filter((p) => !exato.includes(p) && !comeca.includes(p) && (semAcento(p.nome).includes(t) || semAcento(p.codigo).includes(t)));
  return [...exato, ...comeca, ...contem];
}

type Props = {
  catalogo: CatalogoDados | null;
  erro: string | null;
  desabilitado: boolean;
  /** `quantidade` vem de "3*código" na busca; sem multiplicador, 1. */
  aoEscolher: (produto: ProdutoDoCatalogo, quantidade: number) => void;
  // Busca vazia + Enter: o foco fica aqui depois de cada atalho, então o Enter seguinte lança o rascunho.
  aoEnterVazio?: () => void;
  /** Só para quem pode: liga o modo em que tocar no produto marca ou desmarca "esgotado". */
  aoMarcarEsgotado?: (produto: ProdutoDoCatalogo, esgotado: boolean) => void;
};

export const Catalogo = forwardRef<HTMLInputElement, Props>(function Catalogo({ catalogo, erro, desabilitado, aoEscolher, aoEnterVazio, aoMarcarEsgotado }, buscaRef) {
  const busca = useRef<HTMLInputElement | null>(null);
  // O campo do código fica sempre à mão: a ref de fora (Lançamento) e a daqui apontam para o mesmo campo.
  const guardarBusca = useCallback((el: HTMLInputElement | null) => {
    busca.current = el;
    if (typeof buscaRef === "function") buscaRef(el);
    else if (buscaRef) buscaRef.current = el;
  }, [buscaRef]);
  const [texto, setTexto] = useState("");
  const [semCodigo, setSemCodigo] = useState<string | null>(null);
  const [marcando, setMarcando] = useState(false);
  const [emFalta, setEmFalta] = useState<string | null>(null);
  const [grupo, setGrupo] = useState<string | null>(null);
  const [pagina, setPagina] = useState(0);
  const porPagina = useTelaEstreita() ? BLOCOS_POR_PAGINA_ESTREITA : BLOCOS_POR_PAGINA;
  const { quantidade, termo } = lerQuantidade(texto);

  const produtos = useMemo(() => catalogo?.produtos ?? [], [catalogo]);
  const grupos = useMemo(() => catalogo?.grupos ?? [], [catalogo]);
  // O grupo escolhido pode ter saído do catálogo (desativado): volta ao topo.
  const atual = grupo && grupos.some((g) => g.id === grupo) ? grupo : null;
  const blocos = useMemo(() => blocosDoNivel(grupos, produtos, atual), [grupos, produtos, atual]);
  const paginas = Math.max(1, Math.ceil(blocos.length / porPagina));
  const paginaAtual = Math.min(pagina, paginas - 1);
  const visiveis = blocos.slice(paginaAtual * porPagina, (paginaAtual + 1) * porPagina);
  const trilha = caminhoAte(grupos, atual);

  // Com texto, busca em tudo; sem texto, o grupo escolhido e os subgrupos dele.
  const lista = useMemo(() => {
    if (termo.trim() || !atual) return buscarProdutos(produtos, termo);
    const ids = grupoEDescendentes(grupos, atual);
    return produtos.filter((p) => ids.has(p.categoriaId));
  }, [produtos, grupos, atual, termo]);

  // Depois de entrar ou sair de um grupo, o foco volta ao campo do código (o bloco tocado some da tela).
  const irPara = (id: string | null) => { setGrupo(id); setPagina(0); busca.current?.focus(); };
  const virarPagina = (nova: number, seta: HTMLButtonElement) => {
    setPagina(nova);
    // Na ponta, a seta tocada fica desativada: o foco passa para a outra.
    if (nova === 0 || nova === paginas - 1) {
      const outra = seta.parentElement?.querySelector<HTMLButtonElement>(`.pdv-grupos-seta:not([aria-label="${seta.getAttribute("aria-label")}"])`);
      requestAnimationFrame(() => outra?.focus());
    }
  };
  const escolher = (produto: ProdutoDoCatalogo) => {
    if (marcando && aoMarcarEsgotado) return aoMarcarEsgotado(produto, !produto.esgotado);
    // Pelo código ou pelo Enter também não entra.
    setEmFalta(produto.esgotado ? produto.nome : null);
    if (!produto.esgotado) aoEscolher(produto, quantidade);
    setTexto("");
    setSemCodigo(null);
  };
  const enter = () => {
    if (ehCodigo(termo)) {
      const exato = lista.find((p) => p.codigo === termo.trim() || p.atalho === termo.trim());
      if (exato) escolher(exato);
      else setSemCodigo(termo.trim());
      return;
    }
    if (lista[0]) escolher(lista[0]);
  };

  return (
    <section className="pdv-catalogo" aria-label="Produtos">
      <label className="pdv-busca">
        <Search size={16} aria-hidden />
        <span className="sr-only">Buscar produto pelo código, nome ou atalho; 3*código lança 3; atalho F9</span>
        <input
          ref={guardarBusca} value={texto} onChange={(e) => { setTexto(e.target.value); setSemCodigo(null); setEmFalta(null); }} placeholder="Código (F9)  nome ou atalho · 3*12 lança 3" aria-keyshortcuts="F9" disabled={desabilitado}
          onKeyDown={(e) => {
            if (e.key === "Enter" && termo.trim()) { e.preventDefault(); e.stopPropagation(); enter(); }
            else if (e.key === "Enter" && !texto.trim() && aoEnterVazio) { e.preventDefault(); e.stopPropagation(); aoEnterVazio(); }
            if (e.key === "Escape" && texto) { e.stopPropagation(); setTexto(""); }
          }}
          aria-describedby="pdv-busca-dica"
        />
      </label>
      <p id="pdv-busca-dica" className="sr-only">Enter lança o primeiro resultado; com a busca vazia, lança o rascunho na conta.</p>
      {semCodigo && <p className="pdv-erro" role="alert">Nenhum produto à venda com o código {semCodigo}.</p>}
      {quantidade > 1 && <p className="pdv-quantidade-pedida" role="status">Quantidade: {quantidade}. Toque no produto ou digite o código.</p>}
      {grupos.length > 0 && (
        <nav className="pdv-grupos" aria-label="Grupos">
          {trilha.length > 0 && (
            <ol className="pdv-grupos-trilha">
              <li><button type="button" onClick={() => irPara(null)}>Todos</button></li>
              {trilha.map((g, i) => (
                <li key={g.id}>
                  {i === trilha.length - 1
                    ? <span aria-current="location">{g.nome}</span>
                    : <button type="button" onClick={() => irPara(g.id)}>{g.nome}</button>}
                </li>
              ))}
            </ol>
          )}
          {blocos.length > 0 && (
            <div className="pdv-grupos-faixa">
              {paginas > 1 && (
                <button type="button" className="pdv-grupos-seta" aria-label="Grupos anteriores" disabled={paginaAtual === 0} onClick={(e) => virarPagina(paginaAtual - 1, e.currentTarget)}>
                  <ChevronLeft size={20} aria-hidden />
                </button>
              )}
              <ul className="pdv-grupos-blocos">
                {visiveis.map((g) => (
                  <li key={g.id}>
                    <button type="button" className={`pdv-grupo${g.cor ? " pdv-grupo-colorido" : ""}`} style={g.cor ? { ["--cor-grupo" as string]: g.cor } : undefined}
                      onClick={() => irPara(g.id)} aria-label={`Grupo ${g.codigo}: ${g.nome}`}>
                      <span className="pdv-grupo-codigo" aria-hidden>{g.codigo}</span>
                      <span className="pdv-grupo-nome">{g.nome}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {paginas > 1 && (
                <button type="button" className="pdv-grupos-seta" aria-label="Próximos grupos" disabled={paginaAtual >= paginas - 1} onClick={(e) => virarPagina(paginaAtual + 1, e.currentTarget)}>
                  <ChevronRight size={20} aria-hidden />
                </button>
              )}
            </div>
          )}
          {paginas > 1 && <p className="pdv-grupos-pagina" aria-live="polite">Página {paginaAtual + 1} de {paginas}</p>}
        </nav>
      )}
      {emFalta && <p className="pdv-erro" role="alert">{emFalta} está esgotado.</p>}
      {erro && <p className="pdv-erro" role="alert">{erro}</p>}
      {aoMarcarEsgotado && (
        <p className="pdv-esgotados">
          <button type="button" className="pdv-link" aria-pressed={marcando} onClick={() => { setMarcando((v) => !v); setEmFalta(null); }}>{marcando ? "Pronto" : "Marcar esgotados"}</button>
          {marcando && <span className="pdv-muted"> Toque no produto para marcar ou liberar.</span>}
        </p>
      )}
      {catalogo && catalogo.produtos.length === 0 && <EmptyState title="Nenhum produto no PDV" description="Cadastre os produtos de venda em PDV › Cadastros." />}
      {catalogo && catalogo.produtos.length > 0 && lista.length === 0 && <p className="pdv-muted">Nada encontrado para “{termo}”.</p>}
      <ul className="pdv-produtos">
        {lista.map((p, i) => (
          <li key={p.id}>
            <button type="button" className={`pdv-produto${i === 0 && termo.trim() ? " pdv-produto-primeiro" : ""}${p.esgotado ? " pdv-produto-esgotado" : ""}`} disabled={desabilitado || (p.esgotado && !marcando)} onClick={() => escolher(p)}>
              <span className="pdv-produto-nome">{p.nome}{p.esgotado && <small className="pdv-item-status">Esgotado</small>}</span>
              <span className="pdv-produto-meta">{p.atalho ? <kbd>{p.atalho}</kbd> : null}<span>{p.codigo}</span></span>
              <strong>{reais(p.preco)}{p.tipo === "PESO" ? "/kg" : ""}</strong>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
});
