import { fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { ApiError, type AppUser } from "../../../api/client";
import { pdv, type Acoes, type EstadoPdv, type EuNoPdv, type MapaDePermissoes, type PapelDoPdv, type PessoaDoPdv } from "../../../api/pdv";
import { CadastrosDoPdv } from "../CadastrosDoPdv";
import { Pdv } from "../Pdv";
import { ajustesAlterados, estadoDaPessoa, PessoasEPapeis, resumoDoEfetivo } from "../PessoasEPapeis";
import { TurnoDoCaixa } from "../TurnoDoCaixa";
import { podeNoPdv, useEuNoPdv } from "../useEuNoPdv";

// Dados fictícios.
const NADA: Acoes = { view: false, create: false, edit: false, delete: false, approve: false, admin: false };
const VER: Acoes = { ...NADA, view: true };
const TUDO: Acoes = { view: true, create: true, edit: true, delete: true, approve: true, admin: true };
const mapa = (m: Partial<MapaDePermissoes> = {}): MapaDePermissoes => ({
  pdv: NADA, "pdv-turno": NADA, "pdv-supervisao": NADA, "pdv-cadastros": NADA, "pdv-fiscal": NADA, "pdv-relatorios": NADA, ...m,
});
const euCom = (permissoes: Partial<MapaDePermissoes>): EuNoPdv => ({
  pessoa: { id: "pessoa-eu", nome: "Gestora Fictícia" }, papel: { id: "papel-1", nome: "Gerente" }, contaDoErpId: "conta-eu", permissoes: mapa(permissoes),
});

/** Conta do ERP com TODAS as ações do PDV. Depois da A1, isso não pode liberar nada dentro do PDV. */
const contaDoErpComTudo: AppUser = {
  id: "conta-eu", name: "Gestora Fictícia", email: "gestora@exemplo.test", role: "OPERATOR",
  modulePermissions: Object.fromEntries(["pdv", "pdv-turno", "pdv-supervisao", "pdv-cadastros", "pdv-fiscal"].map((c) => [c, TUDO])),
} as unknown as AppUser;
const contaDoErpSemNada = { ...contaDoErpComTudo, modulePermissions: {} } as unknown as AppUser;
let contaLogada: AppUser = contaDoErpComTudo;
vi.mock("../../../context/SessionContext", () => ({ useSession: () => ({ user: contaLogada, setUser: () => undefined }) }));

const estadoSemTurno: EstadoPdv = {
  hoje: "2026-12-08", turno: null, turnosEmConferencia: [], modoCaixa: "FIXO", pontosCaixa: [{ id: "pc1", nome: "Caixa da entrada" }], sessao: null,
  terminais: [], configuracao: { taxaServicoPercentual: "10.00", descontoMaximoSemSupervisor: "0.00", vendaPorPesoAtiva: false },
};
const estadoComTurno: EstadoPdv = { ...estadoSemTurno, turno: { id: "t1", numero: 1, dataOperacional: "2026-12-08", modoCaixa: "FIXO", abertoEm: "2026-12-08T14:00:00Z" } };

const papeis: PapelDoPdv[] = [
  { id: "papel-1", nome: "Gerente", descricao: null, tudo: true, permissoes: mapa({ pdv: TUDO, "pdv-turno": TUDO, "pdv-supervisao": TUDO, "pdv-cadastros": TUDO }) },
  { id: "papel-2", nome: "Atendente", descricao: "Lança e recebe", tudo: false, permissoes: mapa({ pdv: { ...VER, create: true }, "pdv-turno": VER }) },
];
const pessoa = (p: Partial<PessoaDoPdv>): PessoaDoPdv => ({
  id: "p1", nome: "Atendente A", origem: "MIGRACAO_A1", ativo: true, ativoNoErp: true, ativoEfetivo: true, motivoDesativacao: null, desativadaEm: null,
  contaDoErp: { id: "conta-1", nome: "Atendente A" }, papel: { id: "papel-2", nome: "Atendente" }, ajustes: {},
  permissoes: mapa({ pdv: { ...VER, create: true }, "pdv-turno": VER }), vende: true, supervisiona: false, senha: "ATIVA", senhaDefinidaEm: null, ...p,
});

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: {
    eu: vi.fn(),
    estado: vi.fn(),
    cadastros: vi.fn(async () => ({ produtos: [], mesas: [], modificadores: [], tabelas: [], terminais: [], categorias: [], categoriasDoPdv: [], pontosCaixa: [], ambientes: [], configuracao: null })),
    pessoasDoPdv: vi.fn(async () => []),
    papeisDoPdv: vi.fn(async () => papeis),
    contasParaVincular: vi.fn(async () => [{ id: "conta-9", nome: "Conta Fictícia" }]),
    cadastrarPessoa: vi.fn(async () => ({ id: "nova", nome: "Conta Fictícia" })),
    alterarPessoa: vi.fn(async () => ({ id: "p1", nome: "Atendente A" })),
    desligarPessoa: vi.fn(async () => ({})),
    religarPessoa: vi.fn(async () => ({})),
    gerirSenha: vi.fn(async () => ({})),
    gerarCodigoSenha: vi.fn(async () => ({ codigo: "ABCD-EF23", expiraEm: "2026-12-08T14:10:00Z", pessoa: "Atendente Nova" })),
    minhaSenha: vi.fn(async () => ({ cadastrada: true, ativa: true, atualizadaEm: null, podeSupervisionar: false })),
    resumoDoTurno: vi.fn(async () => ({
      turno: { id: "t1", numero: 1, status: "ABERTO", modoCaixa: "FIXO", dataOperacional: "2026-12-08", abertoEm: "2026-12-08T14:00:00Z", fechadoEm: null, liberadoComDiaAberto: false, motivoLiberacao: null },
      valoresOcultos: true, totalVendido: null, pedidosFechados: 0, pedidosAbertos: 0, caixasAbertos: 0, porForma: null, movimentos: [],
    })),
    caixas: vi.fn(async () => ({ turno: { id: "t1", modoCaixa: "FIXO", status: "ABERTO" }, podeConferir: false, caixas: [] })),
    sessoesAbertas: vi.fn(async () => []),
  },
}));

