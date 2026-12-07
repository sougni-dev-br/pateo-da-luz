import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { Component, type ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { CalendarOptions, CalendarView } from "../../../api/client";
import { SessionContext, type SessionContextValue } from "../../../context/SessionContext";

// Falhas apontadas na auditoria do Calendário. Dados fictícios (repositório público).
vi.mock("../../../api/client", () => ({
  getCalendar: vi.fn(), getCalendarOptions: vi.fn(), getCalendarNote: vi.fn(), createCalendarNote: vi.fn(),
  updateCalendarNote: vi.fn(), deleteCalendarNote: vi.fn(), setCalendarNoteDone: vi.fn(),
}));
vi.mock("../../fichaPublica/FichaPublica", () => ({ default: (): never => { throw new Error("a ficha quebrou"); } }));
vi.mock("../lousa/LousaPublica", () => ({ default: (): never => { throw new Error("a lousa quebrou"); } }));

import { createCalendarNote, getCalendar, getCalendarOptions } from "../../../api/client";
import { paginaPublicaDe } from "../../../paginasPublicas";
import { Calendario } from "../Calendario";
import { recarregandoUmaVezPorDia } from "../lousa/publico";
import { recarregarSeOSiteResponder } from "../lousa/recarregarComSite";
import { RecarregaSeFalhar } from "../lousa/RecarregaSeFalhar";

const categoria = { id: "c1", name: "Lembrete", color: "#2F5F98", icon: "bell", effect: "NENHUM" as const, isActive: true, sortOrder: 0 };
const opcoes: CalendarOptions = { hoje: "2026-12-04", categorias: [categoria], ambientes: [] };
const visao: CalendarView = { inicio: "2026-11-29", fim: "2027-01-02", hoje: "2026-12-04", fontes: [], itens: [], previsao: [], alertas: [] };
const todas = { view: true, create: true, edit: true, delete: true, approve: false, admin: false };

const abrir = (url = "/calendario?mes=2026-12") => render(
  <MemoryRouter initialEntries={[url]}>
    <SessionContext.Provider value={{ user: { id: "u1", role: "VISUALIZACAO", modulePermissions: { calendar: todas } } } as unknown as SessionContextValue}>
      <Calendario />
    </SessionContext.Provider>
  </MemoryRouter>,
);
const achar = (role: string, name: string | RegExp) => screen.findByRole(role, { name }, { timeout: 8000 });
const digitar = (rotulo: string, value: string) => fireEvent.change(screen.getByLabelText(rotulo), { target: { value } });
const paginaDoSite = (corpo = '<div id="root"></div>', status = 200) => new Response(corpo, { status });

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 4, 12, 0, 0));
  vi.mocked(getCalendar).mockResolvedValue(visao);
  vi.mocked(getCalendarOptions).mockResolvedValue(opcoes);
  vi.mocked(createCalendarNote).mockResolvedValue({} as never);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("a TV só recarrega com o site no ar", () => {
  test.each([
    ["sem rede", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["site respondendo erro", async () => paginaDoSite("Service Unavailable", 503)],
    ["página de outro lugar (portal da rede)", async () => paginaDoSite("<h1>Entre na rede</h1>")],
  ])("%s: não recarrega", async (_caso, resposta) => {
    vi.stubGlobal("fetch", vi.fn(resposta));
    const recarregar = vi.fn();
    expect(await recarregarSeOSiteResponder(recarregar)).toBe(false);
    expect(recarregar).not.toHaveBeenCalled();
  });

  test("com o site no ar, recarrega; o pedido não vem do cache", async () => {
    const pedido = vi.fn(async (_url: string, _opcoes?: RequestInit) => paginaDoSite());
    vi.stubGlobal("fetch", pedido);
    const recarregar = vi.fn();
    expect(await recarregarSeOSiteResponder(recarregar)).toBe(true);
    expect(recarregar).toHaveBeenCalledTimes(1);
    expect(pedido.mock.calls[0][1]).toMatchObject({ cache: "no-store" });
  });

  test("pedido que não responde desiste em 30 segundos", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn((_url: string, { signal }: RequestInit) => new Promise((_ok, falha) => signal!.addEventListener("abort", () => falha(new Error("desistiu"))))));
    const resposta = recarregarSeOSiteResponder(vi.fn());
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await resposta).toBe(false);
  });

  const Quebrada = (): never => { throw new Error("pedaço não carregou"); };
  const passar = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

  test("tela quebrada e site fora: continua tentando a cada minuto", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const recarregar = vi.fn().mockResolvedValue(false);
    render(<RecarregaSeFalhar recarregar={recarregar}><Quebrada /></RecarregaSeFalhar>);
    await passar(60_000);
    await passar(60_000);
    expect(recarregar).toHaveBeenCalledTimes(2);
    recarregar.mockResolvedValue(true);
    await passar(60_000);
    await passar(180_000);
    expect(recarregar).toHaveBeenCalledTimes(3);
  });

  test("sem nada injetado, a tela quebrada e a recarga diária conferem o site antes", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 4, 12, 0, 0));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const pedido = vi.fn(() => Promise.reject(new TypeError("sem rede")));
    vi.stubGlobal("fetch", pedido);
    const diaria = recarregandoUmaVezPorDia(vi.fn().mockResolvedValue({}));
    render(<RecarregaSeFalhar><Quebrada /></RecarregaSeFalhar>);
    await passar(60_000);
    expect(pedido).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date(2026, 11, 5, 12, 0, 1));
    await diaria("semana", new AbortController().signal);
    await passar(0);
    expect(pedido).toHaveBeenCalledTimes(2);
  });
});

