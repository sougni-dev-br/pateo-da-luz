import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { SessionContext, type SessionContextValue } from "../../../context/SessionContext";

// Cadastro dos acessos da TV, entrada da lousa e impressão da semana. Dados fictícios.
vi.mock("../../../api/client", () => ({
  getCalendar: vi.fn(), getCalendarCategories: vi.fn(), saveCalendarCategory: vi.fn(), getCalendarDates: vi.fn(), saveCalendarDate: vi.fn(),
  getCalendarBoard: vi.fn(), getCalendarBoardAccesses: vi.fn(), createCalendarBoardAccess: vi.fn(), revokeCalendarBoardAccess: vi.fn(),
}));

import { createCalendarBoardAccess, getCalendar, getCalendarBoard, getCalendarBoardAccesses, getCalendarCategories, revokeCalendarBoardAccess } from "../../../api/client";
import { Calendario } from "../Calendario";
import { LousaDaEquipe } from "../lousa/LousaDaEquipe";

const visao = {
  inicio: "2026-11-29", fim: "2026-12-05", hoje: "2026-12-04",
  fontes: [{ camada: "eventos" as const, estado: "ok" as const }],
  itens: [
    { id: "anotacoes:n1:2026-12-04", origem: "anotacoes" as const, tipo: "anotacao" as const, titulo: "Entrega de bebidas", inicio: "2026-12-04T21:30", fim: "2026-12-04T22:00", diaInteiro: false, turno: "JANTAR" as const, ambiente: null, pessoas: null, status: null, cor: "#2F5F98", prioridade: "NORMAL" as const, linkOrigem: null, sensivel: false },
    { id: "folgas:1", origem: "folgas" as const, tipo: "folga" as const, titulo: "Operador A · folga", inicio: "2026-12-04", fim: "2026-12-04", diaInteiro: true, turno: "DIA_TODO" as const, ambiente: null, pessoas: null, status: null, cor: "#667085", prioridade: "NORMAL" as const, linkOrigem: null, sensivel: false },
  ],
  previsao: [],
  alertas: [{ data: "2026-12-04", gravidade: "atencao" as const, tipo: "teste", mensagem: "Alerta interno fictício", itens: [] }],
  porte: [{ data: "2026-12-04", tamanho: "GRANDE" as const }],
};
const acesso = { id: "a1", label: "TV da cozinha", createdAt: "2026-12-01T12:00:00.000Z", expiresAt: "2027-03-01T12:00:00.000Z", revokedAt: null, lastSeenAt: null, situacao: "ativo" as const };

type Permissoes = Record<string, Record<string, boolean>>;
const ADMIN: Permissoes = { calendar: { view: true, admin: true }, "calendar-board": { view: true, admin: true } };
const abrir = (url: string, modulePermissions: Permissoes = ADMIN, role = "PERSONALIZADO") => render(
  <MemoryRouter initialEntries={[url]}>
    <SessionContext.Provider value={{ user: { id: "u1", role, modulePermissions } } as unknown as SessionContextValue}>
      <Routes>
        <Route path="/calendario" element={<Calendario />} />
        <Route path="/calendario/lousa" element={<LousaDaEquipe />} />
      </Routes>
    </SessionContext.Provider>
  </MemoryRouter>,
);
const achar = (role: string, name: string | RegExp) => screen.findByRole(role, { name }, { timeout: 8000 });

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.mocked(getCalendar).mockResolvedValue(visao);
  vi.mocked(getCalendarCategories).mockResolvedValue({ categorias: [] });
  vi.mocked(getCalendarBoard).mockResolvedValue({ visao: "semana", inicio: visao.inicio, fim: visao.fim, hoje: visao.hoje, geradoEm: "2026-12-04T15:00:00.000Z", itens: [], porte: [], falhas: [] });
  vi.mocked(getCalendarBoardAccesses).mockResolvedValue({ acessos: [acesso] });
  vi.mocked(createCalendarBoardAccess).mockResolvedValue({ codigo: "c".repeat(43), acesso: { ...acesso, id: "a2", label: "TV do salão" } });
  vi.mocked(revokeCalendarBoardAccess).mockResolvedValue({ acesso: { ...acesso, situacao: "revogado" as const } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.className = "";
});

