// Lote 10: na gestão do aparelho, achar o produto sem rolar a lista. A tela do ERP fica como era.
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, test, vi } from "vitest";

import { pdv, type CadastrosDoPdv as Dados } from "../../../api/pdv";
import { CadastrosDoPdv } from "../CadastrosDoPdv";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: {
    cadastros: vi.fn(), salvar: vi.fn(),
    eu: vi.fn(async () => {
      const acoes = { view: true, create: true, edit: true, delete: false, approve: false, admin: false };
      return { pessoa: { id: "p1", nome: "Pessoa de teste" }, papel: null, contaDoErpId: "u1", permissoes: { "pdv-cadastros": acoes } };
    }),
  },
}));

const produto = (codigo: string, nome: string, categoria: string, atalho: string | null = null) => (
  { id: `p${codigo}`, codigo, nome, categoria, categoriaId: "g", tipo: "UNITARIO", precoBase: "10.00", ativo: true, atalho, producaoAtiva: false, ambienteProducaoId: null }
);
const dados = {
  produtos: [produto("1", "Feijão tropeiro", "Pratos"), produto("12", "Suco natural", "Bebidas", "sn"), produto("3", "Pudim", "Sobremesas")],
  mesas: [], modificadores: [], tabelas: [], terminais: [], categorias: [], categoriasDoPdv: [], pontosCaixa: [], ambientes: [], configuracao: {},
} as unknown as Dados;

async function abrir(noAparelho: boolean) {
  vi.mocked(pdv.cadastros).mockResolvedValue(dados);
  render(<MemoryRouter><CadastrosDoPdv noAparelho={noAparelho} /></MemoryRouter>);
  await screen.findByText("Pudim");
}
const buscar = (termo: string) => fireEvent.change(screen.getByLabelText("Buscar produto"), { target: { value: termo } });
const naTela = () => ["Feijão tropeiro", "Suco natural", "Pudim"].filter((n) => screen.queryByText(n));

afterEach(() => vi.clearAllMocks());

describe("busca de produtos no aparelho", () => {
  test("acha por nome sem acento, código exato, atalho e grupo; limpar devolve tudo", async () => {
    await abrir(true);
    buscar("feijao");
    expect(naTela()).toEqual(["Feijão tropeiro"]);
    buscar("1");
    expect(naTela()).toEqual(["Feijão tropeiro"]);
    buscar("SN");
    expect(naTela()).toEqual(["Suco natural"]);
    buscar("sobremesa");
    expect(naTela()).toEqual(["Pudim"]);
    buscar("");
    expect(naTela()).toHaveLength(3);
  });

  test("sem resultado, diz que não achou", async () => {
    await abrir(true);
    buscar("lasanha");
    expect(naTela()).toEqual([]);
    expect(screen.getByRole("status")).toHaveTextContent("Nenhum produto encontrado");
  });

  test("no ERP não há campo de busca", async () => {
    await abrir(false);
    expect(screen.queryByLabelText("Buscar produto")).toBeNull();
  });
});
