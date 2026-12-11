// A1 (g): categorias próprias do PDV e a tela fiscal pela pessoa do PDV (GET /pdv/eu), não pela conta do ERP.
// A1 (h): a tela fiscal também na gestão do aparelho, sem o ERP.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { AppUser } from "../../../api/client";
import { pdv, type Acoes, type CadastrosDoPdv as Dados, type EuNoPdv, type MapaDePermissoes } from "../../../api/pdv";
import { pdvFiscal, type CadastrosFiscais } from "../../../api/pdvFiscal";
import { CadastrosDoPdv } from "../CadastrosDoPdv";
import { ExportacaoContador, mesAnterior } from "../fiscal/ExportacaoContador";
import { FiscalDoPdv } from "../fiscal/FiscalDoPdv";

// Dados fictícios.
const NADA: Acoes = { view: false, create: false, edit: false, delete: false, approve: false, admin: false };
const VER: Acoes = { ...NADA, view: true };
const TUDO: Acoes = { view: true, create: true, edit: true, delete: true, approve: true, admin: true };
const euCom = (m: Partial<MapaDePermissoes>): EuNoPdv => ({
  pessoa: { id: "pessoa-eu", nome: "Gestora Fictícia" }, papel: { id: "papel-1", nome: "Gerente" }, contaDoErpId: "conta-eu",
  permissoes: { pdv: NADA, "pdv-turno": NADA, "pdv-supervisao": NADA, "pdv-cadastros": NADA, "pdv-fiscal": NADA, "pdv-relatorios": NADA, ...m },
});

/** Conta do ERP com tudo no PDV: depois da A1, não libera nada dentro do PDV. */
const contaDoErpComTudo = {
  id: "conta-eu", name: "Gestora Fictícia", email: "gestora@exemplo.test", role: "ADMIN",
  modulePermissions: Object.fromEntries(["pdv", "pdv-turno", "pdv-supervisao", "pdv-cadastros", "pdv-fiscal"].map((c) => [c, TUDO])),
} as unknown as AppUser;
vi.mock("../../../context/SessionContext", () => ({ useSession: () => ({ user: contaDoErpComTudo, setUser: () => undefined }) }));

const cadastros: Dados = {
  produtos: [], mesas: [], modificadores: [], tabelas: [], terminais: [], pontosCaixa: [], ambientes: [], configuracao: null,
  categorias: [{ id: "cat-1", name: "Bebidas" }],
  categoriasDoPdv: [
    { id: "cat-1", codigo: 1, nome: "Bebidas", caminho: "Bebidas", paiId: null, nivel: 0, ordem: 1, cor: "#1F7A8C", setor: "BAR", ativa: true, veioDoErp: true, produtos: 3 },
    { id: "cat-3", codigo: 3, nome: "Cervejas", caminho: "Bebidas › Cervejas", paiId: "cat-1", nivel: 1, ordem: 1, cor: null, setor: null, ativa: true, veioDoErp: false, produtos: 2 },
    { id: "cat-2", codigo: 2, nome: "Sobremesas", caminho: "Sobremesas", paiId: null, nivel: 0, ordem: 2, cor: null, setor: null, ativa: false, veioDoErp: false, produtos: 0 },
  ],
};

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: { eu: vi.fn(), cadastros: vi.fn(), salvar: vi.fn(async () => ({})) },
}));
vi.mock("../../../api/pdvFiscal", async (original) => ({
  ...(await original<typeof import("../../../api/pdvFiscal")>()),
  pdvFiscal: { cadastros: vi.fn(), ligarEmissao: vi.fn(), baixarExportacao: vi.fn(async () => undefined) },
}));

const naRota = (ui: JSX.Element, rota: string) => render(<MemoryRouter initialEntries={[rota]}>{ui}</MemoryRouter>);

afterEach(() => vi.clearAllMocks());