const mockEu = (resposta: EuNoPdv | Error) => vi.mocked(pdv.eu).mockImplementation(async () => {
  if (resposta instanceof Error) throw resposta;
  return resposta;
});
const contaSemPessoa = () => new ApiError("Sua conta do ERP não está ligada a uma pessoa do PDV.", 403, { code: "CONTA_SEM_PESSOA", message: "Sua conta do ERP não está ligada a uma pessoa do PDV." });
const naRota = (ui: JSX.Element, rota = "/") => render(<MemoryRouter initialEntries={[rota]}>{ui}</MemoryRouter>);

beforeEach(() => { contaLogada = contaDoErpComTudo; });
afterEach(() => vi.clearAllMocks());

describe("useEuNoPdv", () => {
  test("pode segue a regra do ERP: ver exige view; as outras valem com a ação ou com administrar", () => {
    const eu = euCom({ pdv: { ...VER, create: true }, "pdv-cadastros": { ...NADA, admin: true }, "pdv-turno": { ...NADA, create: true } });
    expect(podeNoPdv(eu, "pdv", "create")).toBe(true);
    expect(podeNoPdv(eu, "pdv", "approve")).toBe(false);
    expect(podeNoPdv(eu, "pdv-cadastros", "edit")).toBe(true);
    expect(podeNoPdv(eu, "pdv-cadastros", "view")).toBe(false);
    expect(podeNoPdv(eu, "pdv-turno", "view")).toBe(false);
    expect(podeNoPdv(null, "pdv", "view")).toBe(false);
  });

  test("enquanto carrega, nada liberado; depois vale o que veio de /pdv/eu", async () => {
    mockEu(euCom({ "pdv-turno": { ...VER, approve: true } }));
    const { result } = renderHook(() => useEuNoPdv());
    expect(result.current.carregando).toBe(true);
    expect(result.current.pode("pdv-turno", "approve")).toBe(false);
    await waitFor(() => expect(result.current.carregando).toBe(false));
    expect(result.current.pode("pdv-turno", "approve")).toBe(true);
    expect(result.current.pode("pdv-turno", "create")).toBe(false);
    expect(result.current.eu?.pessoa.id).toBe("pessoa-eu");
  });

  test("403 CONTA_SEM_PESSOA vira erro com o código e a mensagem", async () => {
    mockEu(contaSemPessoa());
    const { result } = renderHook(() => useEuNoPdv());
    await waitFor(() => expect(result.current.carregando).toBe(false));
    expect(result.current.erro).toEqual({ codigo: "CONTA_SEM_PESSOA", mensagem: expect.stringMatching(/não está ligada a uma pessoa do PDV/) });
    expect(result.current.pode("pdv", "view")).toBe(false);
  });
});

