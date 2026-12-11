// Tela inicial do aparelho: marca de um lado, rotinas do outro. A pessoa escolhe a rotina, toca no nome, digita a
// senha e só entra se tiver permissão para aquela rotina.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { aparelhoPdv, EVENTO_IDENTIFICACAO_NECESSARIA, pdv, type EuDoAparelho, type EuNoPdv } from "../../../api/pdv";
import PdvTerminal from "../PdvTerminal";

vi.mock("../../../api/pdv", async (original) => {
  const real = await original<typeof import("../../../api/pdv")>();
  return {
    ...real,
    tokenDoAparelho: () => "token-ficticio",
    aparelhoPdv: { eu: vi.fn(), situacao: vi.fn(), identificar: vi.fn(), pessoa: vi.fn(), sair: vi.fn() },
    pdv: { estado: vi.fn() },
  };
});
vi.mock("../MapaDeMesas", () => ({ MapaDeMesas: ({ abrirBalcao }: { abrirBalcao?: boolean }) => <p>mapa de mesas{abrirBalcao ? " (balcão)" : ""}</p> }));
vi.mock("../CaixaNoAparelho", () => ({ CaixaNoAparelho: ({ abaInicial }: { abaInicial?: string }) => <p>caixa: {abaInicial ?? "caixa"}</p> }));
vi.mock("../GestaoNoAparelho", () => ({ GestaoNoAparelho: ({ rotina, abrirCaixa }: { rotina?: string; abrirCaixa?: unknown }) => <p>gestão: {abrirCaixa ? "abrir caixa" : rotina}</p> }));

const eu = (outro: Partial<EuDoAparelho> = {}): EuDoAparelho => ({
  aparelho: { id: "a1", nome: "Tablet" }, terminal: { id: "t1", nome: "PC do salão", modo: "COMPARTILHADO", janelaSegundos: 90 },
  turnoAberto: true, ocupado: null, identificacao: null,
  pessoas: [{ id: "p1", nome: "Atendente A", bloqueada: false }], gestores: [{ id: "g1", nome: "Gerente de Teste" }],
  ...outro,
});
const comPermissoes = (veCaixa: boolean) => ({ permissoes: { pdv: { view: true, create: true }, "pdv-turno": { view: veCaixa } } }) as unknown as EuNoPdv;

const rotina = (nome: string) => screen.findByRole("button", { name: nome });
async function identificar() {
  await screen.findByRole("heading", { name: "Quem vai atender?" });
  const grade = screen.queryByRole("dialog", { name: "Quem vai atender?" });
  fireEvent.click((grade ? within(grade) : screen).getByRole("button", { name: /Atendente A/ }));
  for (const d of "730184") fireEvent.click(screen.getByRole("button", { name: d }));
}