describe("Cadastros › Grupos (A1 (g) + grupos em árvore)", () => {
  test("lista os grupos em árvore com código, ordem, produtos e origem", async () => {
    vi.mocked(pdv.eu).mockResolvedValue(euCom({ "pdv-cadastros": VER }));
    vi.mocked(pdv.cadastros).mockResolvedValue(cadastros);
    naRota(<CadastrosDoPdv />, "/pdv/cadastros?aba=categorias");
    expect(await screen.findByRole("heading", { name: "Grupos" })).toBeTruthy();
    const bebidas = screen.getByText("Bebidas").closest("li")!;
    expect(within(bebidas).getByText(/código 1 · ordem 1 · 3 produtos · veio do cardápio do ERP/)).toBeTruthy();
    expect(within(screen.getByText("Cervejas").closest("li")!).getByText(/código 3 · ordem 1 · 2 produtos · em Bebidas/)).toBeTruthy();
    expect(within(screen.getByText("Sobremesas").closest("li")!).getByText(/nenhum produto · sem setor · inativo/)).toBeTruthy();
    // Só vê: sem "Novo" nem editar.
    expect(screen.queryByRole("button", { name: "Novo" })).toBeNull();
  });

  test("quem cria cadastros cria o grupo com nome, grupo de cima, ordem e cor", async () => {
    vi.mocked(pdv.eu).mockResolvedValue(euCom({ "pdv-cadastros": { ...VER, create: true, edit: true } }));
    vi.mocked(pdv.cadastros).mockResolvedValue(cadastros);
    naRota(<CadastrosDoPdv />, "/pdv/cadastros?aba=categorias");
    fireEvent.click(await screen.findByRole("button", { name: "Novo" }));
    expect((screen.getByLabelText("Ordem na tela") as HTMLInputElement).value).toBe("3");
    expect((screen.getByLabelText(/^Código/) as HTMLInputElement).readOnly).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /Salvar/ }));
    expect(await screen.findByText("Informe o nome do grupo.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Nome"), { target: { value: "  Artesanais  " } });
    // Dentro de Cervejas: a ordem sugerida passa a ser a do nível de lá.
    fireEvent.change(screen.getByLabelText("Dentro do grupo"), { target: { value: "cat-3" } });
    expect((screen.getByLabelText("Ordem na tela") as HTMLInputElement).value).toBe("1");
    fireEvent.click(screen.getByLabelText("Telha"));
    fireEvent.click(screen.getByRole("button", { name: /Salvar/ }));
    await waitFor(() => expect(pdv.salvar).toHaveBeenCalledWith("categorias", null, { nome: "Artesanais", ordem: 1, ativa: true, paiId: "cat-3", cor: "#B5452E", setor: null }));
  });

  test("a lista mostra o setor que vale para cada grupo, inclusive o herdado", async () => {
    vi.mocked(pdv.eu).mockResolvedValue(euCom({ "pdv-cadastros": VER }));
    vi.mocked(pdv.cadastros).mockResolvedValue(cadastros);
    naRota(<CadastrosDoPdv />, "/pdv/cadastros?aba=categorias");
    await screen.findByRole("heading", { name: "Grupos" });
    const linha = (nome: string) => within(screen.getByText(nome).closest("li")!);
    expect(linha("Bebidas").getByText(/setor Bar/)).toBeTruthy();
    expect(linha("Cervejas").getByText(/setor Bar/)).toBeTruthy();
    expect(linha("Sobremesas").getByText(/sem setor/)).toBeTruthy();
  });

  test("o setor do grupo: o subgrupo pode seguir o de cima ou ter o próprio", async () => {
    vi.mocked(pdv.eu).mockResolvedValue(euCom({ "pdv-cadastros": { ...VER, edit: true } }));
    vi.mocked(pdv.cadastros).mockResolvedValue(cadastros);
    naRota(<CadastrosDoPdv />, "/pdv/cadastros?aba=categorias");
    fireEvent.click(await screen.findByRole("button", { name: "Editar Cervejas" }));
    const setor = screen.getByLabelText("Setor nos relatórios") as HTMLSelectElement;
    expect(within(setor).getAllByRole("option").map((o) => o.textContent)).toEqual(["O mesmo do grupo de cima (Bar)", "Bar", "Cozinha", "Outros"]);
    // Fora de qualquer grupo não há de quem herdar.
    fireEvent.change(screen.getByLabelText("Dentro do grupo"), { target: { value: "" } });
    expect(within(setor).getAllByRole("option")[0].textContent).toBe("Sem setor");
    fireEvent.change(setor, { target: { value: "COZINHA" } });
    fireEvent.click(screen.getByRole("button", { name: /Salvar/ }));
    await waitFor(() => expect(pdv.salvar).toHaveBeenCalledWith("categorias", "cat-3", expect.objectContaining({ paiId: null, setor: "COZINHA" })));
  });

  test("um grupo não pode ir para dentro dele mesmo nem de um subgrupo seu", async () => {
    vi.mocked(pdv.eu).mockResolvedValue(euCom({ "pdv-cadastros": { ...VER, edit: true } }));
    vi.mocked(pdv.cadastros).mockResolvedValue(cadastros);
    naRota(<CadastrosDoPdv />, "/pdv/cadastros?aba=categorias");
    fireEvent.click(await screen.findByRole("button", { name: "Editar Bebidas" }));
    const opcoes = within(screen.getByLabelText("Dentro do grupo")).getAllByRole("option").map((o) => o.textContent);
    expect(opcoes).toEqual(["Nenhum (grupo principal)", "Sobremesas (inativo)"]);
    // Desativar com subgrupo ativo: avisa antes de mandar.
    fireEvent.click(screen.getByRole("switch"));
    expect(screen.getByText(/tem subgrupo ativo/)).toBeTruthy();
  });

  test("desativar grupo com produtos avisa que os produtos continuam com ele", async () => {
    vi.mocked(pdv.eu).mockResolvedValue(euCom({ "pdv-cadastros": { ...VER, edit: true } }));
    vi.mocked(pdv.cadastros).mockResolvedValue(cadastros);
    naRota(<CadastrosDoPdv />, "/pdv/cadastros?aba=categorias");
    fireEvent.click(await screen.findByRole("button", { name: "Editar Cervejas" }));
    fireEvent.click(screen.getByRole("switch"));
    expect(screen.getByText(/continuam com ele/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Salvar/ }));
    await waitFor(() => expect(pdv.salvar).toHaveBeenCalledWith("categorias", "cat-3", { nome: "Cervejas", ordem: 1, ativa: false, paiId: "cat-1", cor: null, setor: null }));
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
    vi.mocked(pdv.eu).mockResolvedValue(euCom({ "pdv-fiscal": { ...VER, admin: true, approve: true } }));
    vi.mocked(pdvFiscal.cadastros).mockResolvedValue({ ...fiscal, temErp: false });
    naRota(<FiscalDoPdv noAparelho />, "/pdv-terminal");
    expect(await screen.findByRole("button", { name: "Salvar emitente" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Voltar ao PDV/ })).toBeNull();
    expect(screen.queryByLabelText(/Empresa/)).toBeNull();
    // O pacote do contador baixa pelo login do ERP: no aparelho nem aparece.
    expect(screen.queryByRole("tab", { name: "Exportação para o contador" })).toBeNull();
  });

  test("exportação para o contador: só aparece para quem aprova no fiscal (o XML traz o CPF inteiro)", async () => {
    vi.mocked(pdv.eu).mockResolvedValue(euCom({ "pdv-fiscal": { ...VER, edit: true } }));
    vi.mocked(pdvFiscal.cadastros).mockResolvedValue(fiscal);
    naRota(<FiscalDoPdv />, "/pdv/fiscal?aba=exportacao");
    expect(await screen.findByText(/Emissão de NFC-e desligada/)).toBeTruthy();
    await waitFor(() => expect(pdv.eu).toHaveBeenCalled());
    expect(screen.queryByRole("tab", { name: "Exportação para o contador" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Baixar o pacote/ })).toBeNull();
  });

  test("exportação para o contador: quem aprova vê a aba e baixa o pacote", async () => {
    vi.mocked(pdv.eu).mockResolvedValue(euCom({ "pdv-fiscal": { ...VER, approve: true } }));
    vi.mocked(pdvFiscal.cadastros).mockResolvedValue(fiscal);
    naRota(<FiscalDoPdv />, "/pdv/fiscal?aba=exportacao");
    expect(await screen.findByRole("tab", { name: "Exportação para o contador" })).toBeTruthy();
    expect(await screen.findByRole("button", { name: /Baixar o pacote/ })).toBeTruthy();
  });
});

