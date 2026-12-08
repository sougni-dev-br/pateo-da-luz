// A1 (g): categorias próprias do PDV e a tela fiscal pela pessoa do PDV (GET /pdv/eu), não pela conta do ERP.
// A1 (h): a tela fiscal também na gestão do aparelho, sem o ERP.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { AppUser } from "../../../api/client";
import { pdv, type Acoes, type CadastrosDoPdv as Dados, type EuNoPdv, type MapaDePermissoes } from "../../../api/pdv";
import { pdvFiscal, type CadastrosFiscais } from "../../../api/pdvFiscal";
import { CadastrosDoPdv } from "../CadastrosDoPdv";
import { FiscalDoPdv } from "../fiscal/FiscalDoPdv";

// Dados fictícios.
const NADA: Acoes = { view: false, create: false, edit: false, delete: false, approve: false, admin: false };
const VER: Acoes = { ...NADA, view: true };
const TUDO: Acoes = { view: true, create: true, edit: true, delete: true, approve: true, admin: true };
const euCom = (m: Partial<MapaDePermissoes>): EuNoPdv => ({
  pessoa: { id: "pessoa-eu", nome: "Gestora Fictícia" }, papel: { id: "papel-1", nome: "Gerente" }, contaDoErpId: "conta-eu",
  permissoes: { pdv: NADA, "pdv-turno": NADA, "pdv-supervisao": NADA, "pdv-cadastros": NADA, "pdv-fiscal": NADA, ...m },
});

/** Conta do ERP com tudo no PDV: depois da A1, não libera nada dentro do PDV. */
const contaDoErpComTudo = {
  id: "conta-eu", name: "Gestora Fictícia", email: "gestora@exemplo.test", role: "ADMIN",
  modulePermissions: Object.fromEntries(["pdv", "pdv-turno", "pdv-supervisao", "pdv-cadastros", "pdv-fiscal"].map((c) => [c, TUDO])),
} as unknown as AppUser;
vi.mock("../../../context/SessionContext", () => ({ useSession: () => ({ user: contaDoErpComTudo, setUser: () => undefined }) }));

const cadastros: Dados = {
  produtos: [], mesas: [], modificadores: [], tabelas: [], terminais: [], pontosCaixa: [], configuracao: null,
  categorias: [{ id: "cat-1", name: "Bebidas" }],
  categoriasDoPdv: [
    { id: "cat-1", nome: "Bebidas", ordem: 1, ativa: true, veioDoErp: true, produtos: 3 },
    { id: "cat-2", nome: "Sobremesas", ordem: 2, ativa: false, veioDoErp: false, produtos: 0 },
  ],
};

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: { eu: vi.fn(), cadastros: vi.fn(), salvar: vi.fn(async () => ({})) },
}));
vi.mock("../../../api/pdvFiscal", async (original) => ({
  ...(await original<typeof import("../../../api/pdvFiscal")>()),
  pdvFiscal: { cadastros: vi.fn(), ligarEmissao: vi.fn() },
}));

const naRota = (ui: JSX.Element, rota: string) => render(<MemoryRouter initialEntries={[rota]}>{ui}</MemoryRouter>);

afterEach(() => vi.clearAllMocks());

