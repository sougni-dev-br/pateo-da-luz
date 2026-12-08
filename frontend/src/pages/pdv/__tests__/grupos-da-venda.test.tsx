// Grupos em árvore na tela de venda: blocos por nível, trilha, páginas, e "3*código" lança 3. Dados fictícios.
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

import type { Catalogo as Dados, GrupoDoCatalogo, ProdutoDoCatalogo } from "../../../api/pdv";
import { BLOCOS_POR_PAGINA, Catalogo } from "../Catalogo";
import { blocosDoNivel, caminhoAte, grupoEDescendentes, lerQuantidade } from "../grupos";

const grupo = (id: string, codigo: number, nome: string, paiId: string | null = null, cor: string | null = null): GrupoDoCatalogo => ({ id, codigo, nome, paiId, cor });
const produto = (id: string, codigo: string, nome: string, categoriaId: string): ProdutoDoCatalogo => ({
  id, codigo, nome, categoriaId, categoria: "", tipo: "UNITARIO", atalho: null, preco: "10.00", tabela: null,
});

const grupos = [
  grupo("pratos", 1, "Pratos", null, "#B5452E"), grupo("beb", 2, "Bebidas", null, "#1F7A8C"),
  grupo("cerv", 3, "Cervejas", "beb"), grupo("art", 4, "Artesanais", "cerv"), grupo("vazio", 5, "Sem produto"),
];
const produtos = [
  produto("p1", "1", "Prato do dia", "pratos"), produto("p2", "2", "Suco de laranja", "beb"),
  produto("p3", "12", "Cerveja lager", "cerv"), produto("p4", "13", "IPA artesanal", "art"),
];
const dados: Dados = { produtos, grupos, modificadores: [], credenciadoras: [] };

describe("funções dos grupos", () => {
  test("descendentes em qualquer nível e o caminho até o grupo", () => {
    expect([...grupoEDescendentes(grupos, "beb")].sort()).toEqual(["art", "beb", "cerv"]);
    expect(caminhoAte(grupos, "art").map((g) => g.nome)).toEqual(["Bebidas", "Cervejas", "Artesanais"]);
    expect(caminhoAte(grupos, null)).toEqual([]);
  });

  test("o nível só mostra grupo com produto nele ou abaixo; pai fora da lista conta como topo", () => {
    expect(blocosDoNivel(grupos, produtos, null).map((g) => g.id)).toEqual(["pratos", "beb"]);
    expect(blocosDoNivel(grupos, produtos, "beb").map((g) => g.id)).toEqual(["cerv"]);
    expect(blocosDoNivel([grupo("orfao", 9, "Órfão", "sumiu")], [produto("x", "9", "X", "orfao")], null).map((g) => g.id)).toEqual(["orfao"]);
  });

  test("quantidade: 3*12, 3 * 12 e 3* sozinho; sem asterisco é 1", () => {
    expect(lerQuantidade("3*12")).toEqual({ quantidade: 3, termo: "12" });
    expect(lerQuantidade(" 3 * suco ")).toEqual({ quantidade: 3, termo: "suco" });
    expect(lerQuantidade("3*")).toEqual({ quantidade: 3, termo: "" });
    expect(lerQuantidade("2x-burguer")).toEqual({ quantidade: 1, termo: "2x-burguer" });
    expect(lerQuantidade("0*12")).toEqual({ quantidade: 1, termo: "0*12" });
  });
});

