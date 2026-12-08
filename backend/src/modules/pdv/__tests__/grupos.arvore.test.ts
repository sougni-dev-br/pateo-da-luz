import { describe, expect, test } from "vitest";

import { caminhos, emOrdemDeArvore } from "../categorias.service.js";

const g = (id: string, nome: string, paiId: string | null = null, ordem = 0) => ({ id, nome, paiId, ordem });

describe("grupos do PDV em árvore", () => {
  test("o caminho junta os nomes de cima para baixo, sem limite de níveis", () => {
    const mapa = caminhos([g("b", "Bebidas"), g("c", "Cervejas", "b"), g("a", "Artesanais", "c")]);
    expect(mapa.get("a")).toBe("Bebidas › Cervejas › Artesanais");
    expect(mapa.get("b")).toBe("Bebidas");
  });

  test("um ciclo (que o serviço impede) não trava o caminho", () => {
    const mapa = caminhos([g("x", "X", "y"), g("y", "Y", "x")]);
    expect(mapa.get("x")).toBe("Y › X");
  });

  test("a ordem da árvore põe cada grupo antes dos seus subgrupos, irmãos por ordem e nome", () => {
    const lista = emOrdemDeArvore([
      g("cerv", "Cervejas", "beb", 2), g("beb", "Bebidas", null, 2), g("pratos", "Pratos", null, 1),
      g("suco", "Sucos", "beb", 1), g("agua", "Águas", "beb", 1),
    ]);
    expect(lista.map((x) => `${x.nivel}:${x.nome}`)).toEqual(["0:Pratos", "0:Bebidas", "1:Águas", "1:Sucos", "1:Cervejas"]);
  });

  test("grupo cujo pai ficou fora da lista sobe para o topo", () => {
    expect(emOrdemDeArvore([g("f", "Filho", "inativo")]).map((x) => x.nivel)).toEqual([0]);
  });
});