describe("Cadastros › Categorias (A1 (g))", () => {
  test("lista as categorias do PDV com ordem, produtos e origem", async () => {
    vi.mocked(pdv.eu).mockResolvedValue(euCom({ "pdv-cadastros": VER }));
    vi.mocked(pdv.cadastros).mockResolvedValue(cadastros);
    naRota(<CadastrosDoPdv />, "/pdv/cadastros?aba=categorias");
    expect(await screen.findByRole("heading", { name: "Categorias" })).toBeTruthy();
    const bebidas = screen.getByText("Bebidas").closest("li")!;
    expect(within(bebidas).getByText(/ordem 1 · 3 produtos · veio do cardápio do ERP/)).toBeTruthy();
    expect(within(screen.getByText("Sobremesas").closest("li")!).getByText(/nenhum produto · inativo/)).toBeTruthy();
    // Só vê: sem "Novo" nem editar.
    expect(screen.queryByRole("button", { name: "Novo" })).toBeNull();
  });

  test("quem cria cadastros cria a categoria com nome, ordem e ativa", async () => {
    vi.mocked(pdv.eu).mockResolvedValue(euCom({ "pdv-cadastros": { ...VER, create: true, edit: true } }));
    vi.mocked(pdv.cadastros).mockResolvedValue(cadastros);
    naRota(<CadastrosDoPdv />, "/pdv/cadastros?aba=categorias");
    fireEvent.click(await screen.findByRole("button", { name: "Novo" }));
    expect((screen.getByLabelText("Ordem na lista") as HTMLInputElement).value).toBe("3");
    fireEvent.click(screen.getByRole("button", { name: /Salvar/ }));
    expect(await screen.findByText("Informe o nome da categoria.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Nome"), { target: { value: "  Porções  " } });
    fireEvent.click(screen.getByRole("button", { name: /Salvar/ }));
    await waitFor(() => expect(pdv.salvar).toHaveBeenCalledWith("categorias", null, { nome: "Porções", ordem: 3, ativa: true }));
  });

  test("desativar categoria com produtos avisa que os produtos continuam com ela", async () => {
    vi.mocked(pdv.eu).mockResolvedValue(euCom({ "pdv-cadastros": { ...VER, edit: true } }));
    vi.mocked(pdv.cadastros).mockResolvedValue(cadastros);
    naRota(<CadastrosDoPdv />, "/pdv/cadastros?aba=categorias");
    const bebidas = (await screen.findByText("Bebidas")).closest("li")!;
    fireEvent.click(within(bebidas).getByRole("button"));
    fireEvent.click(screen.getByRole("switch"));
    expect(screen.getByText(/continuam com ela/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Salvar/ }));
    await waitFor(() => expect(pdv.salvar).toHaveBeenCalledWith("categorias", "cat-1", { nome: "Bebidas", ordem: 1, ativa: false }));
  });
});

describe("Fiscal do PDV pela pessoa do PDV (A1 (g))", () => {
  const fiscal: CadastrosFiscais = {
    emitente: null, certificado: null, credenciadoras: [], empresas: [], produtos: { ativos: 0, completos: 0, incompletos: 0 },
    tributos: null, chaveMestraConfigurada: true, producaoLiberada: false, emitirNfce: false, temErp: true,
  };

  test("conta do ERP com tudo, pessoa do PDV só vendo: nada de ligar a emissão nem salvar", async () => {
    vi.mocked(pdv.eu).mockResolvedValue(euCom({ "pdv-fiscal": VER }));
    vi.mocked(pdvFiscal.cadastros).mockResolvedValue(fiscal);
    naRota(<FiscalDoPdv />, "/pdv/fiscal");
    expect(await screen.findByText(/Emissão de NFC-e desligada/)).toBeTruthy();
    await waitFor(() => expect(pdv.eu).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: /Ligar a emissão/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Salvar emitente" })).toBeNull();
  });

  test("pessoa do PDV que administra o fiscal liga a emissão", async () => {
    vi.mocked(pdv.eu).mockResolvedValue(euCom({ "pdv-fiscal": { ...VER, admin: true } }));
    vi.mocked(pdvFiscal.cadastros).mockResolvedValue(fiscal);
    naRota(<FiscalDoPdv />, "/pdv/fiscal");
    expect(await screen.findByRole("button", { name: /Ligar a emissão/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Salvar emitente" })).toBeTruthy();
  });
  test("na gestão do aparelho, sem ERP: sem o atalho de volta ao PDV do ERP nem a escolha de empresa", async () => {
    vi.mocked(pdv.eu).mockResolvedValue(euCom({ "pdv-fiscal": { ...VER, admin: true } }));
    vi.mocked(pdvFiscal.cadastros).mockResolvedValue({ ...fiscal, temErp: false });
    naRota(<FiscalDoPdv noAparelho />, "/pdv-terminal");
    expect(await screen.findByRole("button", { name: "Salvar emitente" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Voltar ao PDV/ })).toBeNull();
    expect(screen.queryByLabelText(/Empresa/)).toBeNull();
  });
});