describe("Catálogo com grupos", () => {
  const abrir = (aoEscolher = vi.fn(), catalogo: Dados = dados) => {
    render(<Catalogo catalogo={catalogo} erro={null} desabilitado={false} aoEscolher={aoEscolher} />);
    return aoEscolher;
  };
  const blocos = () => within(screen.getByRole("navigation", { name: "Grupos" })).queryAllByRole("button", { name: /^Grupo \d+:/ }).map((b) => b.textContent);
  const nomes = () => screen.getAllByRole("button").filter((b) => b.classList.contains("pdv-produto")).map((b) => b.querySelector(".pdv-produto-nome")?.textContent);

  test("entra no grupo, mostra os subgrupos e os produtos dele e de baixo; a trilha volta", () => {
    abrir();
    expect(blocos()).toEqual(["1Pratos", "2Bebidas"]);
    expect(nomes()).toHaveLength(4);
    fireEvent.click(screen.getByRole("button", { name: "Grupo 2: Bebidas" }));
    expect(blocos()).toEqual(["3Cervejas"]);
    expect(nomes()).toEqual(["Suco de laranja", "Cerveja lager", "IPA artesanal"]);
    fireEvent.click(screen.getByRole("button", { name: "Grupo 3: Cervejas" }));
    fireEvent.click(screen.getByRole("button", { name: "Grupo 4: Artesanais" }));
    expect(screen.getByText("Artesanais", { selector: "[aria-current]" })).toBeTruthy();
    expect(nomes()).toEqual(["IPA artesanal"]);
    fireEvent.click(screen.getByRole("button", { name: "Bebidas" }));
    expect(blocos()).toEqual(["3Cervejas"]);
    fireEvent.click(screen.getByRole("button", { name: "Todos" }));
    expect(blocos()).toEqual(["1Pratos", "2Bebidas"]);
  });

  test("bloco com cor leva a cor; sem cor, o padrão", () => {
    abrir();
    const pratos = screen.getByRole("button", { name: "Grupo 1: Pratos" });
    expect(pratos.className).toContain("pdv-grupo-colorido");
    expect(pratos.style.getPropertyValue("--cor-grupo")).toBe("#B5452E");
  });

  test("mais de uma página de grupos: setas andam e param nas pontas", () => {
    const muitos = Array.from({ length: BLOCOS_POR_PAGINA + 2 }, (_, i) => grupo(`g${i}`, i + 1, `Grupo ${i + 1}`));
    abrir(vi.fn(), { ...dados, grupos: muitos, produtos: muitos.map((g, i) => produto(`p${i}`, String(i + 1), `Produto ${i + 1}`, g.id)) });
    expect(blocos()).toHaveLength(BLOCOS_POR_PAGINA);
    expect((screen.getByRole("button", { name: "Grupos anteriores" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Próximos grupos" }));
    expect(blocos()).toHaveLength(2);
    expect(screen.getByText("Página 2 de 2")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Próximos grupos" }) as HTMLButtonElement).disabled).toBe(true);
  });

  test("3*código + Enter lança 3 do produto; 3* e toque no produto também", () => {
    const aoEscolher = abrir();
    const busca = screen.getByRole("textbox", { name: /buscar produto/i });
    fireEvent.change(busca, { target: { value: "3*12" } });
    expect(screen.getByRole("status").textContent).toMatch(/Quantidade: 3/);
    fireEvent.keyDown(busca, { key: "Enter" });
    expect(aoEscolher).toHaveBeenLastCalledWith(expect.objectContaining({ id: "p3" }), 3);
    expect((busca as HTMLInputElement).value).toBe("");
    fireEvent.change(busca, { target: { value: "2*" } });
    fireEvent.click(screen.getByRole("button", { name: /Suco de laranja/ }));
    expect(aoEscolher).toHaveBeenLastCalledWith(expect.objectContaining({ id: "p2" }), 2);
  });

  test("código manda: vence o atalho igual e, sem código exato, o Enter não lança um parecido", () => {
    const aoEscolher = vi.fn();
    const comAtalho = { ...dados, produtos: [...produtos, { ...produto("p9", "99", "Antigo com atalho 12", "pratos"), atalho: "12" }, produto("p10", "112", "Água 1200 ml", "beb")] };
    abrir(aoEscolher, comAtalho);
    const busca = screen.getByRole("textbox", { name: /buscar produto/i });
    fireEvent.change(busca, { target: { value: "12" } });
    fireEvent.keyDown(busca, { key: "Enter" });
    expect(aoEscolher).toHaveBeenLastCalledWith(expect.objectContaining({ id: "p3" }), 1);
    fireEvent.change(busca, { target: { value: "3*77" } });
    fireEvent.keyDown(busca, { key: "Enter" });
    expect(aoEscolher).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert").textContent).toMatch(/Nenhum produto à venda com o código 77/);
  });

  test("ao entrar num grupo, o foco volta ao campo do código", () => {
    abrir();
    const bloco = screen.getByRole("button", { name: "Grupo 2: Bebidas" });
    bloco.focus();
    fireEvent.click(bloco);
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: /buscar produto/i }));
  });

  test("com texto, a busca vale para todos os grupos", () => {
    abrir();
    fireEvent.click(screen.getByRole("button", { name: "Grupo 1: Pratos" }));
    fireEvent.change(screen.getByRole("textbox", { name: /buscar produto/i }), { target: { value: "ipa" } });
    expect(nomes()).toEqual(["IPA artesanal"]);
  });

  test("sem grupos no catálogo, não há faixa de grupos", () => {
    abrir(vi.fn(), { ...dados, grupos: undefined });
    expect(screen.queryByRole("navigation", { name: "Grupos" })).toBeNull();
    expect(nomes()).toHaveLength(4);
  });
});
