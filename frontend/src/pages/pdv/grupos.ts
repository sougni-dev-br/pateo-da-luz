// Grupos da venda em árvore (PdvCategoria): cores do bloco e navegação. Sem React: usado pela venda e pelo cadastro.
import type { GrupoDoCatalogo, ProdutoDoCatalogo } from "../../api/pdv";

/** Cores do bloco do grupo na tela de venda. Escuras o bastante para o texto branco do código ler bem. */
export const CORES_DOS_GRUPOS = [
  { valor: "#1F7A8C", nome: "Petróleo" },
  { valor: "#2F5D9A", nome: "Azul" },
  { valor: "#3F7D3A", nome: "Verde" },
  { valor: "#8C5A1F", nome: "Caramelo" },
  { valor: "#B5452E", nome: "Telha" },
  { valor: "#A33B6B", nome: "Vinho" },
  { valor: "#5B4B8A", nome: "Ameixa" },
  { valor: "#5F6368", nome: "Grafite" },
] as const;

/** Os ids deste grupo e de todos os subgrupos dele, em qualquer nível. */
export function grupoEDescendentes(grupos: GrupoDoCatalogo[], id: string): Set<string> {
  const ids = new Set([id]);
  for (let mudou = true; mudou;) {
    mudou = false;
    for (const g of grupos) {
      if (g.paiId && ids.has(g.paiId) && !ids.has(g.id)) { ids.add(g.id); mudou = true; }
    }
  }
  return ids;
}

/** Do topo até o grupo, para a trilha "Todos › Bebidas › Cervejas". Pai fora da lista encerra o caminho. */
export function caminhoAte(grupos: GrupoDoCatalogo[], id: string | null): GrupoDoCatalogo[] {
  const porId = new Map(grupos.map((g) => [g.id, g]));
  const caminho: GrupoDoCatalogo[] = [];
  for (let atual = id ? porId.get(id) : undefined; atual && !caminho.includes(atual); atual = atual.paiId ? porId.get(atual.paiId) : undefined) {
    caminho.unshift(atual);
  }
  return caminho;
}

/**
 * Os blocos de um nível: os subgrupos de `paiId` (null = topo) que têm produto à venda neles ou abaixo. Grupo cujo
 * pai não está na lista (desativado) conta como do topo.
 */
export function blocosDoNivel(grupos: GrupoDoCatalogo[], produtos: ProdutoDoCatalogo[], paiId: string | null): GrupoDoCatalogo[] {
  const ids = new Set(grupos.map((g) => g.id));
  const comProduto = new Set(produtos.map((p) => p.categoriaId));
  return grupos.filter((g) => {
    const pai = g.paiId && ids.has(g.paiId) ? g.paiId : null;
    if (pai !== paiId) return false;
    for (const d of grupoEDescendentes(grupos, g.id)) if (comProduto.has(d)) return true;
    return false;
  });
}

/** "3*12" ou "3 * 12": lança 3 do que vier depois. Só o asterisco: "x" aparece em nome de produto (X-Burguer).
 * "3*" sozinho deixa a quantidade pronta para o próximo toque no produto. */
export function lerQuantidade(texto: string): { quantidade: number; termo: string } {
  const m = /^\s*(\d{1,3})\s*\*\s*(.*)$/.exec(texto);
  if (!m) return { quantidade: 1, termo: texto };
  const quantidade = Number(m[1]);
  return quantidade >= 1 ? { quantidade, termo: m[2].trim() } : { quantidade: 1, termo: texto };
}