describe("botões das telas seguem /pdv/eu, não a permissão do ERP", () => {
  test("Pdv: conta do ERP com tudo, mas a pessoa do PDV sem turno → não vê “Abrir o turno” nem os atalhos", async () => {
    mockEu(euCom({ pdv: { ...VER, create: true } }));
    vi.mocked(pdv.estado).mockResolvedValue(estadoSemTurno);
    naRota(<Pdv />);
    expect(await screen.findByText("O caixa ainda não foi aberto")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Abrir caixa do/ })).toBeNull();
  });

  test("Pdv: conta do ERP sem nada, mas a pessoa do PDV abre turno → vê “Abrir o turno”", async () => {
    contaLogada = contaDoErpSemNada;
    mockEu(euCom({ "pdv-turno": { ...VER, create: true } }));
    vi.mocked(pdv.estado).mockResolvedValue(estadoSemTurno);
    naRota(<Pdv />);
    expect(await screen.findByRole("button", { name: /^Abrir caixa do/ })).toBeTruthy();
  });

  test("Pdv: conta sem pessoa no PDV mostra a mensagem no lugar da tela", async () => {
    mockEu(contaSemPessoa());
    vi.mocked(pdv.estado).mockResolvedValue(estadoSemTurno);
    naRota(<Pdv />);
    expect(await screen.findByText(/não está ligada a uma pessoa do PDV/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Abrir caixa do/ })).toBeNull();
  });

  test("Turno do caixa: encerrar as vendas só com aprovar no turno do PDV", async () => {
    vi.mocked(pdv.estado).mockResolvedValue(estadoComTurno);
    mockEu(euCom({ "pdv-turno": VER }));
    const sem = naRota(<TurnoDoCaixa />, "/pdv/turno");
    await waitFor(() => expect(pdv.caixas).toHaveBeenCalled());
    await screen.findByText(/1º turno de 08\/12/);
    expect(screen.queryByRole("button", { name: "Encerrar as vendas" })).toBeNull();
    sem.unmount();

    contaLogada = contaDoErpSemNada;
    mockEu(euCom({ "pdv-turno": { ...VER, approve: true } }));
    naRota(<TurnoDoCaixa />, "/pdv/turno");
    expect(await screen.findByRole("button", { name: "Encerrar as vendas" })).toBeTruthy();
  });

  test("Cadastros: “Novo” e a aba Pessoas e papéis seguem pdv-cadastros do PDV", async () => {
    mockEu(euCom({ "pdv-cadastros": VER }));
    const sem = naRota(<CadastrosDoPdv />, "/pdv/cadastros");
    expect(await screen.findByRole("heading", { name: "Produtos" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Novo" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Pessoas e papéis" })).toBeNull();
    sem.unmount();

    contaLogada = contaDoErpSemNada;
    mockEu(euCom({ "pdv-cadastros": { ...VER, admin: true } }));
    naRota(<CadastrosDoPdv />, "/pdv/cadastros?aba=pessoas");
    expect(await screen.findByRole("tab", { name: "Pessoas e papéis" })).toBeTruthy();
    expect(await screen.findByRole("heading", { name: "Pessoas e papéis" })).toBeTruthy();
  });
});