describe("entrada da lousa", () => {
  test("quem pode ver a lousa abre pela tela e sai de volta ao calendário", async () => {
    abrir("/calendario?mes=2026-12");
    fireEvent.click(await achar("link", "Modo Lousa"));
    fireEvent.click(await achar("button", "Sair da lousa"));
    expect(await achar("link", "Modo Lousa")).toBeInTheDocument();
    expect(getCalendarBoard).toHaveBeenCalledWith("semana", expect.anything());
  });

  test("sem a permissão da lousa não há botão", async () => {
    abrir("/calendario?mes=2026-12", { calendar: { view: true } });
    await achar("button", /^10 de dezembro/);
    expect(screen.queryByRole("link", { name: "Modo Lousa" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Configurar" })).toBeNull();
  });
});

describe("acessos da TV", () => {
  const naAba = (permissoes?: Permissoes) => abrir("/calendario?config=lousa", permissoes);

  test("a aba só existe para quem administra a lousa", async () => {
    abrir("/calendario?config=categorias", { calendar: { view: true, admin: true } });
    await achar("tab", "Categorias");
    expect(screen.queryByRole("tab", { name: "Lousa (TV)" })).toBeNull();
    expect(getCalendarBoardAccesses).not.toHaveBeenCalled();
  });

  test("quem só administra a lousa entra direto nela", async () => {
    abrir("/calendario?mes=2026-12", { calendar: { view: true }, "calendar-board": { view: true, admin: true } });
    fireEvent.click(await achar("button", "Configurar"));
    expect(await screen.findByText("TV da cozinha")).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Categorias" })).toBeNull();
    expect(getCalendarCategories).not.toHaveBeenCalled();
  });

  test("gera um acesso e mostra o link uma vez, com o código depois do #", async () => {
    const copiar = vi.fn(async () => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: copiar } });
    naAba();
    fireEvent.click(await achar("button", "Novo acesso"));
    fireEvent.change(screen.getByLabelText("Onde fica a TV"), { target: { value: "TV do salão" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    const campo = await screen.findByRole("textbox", { name: "Link da lousa" });
    const link = `${window.location.origin}/lousa#${"c".repeat(43)}`;
    expect(campo).toHaveValue(link);
    expect(createCalendarBoardAccess).toHaveBeenCalledWith("TV do salão");
    fireEvent.click(screen.getByRole("button", { name: "Copiar link" }));
    await waitFor(() => expect(copiar).toHaveBeenCalledWith(link));
    expect(await screen.findByText("Link copiado.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Já guardei o link" }));
    expect(screen.queryByRole("textbox", { name: "Link da lousa" })).toBeNull();
  });

  test("se o navegador não deixar copiar, pede para copiar à mão", async () => {
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: vi.fn(async () => { throw new Error("negado"); }) } });
    naAba();
    fireEvent.click(await achar("button", "Novo acesso"));
    fireEvent.change(screen.getByLabelText("Onde fica a TV"), { target: { value: "TV do salão" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    fireEvent.click(await achar("button", "Copiar link"));
    expect(await screen.findByText("Selecione o link e copie manualmente.")).toBeInTheDocument();
  });

  test("não envia sem dizer onde fica a TV", async () => {
    naAba();
    fireEvent.click(await achar("button", "Novo acesso"));
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(await screen.findByText("Diga onde fica a TV.")).toBeInTheDocument();
    expect(createCalendarBoardAccess).not.toHaveBeenCalled();
  });

  test("revogar pede confirmação", async () => {
    naAba();
    fireEvent.click(await achar("button", "Revogar TV da cozinha"));
    expect(revokeCalendarBoardAccess).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Revogar acesso" }));
    await waitFor(() => expect(revokeCalendarBoardAccess).toHaveBeenCalledWith("a1"));
    await waitFor(() => expect(getCalendarBoardAccesses).toHaveBeenCalledTimes(2));
  });

  test("mostra a recusa ao revogar", async () => {
    vi.mocked(revokeCalendarBoardAccess).mockRejectedValue(new Error("Registro não encontrado."));
    naAba();
    fireEvent.click(await achar("button", "Revogar TV da cozinha"));
    fireEvent.click(screen.getByRole("button", { name: "Revogar acesso" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Registro não encontrado.");
  });

  test("acesso encerrado aparece sem botão de revogar", async () => {
    vi.mocked(getCalendarBoardAccesses).mockResolvedValue({ acessos: [{ ...acesso, situacao: "vencido" as const }] });
    naAba();
    expect(await screen.findByText(/Vencido/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Revogar/ })).toBeNull();
  });
});

describe("impressão da semana: sem dado de cliente no papel", () => {
  const comCliente = {
    ...visao,
    itens: [
      ...visao.itens,
      { id: "reservas:r1", origem: "reservas" as const, tipo: "reserva" as const, titulo: "Cliente Exemplo · Aniversário · 12 pessoas", inicio: "2026-12-04T20:00", fim: "2026-12-04", diaInteiro: false, turno: "JANTAR" as const, ambiente: null, pessoas: 12, status: "CONFIRMADA", cor: "#2F5F98", prioridade: "NORMAL" as const, linkOrigem: "/reservas/r1", sensivel: true },
      { id: "prazos:p1", origem: "prazos" as const, tipo: "prazo" as const, titulo: "Sinal a receber · Cliente Exemplo", inicio: "2026-12-04", fim: "2026-12-04", diaInteiro: true, turno: "DIA_TODO" as const, ambiente: null, pessoas: null, status: null, cor: "#B54708", prioridade: "IMPORTANTE" as const, linkOrigem: "/reservas/eventos/r1", sensivel: true },
    ],
  };

  test("reserva sai sem o nome do cliente e prazos não saem", async () => {
    vi.mocked(getCalendar).mockResolvedValue(comCliente);
    const janela = vi.fn();
    vi.stubGlobal("print", janela);
    abrir("/calendario?mes=2026-12&vista=semana&ref=2026-12-04");
    fireEvent.click(await achar("button", "Imprimir semana"));
    await waitFor(() => expect(janela).toHaveBeenCalled());
    const folha = document.querySelector<HTMLElement>(".cal-impressao")!;
    expect(within(folha).getByText("Aniversário · 12 pessoas")).toBeInTheDocument();
    expect(folha.textContent).not.toMatch(/Cliente Exemplo/);
    expect(folha.textContent).not.toMatch(/a receber/);
    expect(within(folha).getByText("Entrega de bebidas")).toBeInTheDocument();
  });
});

describe("impressão da semana", () => {
  const imprimir = async () => {
    const janela = vi.fn();
    vi.stubGlobal("print", janela);
    abrir("/calendario?mes=2026-12&vista=semana&ref=2026-12-04");
    fireEvent.click(await achar("button", "Imprimir semana"));
    await waitFor(() => expect(janela).toHaveBeenCalled());
    return janela;
  };

  test("imprime a semana numa folha A4 deitada, sem os alertas internos", async () => {
    const janela = await imprimir();
    expect(janela).toHaveBeenCalledTimes(1);
    const folha = document.querySelector<HTMLElement>(".cal-impressao")!;
    expect(folha.parentElement).toBe(document.body);
    expect(within(folha).getByText("Entrega de bebidas")).toBeInTheDocument();
    expect(within(folha).getByText("Operador A · folga")).toBeInTheDocument();
    expect(within(folha).getByText("Buffet grande")).toBeInTheDocument();
    expect(within(folha).queryByText("Alerta interno fictício")).toBeNull();
    expect(document.body).toHaveClass("imprimindo-calendario");
    expect([...document.head.querySelectorAll("style")].some((s) => s.textContent?.includes("size: A4 landscape"))).toBe(true);
  });

  test("depois de imprimir, não deixa nada para trás", async () => {
    await imprimir();
    await act(async () => { window.dispatchEvent(new Event("afterprint")); });
    expect(document.querySelector(".cal-impressao")).toBeNull();
    expect(document.body).not.toHaveClass("imprimindo-calendario");
    expect([...document.head.querySelectorAll("style")].some((s) => s.textContent?.includes("size: A4 landscape"))).toBe(false);
  });

  test("a folha respeita as camadas escondidas e avisa o que não carregou", async () => {
    localStorage.setItem("calendario:camadas:u1", JSON.stringify(["folgas"]));
    vi.mocked(getCalendar).mockResolvedValue({ ...visao, fontes: [{ camada: "eventos" as const, estado: "erro" as const }] });
    await imprimir();
    const folha = document.querySelector<HTMLElement>(".cal-impressao")!;
    expect(within(folha).queryByText("Operador A · folga")).toBeNull();
    expect(within(folha).getByText(/Não carregou: Painel de eventos/)).toBeInTheDocument();
  });
});