beforeEach(() => {
  vi.mocked(aparelhoPdv.eu).mockResolvedValue(eu());
  vi.mocked(aparelhoPdv.situacao).mockRejectedValue(new Error("sem situação"));
  vi.mocked(aparelhoPdv.identificar).mockResolvedValue({ operadorId: "p1", nome: "Atendente A", expiraEm: null });
  vi.mocked(aparelhoPdv.pessoa).mockResolvedValue(comPermissoes(false));
  vi.mocked(aparelhoPdv.sair).mockResolvedValue({});
  vi.mocked(pdv.estado).mockResolvedValue({ turno: { id: "tu1", numero: 1, dataOperacional: "2026-01-05" }, sessao: { id: "s1" }, configuracao: {} } as never);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("menu inicial do aparelho", () => {
  test("mostra a marca e as rotinas; os nomes só aparecem depois de escolher uma", async () => {
    render(<PdvTerminal />);
    for (const nome of ["Mesa", "Balcão", "Caixa", "Cupons", "Turno", "Cadastros", "Fiscal", "Rastreabilidade"]) {
      expect(await rotina(nome)).toBeTruthy();
    }
    expect(screen.getByRole("img", { name: "Shine PDV", hidden: true })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Atendente A/ })).toBeNull();
  });

  test("Mesa: nome e senha, entra no mapa; voltar ao menu encerra a identificação", async () => {
    render(<PdvTerminal />);
    fireEvent.click(await rotina("Mesa"));
    await identificar();
    expect(await screen.findByText("mapa de mesas")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Menu" }));
    expect(await rotina("Mesa")).toBeTruthy();
    expect(aparelhoPdv.sair).toHaveBeenCalled();
  });

  test("Relatórios só liga com alguém que os veja, e abre a gestão nessa rotina", async () => {
    vi.mocked(aparelhoPdv.eu).mockResolvedValue(eu({ gestores: [{ id: "g1", nome: "Gerente de Teste", cadastros: true, relatorios: false }] }));
    render(<PdvTerminal />);
    expect((await rotina("Relatórios") as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    vi.mocked(aparelhoPdv.eu).mockResolvedValue(eu({ gestores: [{ id: "g2", nome: "Sócia de Teste", cadastros: false, relatorios: true }] }));
    render(<PdvTerminal />);
    expect((await rotina("Cadastros") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(await rotina("Relatórios"));
    expect(await screen.findByText("gestão: relatorios")).toBeTruthy();
  });

  test("Balcão entra já abrindo a venda de balcão", async () => {
    render(<PdvTerminal />);
    fireEvent.click(await rotina("Balcão"));
    await identificar();
    expect(await screen.findByText("mapa de mesas (balcão)")).toBeTruthy();
  });

  test("sem permissão para a rotina, nega e encerra a identificação", async () => {
    render(<PdvTerminal />);
    fireEvent.click(await rotina("Caixa"));
    await identificar();
    expect(await screen.findByText("Atendente A não tem permissão para Caixa.")).toBeTruthy();
    expect(aparelhoPdv.sair).toHaveBeenCalled();
    expect(screen.queryByText(/^caixa:/)).toBeNull();
  });

  test("dentro da venda não há atalho para o Caixa: só pelo menu, com nome e senha", async () => {
    render(<PdvTerminal />);
    fireEvent.click(await rotina("Mesa"));
    await identificar();
    await screen.findByText("mapa de mesas");
    expect(screen.queryByRole("button", { name: "Caixa" })).toBeNull();
  });

  test("identificação vencida no Caixa: quem não tem permissão não assume a tela", async () => {
    vi.mocked(aparelhoPdv.pessoa).mockResolvedValue(comPermissoes(true));
    render(<PdvTerminal />);
    fireEvent.click(await rotina("Caixa"));
    await identificar();
    await screen.findByText("caixa: caixa");
    vi.mocked(aparelhoPdv.pessoa).mockResolvedValue(comPermissoes(false));
    vi.mocked(aparelhoPdv.sair).mockClear();
    act(() => { window.dispatchEvent(new Event(EVENTO_IDENTIFICACAO_NECESSARIA)); });
    await identificar();
    expect(await screen.findByText("Atendente A não tem permissão para Caixa.")).toBeTruthy();
    expect(aparelhoPdv.sair).toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Atendente A" }), { key: "Escape" });
    expect(await screen.findByRole("dialog", { name: "Quem vai atender?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Voltar ao menu" }));
    expect(await rotina("Mesa")).toBeTruthy();
  });

  test("aparelho pessoal com identificação já encerrada no servidor pede nome e senha", async () => {
    vi.mocked(aparelhoPdv.eu).mockResolvedValue(eu({
      terminal: { id: "t2", nome: "Celular", modo: "PESSOAL", janelaSegundos: 90 },
      identificacao: { operadorId: "p1", nome: "Atendente A", expiraEm: null },
    }));
    vi.mocked(aparelhoPdv.pessoa).mockRejectedValueOnce(new Error("Identifique-se"));
    render(<PdvTerminal />);
    fireEvent.click(await rotina("Mesa"));
    await identificar();
    expect(await screen.findByText("mapa de mesas")).toBeTruthy();
    expect(aparelhoPdv.identificar).toHaveBeenCalled();
  });

  test("com permissão, Cupons abre o Caixa já na aba de cupons", async () => {
    vi.mocked(aparelhoPdv.pessoa).mockResolvedValue(comPermissoes(true));
    render(<PdvTerminal />);
    fireEvent.click(await rotina("Cupons"));
    await identificar();
    expect(await screen.findByText("caixa: cupons")).toBeTruthy();
  });

  test("caixa fechado: a venda fica desligada e a gestão continua", async () => {
    vi.mocked(aparelhoPdv.eu).mockResolvedValue(eu({ turnoAberto: false, pessoas: [] }));
    render(<PdvTerminal />);
    expect(((await rotina("Mesa")) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("heading", { name: "Caixa fechado" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Rastreabilidade" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Cadastros" }));
    expect(await screen.findByText("gestão: cadastros")).toBeTruthy();
  });

  test("caixa fechado: Turno vai direto abrir o caixa", async () => {
    vi.mocked(aparelhoPdv.eu).mockResolvedValue(eu({ turnoAberto: false, pessoas: [] }));
    render(<PdvTerminal />);
    fireEvent.click(await rotina("Turno"));
    expect(await screen.findByText("gestão: abrir caixa")).toBeTruthy();
  });

  test("aparelho pessoal já identificado entra sem pedir a senha de novo", async () => {
    vi.mocked(aparelhoPdv.eu).mockResolvedValue(eu({
      terminal: { id: "t2", nome: "Celular", modo: "PESSOAL", janelaSegundos: 90 },
      identificacao: { operadorId: "p1", nome: "Atendente A", expiraEm: null },
    }));
    render(<PdvTerminal />);
    fireEvent.click(await rotina("Mesa"));
    expect(await screen.findByText("mapa de mesas")).toBeTruthy();
    expect(aparelhoPdv.identificar).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Menu" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Mesa" })).toBeTruthy());
    expect(aparelhoPdv.sair).not.toHaveBeenCalled();
  });
});