describe("aba Pessoas e papéis", () => {
  test("lista papel, conta do ERP ou só do PDV, estado, senha e o efetivo", async () => {
    vi.mocked(pdv.pessoasDoPdv).mockResolvedValue([
      pessoa({}),
      pessoa({ id: "p2", nome: "Caixa B", contaDoErp: null, origem: "PDV", senha: "SEM_SENHA" }),
      pessoa({ id: "p3", nome: "Garçom C", ativoNoErp: false, ativoEfetivo: false }),
      pessoa({ id: "p4", nome: "Garçom D", ativo: false, ativoEfetivo: false, motivoDesativacao: "saiu da equipe" }),
    ]);
    render(<PessoasEPapeis euId="pessoa-eu" />);
    const linhaA = (await screen.findByText("Atendente A")).closest("li")!;
    expect(within(linhaA).getByText(/Papel: Atendente · Conta do ERP: Atendente A · ativa · senha ativa/)).toBeTruthy();
    expect(within(linhaA).getByText("Pode: Vender (ver, criar) · Turno do caixa (ver)")).toBeTruthy();
    expect(screen.getByText(/só do PDV · ativa · sem senha/)).toBeTruthy();
    expect(screen.getByText(/desligada no ERP/)).toBeTruthy();
    expect(screen.getByText(/desligada no PDV \(saiu da equipe\)/)).toBeTruthy();
    expect(within(screen.getByText("Garçom D").closest("li")!).getByRole("button", { name: "Religar" })).toBeTruthy();
  });

  test("a própria pessoa não tem editar nem desligar", async () => {
    vi.mocked(pdv.pessoasDoPdv).mockResolvedValue([pessoa({ id: "pessoa-eu", nome: "Gestora Fictícia" })]);
    render(<PessoasEPapeis euId="pessoa-eu" />);
    const linha = (await screen.findByText("Gestora Fictícia (você)")).closest("li")!;
    expect(within(linha).queryByRole("button", { name: /Editar/ })).toBeNull();
    expect(within(linha).queryByRole("button", { name: "Desligar" })).toBeNull();
  });

  test("“sem ajuste” vale o papel; “ajuste zerado” avisa que bloqueia e é enviado com tudo falso", async () => {
    vi.mocked(pdv.pessoasDoPdv).mockResolvedValue([pessoa({ ajustes: { "pdv-supervisao": NADA } })]);
    render(<PessoasEPapeis euId="pessoa-eu" />);
    fireEvent.click(await screen.findByRole("button", { name: "Editar Atendente A" }));

    const vender = screen.getByRole("group", { name: "Ajuste de Vender" });
    expect(within(vender).getByRole("radio", { name: /Vale o papel/ })).toHaveProperty("checked", true);
    expect(within(vender).getByText("Sem ajuste: ver, criar.")).toBeTruthy();

    const supervisao = screen.getByRole("group", { name: "Ajuste de Supervisão" });
    expect(within(supervisao).getByRole("radio", { name: /Ajuste/ })).toHaveProperty("checked", true);
    expect(within(supervisao).getByText(/Ajuste zerado: bloqueia supervisão/)).toBeTruthy();

    // Vender passa a ter ajuste, e todas as ações desmarcadas: ajuste zerado.
    fireEvent.click(within(vender).getByRole("radio", { name: /^Ajuste/ }));
    fireEvent.click(within(vender).getByRole("checkbox", { name: "Vender: ver" }));
    fireEvent.click(within(vender).getByRole("checkbox", { name: "Vender: criar" }));
    expect(within(vender).getByText(/Ajuste zerado: bloqueia vender/)).toBeTruthy();
    // Supervisão volta a valer o papel: o ajuste sai (null).
    fireEvent.click(within(supervisao).getByRole("radio", { name: /Vale o papel/ }));

    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(pdv.alterarPessoa).toHaveBeenCalled());
    const [clientId, id, dados] = vi.mocked(pdv.alterarPessoa).mock.calls[0];
    expect(clientId).toMatch(/^[0-9a-f-]{36}$/);
    expect(id).toBe("p1");
    expect(dados).toEqual({ ajustes: { pdv: NADA, "pdv-supervisao": null } });
  });

  test("desligar pede motivo de pelo menos 3 letras", async () => {
    vi.mocked(pdv.pessoasDoPdv).mockResolvedValue([pessoa({})]);
    render(<PessoasEPapeis euId="pessoa-eu" />);
    fireEvent.click(await screen.findByRole("button", { name: "Desligar" }));
    const form = screen.getByRole("form", { name: "Desligar Atendente A no PDV" });
    const confirmar = within(form).getByRole("button", { name: "Desligar" });
    expect(confirmar).toHaveProperty("disabled", true);
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "ok" } });
    expect(confirmar).toHaveProperty("disabled", true);
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "saiu da equipe" } });
    fireEvent.click(confirmar);
    await waitFor(() => expect(pdv.desligarPessoa).toHaveBeenCalledWith(expect.any(String), "p1", "saiu da equipe"));
  });

  test("vincular conta do ERP com o nome do ERP envia nome vazio e a conta escolhida", async () => {
    render(<PessoasEPapeis euId="pessoa-eu" />);
    fireEvent.click(await screen.findByRole("button", { name: "Vincular conta do ERP" }));
    const form = screen.getByRole("form", { name: "Vincular conta do ERP" });
    await within(form).findByRole("option", { name: "Conta Fictícia" });
    fireEvent.change(within(form).getByLabelText("Conta do ERP"), { target: { value: "conta-9" } });
    expect(within(form).queryByLabelText("Nome no PDV")).toBeNull();
    fireEvent.click(within(form).getByRole("button", { name: "Vincular" }));
    await waitFor(() => expect(pdv.cadastrarPessoa).toHaveBeenCalledWith(expect.any(String), { nome: "", papelId: null, usuarioErpId: "conta-9" }));
  });
});