describe("exportação para o contador", () => {
  test("o mês sugerido é o anterior, em Brasília (janeiro volta para dezembro do ano anterior)", () => {
    expect(mesAnterior(new Date("2026-12-08T15:00:00Z"))).toBe("2026-11");
    expect(mesAnterior(new Date("2027-01-15T15:00:00Z"))).toBe("2026-12");
    // 01/01 às 01:00 UTC ainda é 31/12 em Brasília: o anterior é novembro.
    expect(mesAnterior(new Date("2027-01-01T01:00:00Z"))).toBe("2026-11");
  });

  test("baixa o mês escolhido e confirma; erro do servidor aparece na tela", async () => {
    render(<ExportacaoContador />);
    const mes = screen.getByLabelText("Mês");
    fireEvent.change(mes, { target: { value: "2026-10" } });
    fireEvent.click(screen.getByRole("button", { name: /Baixar o pacote/ }));
    expect(await screen.findByText("Pacote de 10/2026 baixado (nfce-2026-10.zip).")).toBeTruthy();
    expect(pdvFiscal.baixarExportacao).toHaveBeenCalledWith("2026-10");

    vi.mocked(pdvFiscal.baixarExportacao).mockRejectedValueOnce(new Error("Sem permissão para baixar"));
    fireEvent.click(screen.getByRole("button", { name: /Baixar o pacote/ }));
    expect(await screen.findByText("Sem permissão para baixar")).toBeTruthy();
    expect(screen.queryByText(/baixado/)).toBeNull();
  });

  test("mês apagado: o botão fica desligado", () => {
    render(<ExportacaoContador />);
    fireEvent.change(screen.getByLabelText("Mês"), { target: { value: "" } });
    expect((screen.getByRole("button", { name: /Baixar o pacote/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});
