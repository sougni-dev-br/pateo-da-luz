import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, test, vi } from "vitest";

import { pdv, type CadastrosDoPdv as Dados } from "../../../api/pdv";
import { SessionContext, type SessionContextValue } from "../../../context/SessionContext";
import { CadastrosDoPdv, numeroDeMesa, proximaMesaLivre } from "../CadastrosDoPdv";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: { cadastros: vi.fn(), salvar: vi.fn(), mesasEmLote: vi.fn() },
}));
vi.mock("../../../lib/permissions", async (original) => ({
  ...(await original<typeof import("../../../lib/permissions")>()),
  hasPermission: () => true,
}));

const SESSAO = { user: { id: "u1", name: "Pessoa de teste" }, setUser: () => undefined } as unknown as SessionContextValue;
const mesa = (numero: number) => ({ id: `m${numero}`, numero, nome: null, capacidade: null, ativa: true });
const dados = (numeros: number[]) => ({
  produtos: [], mesas: numeros.map(mesa), modificadores: [], tabelas: [], terminais: [], categorias: [], pontosCaixa: [], configuracao: {},
}) as unknown as Dados;

function abrirMesas(numeros: number[]) {
  vi.mocked(pdv.cadastros).mockResolvedValue(dados(numeros));
  render(
    <MemoryRouter initialEntries={["/pdv/cadastros?aba=mesas"]}>
      <SessionContext.Provider value={SESSAO}><CadastrosDoPdv /></SessionContext.Provider>
    </MemoryRouter>,
  );
}

afterEach(() => vi.clearAllMocks());

describe("número da mesa", () => {
  test("só de 1 a 100", () => {
    expect(numeroDeMesa("1")).toBe(1);
    expect(numeroDeMesa("100")).toBe(100);
    expect(numeroDeMesa("0")).toBeNull();
    expect(numeroDeMesa("101")).toBeNull();
    expect(numeroDeMesa("")).toBeNull();
  });
  test("sugere o primeiro número livre; nenhum quando as 100 existem", () => {
    expect(proximaMesaLivre([])).toBe(1);
    expect(proximaMesaLivre([1, 2, 4])).toBe(3);
    expect(proximaMesaLivre(Array.from({ length: 100 }, (_, i) => i + 1))).toBeNull();
  });
});

describe("cadastro de mesas", () => {
  test("mesa nova acima de 100 é recusada antes de ir ao servidor", async () => {
    abrirMesas([1, 2]);
    fireEvent.click(await screen.findByRole("button", { name: "Novo" }));
    const numero = screen.getByLabelText("Número (1 a 100)");
    expect(numero).toHaveValue("3");
    fireEvent.change(numero, { target: { value: "150" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(await screen.findByText("O número da mesa vai de 1 a 100.")).toBeInTheDocument();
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

  test("em lote: faixa invertida ou acima de 100 não vai ao servidor", async () => {
    abrirMesas([]);
    fireEvent.click(await screen.findByRole("button", { name: "Cadastrar várias" }));
    fireEvent.change(screen.getByLabelText("Da mesa"), { target: { value: "20" } });
    fireEvent.change(screen.getByLabelText("Até a mesa"), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(await screen.findByText("O número inicial não pode passar do final.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Até a mesa"), { target: { value: "120" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    // A frase aparece na dica do formulário e no aviso de erro.
    await waitFor(() => expect(screen.getAllByText("As mesas vão de 1 a 100.")).toHaveLength(2));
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
