import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, test, vi } from "vitest";

import { ApiError } from "../../../api/client";
import { pdv, type Acoes, type EstadoPdv, type MapaDePermissoes } from "../../../api/pdv";
import { InicioDoPdv, situacaoDoCaixa } from "../InicioDoPdv";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: { estado: vi.fn(), eu: vi.fn() },
}));

// Dados fictícios.
const estado = (p: Partial<EstadoPdv>) => ({ hoje: "2026-12-08", turno: null, turnosEmConferencia: [], modoCaixa: "POR_PESSOA", pontosCaixa: [], ambientes: [], sessao: null, terminais: [], configuracao: {}, ...p }) as unknown as EstadoPdv;
const turno = { id: "t1", numero: 2, dataOperacional: "2026-12-08", modoCaixa: "POR_PESSOA", abertoEm: "2026-12-08T18:00:00Z" } as EstadoPdv["turno"];

const NADA: Acoes = { view: false, create: false, edit: false, delete: false, approve: false, admin: false };
const VER: Acoes = { ...NADA, view: true };
const TUDO: Acoes = { view: true, create: true, edit: true, delete: true, approve: true, admin: true };
type Nivel = "VER" | "TUDO";

/** Pessoa do PDV (GET /pdv/eu) só com as permissões dadas. A conta do ERP não entra: dentro do PDV, quem decide é a pessoa. */
function abrir(permissoes: Partial<Record<keyof MapaDePermissoes, Nivel>>, e: EstadoPdv = estado({})) {
  vi.mocked(pdv.estado).mockResolvedValue(e);
  const mapa = Object.fromEntries((["pdv", "pdv-turno", "pdv-supervisao", "pdv-cadastros", "pdv-fiscal"] as const)
    .map((c) => [c, permissoes[c] === "TUDO" ? TUDO : permissoes[c] === "VER" ? VER : NADA])) as MapaDePermissoes;
  vi.mocked(pdv.eu).mockResolvedValue({ pessoa: { id: "p1", nome: "Pessoa Fictícia" }, papel: null, contaDoErpId: "c1", permissoes: mapa });
  render(<MemoryRouter><InicioDoPdv /></MemoryRouter>);
}

const titulos = () => within(screen.getByRole("navigation", { name: "Telas do PDV" })).getAllByRole("link").map((l) => l.querySelector("strong")?.textContent);

afterEach(() => vi.clearAllMocks());

describe("situação do caixa", () => {
  test("aberto mostra o turno e o terminal de quem está nele", () => {
    expect(situacaoDoCaixa(estado({ turno }))).toEqual({ texto: "Caixa aberto · 2º turno", aberto: true });
    const sessao = { id: "s1", terminalId: "x", abertaEm: "", terminal: { nome: "Caixa 1", tipo: "CAIXA" } };
    expect(situacaoDoCaixa(estado({ turno, sessao })).texto).toBe("Caixa aberto · 2º turno · você está no Caixa 1");
  });
  test("fechado avisa os turnos por conferir", () => {
    expect(situacaoDoCaixa(estado({})).texto).toBe("Caixa fechado");
    const t = { id: "a", numero: 1, dataOperacional: "2026-12-07" };
    expect(situacaoDoCaixa(estado({ turnosEmConferencia: [t] })).texto).toBe("Caixa fechado · 1 turno por conferir");
    expect(situacaoDoCaixa(estado({ turnosEmConferencia: [t, { ...t, id: "b", numero: 2 }] })).texto).toBe("Caixa fechado · 2 turnos por conferir");
  });
});

describe("tela inicial do PDV", () => {
  test("quem tem tudo vê os seis acessos, com o PDV primeiro, apontando para as telas certas", async () => {
    abrir({ pdv: "TUDO", "pdv-turno": "TUDO", "pdv-cadastros": "TUDO", "pdv-fiscal": "TUDO" }, estado({ turno }));
    const nav = await screen.findByRole("navigation", { name: "Telas do PDV" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((l) => [l.querySelector("strong")?.textContent, l.getAttribute("href")])).toEqual([
      ["PDV", "/pdv/vender"],
      ["Caixa", "/pdv/turno"],
      ["Cadastros", "/pdv/cadastros"],
      ["Pessoas e papéis", "/pdv/cadastros?aba=pessoas"],
      ["Configurações", "/pdv/cadastros?aba=configuracao"],
      ["Fiscal", "/pdv/fiscal"],
    ]);
    expect(await screen.findByText("Caixa aberto · 2º turno")).toBeInTheDocument();
  });

  test("garçom só com o PDV vê só o PDV", async () => {
    abrir({ pdv: "TUDO" });
    const links = within(await screen.findByRole("navigation", { name: "Telas do PDV" })).getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute("href", "/pdv/vender");
    expect(await screen.findByText("Caixa fechado")).toBeInTheDocument();
  });

  test("enquanto não sabe quem é a pessoa, não mostra bloco nem o aviso de sem permissão", () => {
    vi.mocked(pdv.eu).mockReturnValue(new Promise(() => undefined));
    render(<MemoryRouter><InicioDoPdv /></MemoryRouter>);
    expect(screen.getByText("Carregando…")).toBeInTheDocument();
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    expect(screen.queryByText("Nenhuma tela do PDV liberada")).not.toBeInTheDocument();
  });
});

describe("tela inicial do PDV: quem não vende", () => {
  test("só vendo os cadastros: Cadastros e Configurações, sem Pessoas e papéis, e não consulta o caixa", async () => {
    abrir({ "pdv-cadastros": "VER" });
    await screen.findByRole("navigation", { name: "Telas do PDV" });
    expect(titulos()).toEqual(["Cadastros", "Configurações"]);
    expect(pdv.estado).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  test("sem nenhuma tela do PDV, avisa o que pedir", async () => {
    abrir({});
    expect(await screen.findByText("Nenhuma tela do PDV liberada")).toBeInTheDocument();
  });

  test("conta do ERP sem pessoa no PDV: mostra o aviso no lugar da tela", async () => {
    vi.mocked(pdv.eu).mockRejectedValue(new ApiError("Sua conta do ERP não está ligada a uma pessoa do PDV.", 403, { code: "CONTA_SEM_PESSOA", message: "Sua conta do ERP não está ligada a uma pessoa do PDV." }));
    render(<MemoryRouter><InicioDoPdv /></MemoryRouter>);
    expect(await screen.findByText("Sua conta do ERP não está ligada a uma pessoa do PDV.")).toBeInTheDocument();
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    expect(pdv.estado).not.toHaveBeenCalled();
  });

  test("erro ao consultar o caixa oferece tentar de novo", async () => {
    vi.mocked(pdv.estado).mockRejectedValueOnce(new Error("Sem conexão com o servidor."));
    abrir({ pdv: "TUDO" });
    expect(await screen.findByText(/Sem conexão com o servidor/)).toBeInTheDocument();
    vi.mocked(pdv.estado).mockResolvedValue(estado({ turno }));
    screen.getByRole("button", { name: "Tentar de novo" }).click();
    expect(await screen.findByText("Caixa aberto · 2º turno")).toBeInTheDocument();
  });
});
