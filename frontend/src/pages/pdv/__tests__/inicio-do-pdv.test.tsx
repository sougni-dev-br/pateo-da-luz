import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, test, vi } from "vitest";

import { pdv, type EstadoPdv } from "../../../api/pdv";
import { SessionContext, type SessionContextValue } from "../../../context/SessionContext";
import { InicioDoPdv, situacaoDoCaixa } from "../InicioDoPdv";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: { estado: vi.fn() },
}));

const estado = (p: Partial<EstadoPdv>) => ({ hoje: "2026-12-08", turno: null, turnosEmConferencia: [], modoCaixa: "POR_PESSOA", pontosCaixa: [], sessao: null, terminais: [], configuracao: {}, ...p }) as unknown as EstadoPdv;
const turno = { id: "t1", numero: 2, dataOperacional: "2026-12-08", modoCaixa: "POR_PESSOA", abertoEm: "2026-12-08T18:00:00Z" } as EstadoPdv["turno"];

/** Pessoa de teste só com as permissões dadas (nível do mapa de permissões do ERP). */
function abrir(permissoes: Record<string, "VIEW" | "FULL">, e: EstadoPdv = estado({})) {
  vi.mocked(pdv.estado).mockResolvedValue(e);
  const user = { id: "u1", name: "Pessoa de teste", role: "OPERADOR", menuPermissions: permissoes, modulePermissions: Object.fromEntries(Object.entries(permissoes).map(([k, v]) => [k, v === "FULL" ? { admin: true } : { view: true }])) };
  render(
    <MemoryRouter>
      <SessionContext.Provider value={{ user, setUser: () => undefined } as unknown as SessionContextValue}><InicioDoPdv /></SessionContext.Provider>
    </MemoryRouter>,
  );
}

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
    abrir({ pdv: "FULL", "pdv-turno": "FULL", "pdv-cadastros": "FULL", "pdv-fiscal": "FULL" }, estado({ turno }));
    const nav = screen.getByRole("navigation", { name: "Telas do PDV" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((l) => [l.querySelector("strong")?.textContent, l.getAttribute("href")])).toEqual([
      ["PDV", "/pdv/vender"],
      ["Caixa", "/pdv/turno"],
      ["Cadastros", "/pdv/cadastros"],
      ["Usuários", "/pdv/cadastros?aba=pessoas"],
      ["Configurações", "/pdv/cadastros?aba=configuracao"],
      ["Fiscal", "/pdv/fiscal"],
    ]);
    expect(await screen.findByRole("status")).toHaveTextContent("Caixa aberto · 2º turno");
  });

  test("garçom só com o PDV vê só o PDV", async () => {
    abrir({ pdv: "FULL" });
    const links = within(screen.getByRole("navigation", { name: "Telas do PDV" })).getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute("href", "/pdv/vender");
    expect(await screen.findByRole("status")).toHaveTextContent("Caixa fechado");
  });
});

describe("tela inicial do PDV: quem não vende", () => {
  test("só com cadastros vê Cadastros, Usuários e Configurações, e não consulta o caixa", () => {
    abrir({ "pdv-cadastros": "VIEW" });
    const titulos = within(screen.getByRole("navigation", { name: "Telas do PDV" })).getAllByRole("link").map((l) => l.querySelector("strong")?.textContent);
    expect(titulos).toEqual(["Cadastros", "Usuários", "Configurações"]);
    expect(pdv.estado).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  test("sem nenhuma tela do PDV, avisa o que pedir", () => {
    abrir({});
    expect(screen.getByText("Nenhuma tela do PDV liberada")).toBeInTheDocument();
  });

  test("erro ao consultar o caixa oferece tentar de novo", async () => {
    vi.mocked(pdv.estado).mockRejectedValueOnce(new Error("Sem conexão com o servidor."));
    abrir({ pdv: "FULL" });
    expect(await screen.findByText(/Sem conexão com o servidor/)).toBeInTheDocument();
    vi.mocked(pdv.estado).mockResolvedValue(estado({ turno }));
    screen.getByRole("button", { name: "Tentar de novo" }).click();
    expect(await screen.findByText("Caixa aberto · 2º turno")).toBeInTheDocument();
  });
});
