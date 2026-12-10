import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, test, vi } from "vitest";

import { pdv, type CadastrosDoPdv as Dados } from "../../../api/pdv";
import { CadastrosDoPdv, numeroDeMesa, proximaMesaLivre } from "../CadastrosDoPdv";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: {
    cadastros: vi.fn(), salvar: vi.fn(), mesasEmLote: vi.fn(),
    // Pessoa do PDV que edita os cadastros (dados fictícios).
    eu: vi.fn(async () => {
      const acoes = { view: true, create: true, edit: true, delete: false, approve: false, admin: false };
      const nada = { ...acoes, view: false, create: false, edit: false };
      return { pessoa: { id: "p1", nome: "Pessoa de teste" }, papel: null, contaDoErpId: "u1", permissoes: { pdv: nada, "pdv-turno": nada, "pdv-supervisao": nada, "pdv-cadastros": acoes, "pdv-fiscal": nada, "pdv-relatorios": nada } };
    }),
  },
}));
const mesa = (numero: number) => ({ id: `m${numero}`, numero, nome: null, capacidade: null, ativa: true });
const dados = (numeros: number[]) => ({
  produtos: [], mesas: numeros.map(mesa), modificadores: [], tabelas: [], terminais: [], categorias: [], pontosCaixa: [], ambientes: [], configuracao: {},
}) as unknown as Dados;

function abrirMesas(numeros: number[]) {
  vi.mocked(pdv.cadastros).mockResolvedValue(dados(numeros));
  render(
    <MemoryRouter initialEntries={["/pdv/cadastros?aba=mesas"]}>
      <CadastrosDoPdv />
    </MemoryRouter>,
  );
}

afterEach(() => vi.clearAllMocks());

describe("número da mesa", () => {
  test("de 1 a 999: cabe salão com mais de 300 mesas", () => {
    expect(numeroDeMesa("1")).toBe(1);
    expect(numeroDeMesa("350")).toBe(350);
    expect(numeroDeMesa("999")).toBe(999);
    expect(numeroDeMesa("0")).toBeNull();
    expect(numeroDeMesa("1000")).toBeNull();
    expect(numeroDeMesa("")).toBeNull();
  });
  test("sugere o primeiro número livre; nenhum quando as 999 existem", () => {
    expect(proximaMesaLivre([])).toBe(1);
    expect(proximaMesaLivre([1, 2, 4])).toBe(3);
    expect(proximaMesaLivre(Array.from({ length: 100 }, (_, i) => i + 1))).toBe(101);
    expect(proximaMesaLivre(Array.from({ length: 999 }, (_, i) => i + 1))).toBeNull();
  });
});

describe("cadastro de mesas", () => {
  test("mesa nova acima de 999 é recusada antes de ir ao servidor", async () => {
    abrirMesas([1, 2]);
    fireEvent.click(await screen.findByRole("button", { name: "Novo" }));
    const numero = screen.getByLabelText("Número (1 a 999)");
    expect(numero).toHaveValue("3");
    fireEvent.change(numero, { target: { value: "1500" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(await screen.findByText("O número da mesa vai de 1 a 999.")).toBeInTheDocument();
    expect(pdv.salvar).not.toHaveBeenCalled();
  });

  test("em lote: manda a faixa e mostra quantas foram criadas", async () => {
    vi.mocked(pdv.mesasEmLote).mockResolvedValue({ criadas: 98, jaExistiam: 2 });
    abrirMesas([1, 2]);
    fireEvent.click(await screen.findByRole("button", { name: "Cadastrar várias" }));
    // Começa na primeira livre e sem fim: a pessoa escolhe até onde vai.
    expect(screen.getByLabelText("Da mesa")).toHaveValue("3");
    expect(screen.getByLabelText("Até a mesa")).toHaveValue("");
    fireEvent.change(screen.getByLabelText("Da mesa"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("Até a mesa"), { target: { value: "100" } });
    fireEvent.change(screen.getByLabelText("Lugares (opcional)"), { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(pdv.mesasEmLote).toHaveBeenCalledWith({ de: 1, ate: 100, capacidade: 4 }));
    expect(await screen.findByText("98 mesas criadas; 2 já existiam e ficaram como estavam.")).toBeInTheDocument();
    expect(pdv.cadastros).toHaveBeenCalledTimes(2);
  });

  test("em lote: faixa invertida ou acima de 999 não vai ao servidor", async () => {
    abrirMesas([]);
    fireEvent.click(await screen.findByRole("button", { name: "Cadastrar várias" }));
    fireEvent.change(screen.getByLabelText("Da mesa"), { target: { value: "20" } });
    fireEvent.change(screen.getByLabelText("Até a mesa"), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(await screen.findByText("O número inicial não pode passar do final.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Até a mesa"), { target: { value: "1200" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    // A frase aparece na dica do formulário e no aviso de erro.
    await waitFor(() => expect(screen.getAllByText("As mesas vão de 1 a 999.")).toHaveLength(2));
    expect(pdv.mesasEmLote).not.toHaveBeenCalled();
  });
});

describe("cadastro de mesas: troca de formulário", () => {
  test("editar uma mesa com o lote aberto fecha o lote e mostra a edição", async () => {
    abrirMesas([1, 2]);
    fireEvent.click(await screen.findByRole("button", { name: "Cadastrar várias" }));
    fireEvent.click(screen.getByRole("button", { name: "Editar Mesa 2" }));
    expect(screen.queryByRole("form", { name: "Cadastrar várias mesas" })).not.toBeInTheDocument();
    expect(screen.getByRole("form", { name: "Editar mesa 2" })).toBeInTheDocument();
  });
});