describe("páginas sem login", () => {
  class PorFora extends Component<{ children: ReactNode }, { falhou: boolean }> {
    state = { falhou: false };
    static getDerivedStateFromError() { return { falhou: true }; }
    render() { return this.state.falhou ? <p>erro apanhado por fora</p> : this.props.children; }
  }

  test("a ficha cadastral não herda o aviso nem a recarga da lousa", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(<PorFora>{paginaPublicaDe("/ficha/abc")}</PorFora>);
    expect(await screen.findByText("erro apanhado por fora", {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.queryByText(/lousa/i)).toBeNull();
  });

  test("a lousa continua avisando e tentando sozinha", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(<PorFora>{paginaPublicaDe("/lousa")}</PorFora>);
    expect(await screen.findByText(/Não foi possível abrir a lousa/, {}, { timeout: 8000 })).toBeInTheDocument();
  });

  test("o resto é o sistema", () => {
    expect(paginaPublicaDe("/calendario/lousa")).toBeNull();
    expect(paginaPublicaDe("/")).toBeNull();
  });
});

describe("falha ao atualizar depois de salvar", () => {
  test("o aviso aparece dentro do painel do dia, com como tentar de novo", async () => {
    abrir();
    fireEvent.click(await achar("button", /^15 de dezembro/));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Nova anotação neste dia" }));
    await achar("combobox", "Categoria");
    digitar("Título", "Limpeza");
    digitar("Categoria", "c1");
    vi.mocked(getCalendar).mockRejectedValueOnce(new Error("Sem conexão com o servidor."));
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    const painel = () => screen.getByRole("dialog");
    expect(await screen.findByRole("button", { name: "Nova anotação neste dia" }, { timeout: 8000 })).toBeInTheDocument();
    expect(await within(painel()).findByRole("alert", {}, { timeout: 8000 })).toHaveTextContent("Sem conexão com o servidor.");
    expect(painel()).toHaveTextContent("pode estar desatualizado");
    fireEvent.click(within(painel()).getByRole("button", { name: "Tentar de novo" }));
    await vi.waitFor(() => expect(within(painel()).queryByRole("alert")).toBeNull(), { timeout: 8000 });
  });
});

describe("Nova anotação abre mesmo sem o calendário", () => {
  test.each([
    ["a carga falhou", () => Promise.reject(new Error("Sem conexão com o servidor."))],
    ["a carga ainda não respondeu", () => new Promise<CalendarView>(() => {})],
  ])("quando %s, já vem com o hoje do servidor, mesmo com o relógio do aparelho errado", async (_caso, carga) => {
    vi.setSystemTime(new Date(2026, 11, 9, 12, 0, 0));
    vi.mocked(getCalendar).mockImplementation(carga);
    abrir();
    fireEvent.click(await achar("button", "Nova anotação"));
    await achar("combobox", "Categoria");
    expect(screen.getByLabelText("Data")).toHaveValue("2026-12-04");
  });
});