describe("funções da aba", () => {
  test("estado da pessoa e efetivo compacto", () => {
    expect(estadoDaPessoa(pessoa({ ativo: false, ativoNoErp: false }))).toBe("desligada no PDV");
    expect(estadoDaPessoa(pessoa({ ativoNoErp: null }))).toBe("ativa");
    expect(resumoDoEfetivo(mapa({ "pdv-cadastros": TUDO }))).toBe("Cadastros (tudo)");
    expect(resumoDoEfetivo(mapa())).toBe("nada no PDV");
    expect(resumoDoEfetivo(mapa({ "pdv-relatorios": VER }))).toBe("Relatórios (ver)");
  });
  test("ajustes alterados: só o que mudou", () => {
    expect(ajustesAlterados({ pdv: VER }, { pdv: VER })).toBeUndefined();
    expect(ajustesAlterados({ pdv: VER }, {})).toEqual({ pdv: null });
    expect(ajustesAlterados({}, { "pdv-fiscal": NADA })).toEqual({ "pdv-fiscal": NADA });
  });

  test("A1 (f): código de cadastro de senha só para quem está ativo e sem senha, e nunca para si", async () => {
    vi.mocked(pdv.pessoasDoPdv).mockResolvedValue([
      pessoa({ id: "p1", nome: "Atendente A" }),
      pessoa({ id: "p2", nome: "Atendente Nova", senha: "SEM_SENHA" }),
      pessoa({ id: "p3", nome: "Atendente Desligada", senha: "SEM_SENHA", ativo: false, ativoEfetivo: false }),
      pessoa({ id: "pessoa-eu", nome: "Gestora Fictícia", senha: "SEM_SENHA" }),
    ]);
    render(<PessoasEPapeis euId="pessoa-eu" />);
    const botao = await screen.findByRole("button", { name: "Gerar código de cadastro de senha para Atendente Nova" });
    expect(screen.queryByRole("button", { name: /código de cadastro de senha para Atendente A$/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /código de cadastro de senha para Atendente Desligada/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /código de cadastro de senha para Gestora/ })).toBeNull();
    fireEvent.click(botao);
    fireEvent.click(screen.getByRole("button", { name: "Gerar código" }));
    expect(await screen.findByText("ABCD-EF23")).toBeTruthy();
    expect(pdv.gerarCodigoSenha).toHaveBeenCalledWith("p2");
  });
});
