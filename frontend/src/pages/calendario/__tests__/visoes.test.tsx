import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { CalendarItem, CalendarNote, CalendarView } from "../../../api/client";
import { SessionContext, type SessionContextValue } from "../../../context/SessionContext";

// Semana, Dia, Agenda, busca e painel Atenção. Dados fictícios (repositório público).
vi.mock("../../../api/client", () => ({ getCalendar: vi.fn(), getCalendarOptions: vi.fn(), getCalendarNote: vi.fn(), createCalendarNote: vi.fn() }));

import { createCalendarNote, getCalendar, getCalendarNote, getCalendarOptions } from "../../../api/client";
import { Calendario } from "../Calendario";

const item = (campos: Partial<CalendarItem> & { id: string; titulo: string }): CalendarItem => ({
  origem: "anotacoes", tipo: "anotacao", inicio: "2026-12-10", fim: "2026-12-10", diaInteiro: true, turno: "DIA_TODO",
  ambiente: null, pessoas: null, status: null, cor: "#2F5F98", prioridade: "NORMAL", linkOrigem: null, sensivel: false, ...campos,
});
const visao: CalendarView = {
  inicio: "2026-11-29", fim: "2027-01-02", hoje: "2026-12-04",
  fontes: [{ camada: "anotacoes", estado: "ok" }, { camada: "eventos", estado: "ok" }],
  itens: [
    item({ id: "anotacoes:n0:2026-12-02", titulo: "Coisa antiga", inicio: "2026-12-02", fim: "2026-12-02" }),
    item({ id: "anotacoes:n1:2026-12-10", titulo: "Entrega de bebidas", inicio: "2026-12-10T09:00", diaInteiro: false, turno: "ALMOCO" }),
    item({ id: "e1", titulo: "Feira Exemplo", origem: "eventos", tipo: "evento_externo", linkOrigem: "/operacao/eventos?data=2026-12-10" }),
    item({ id: "anotacoes:n2:2026-12-10", titulo: "Manutenção", inicio: "2026-12-10T23:30", diaInteiro: false, turno: "JANTAR" }),
    item({ id: "anotacoes:n3:2026-12-10", titulo: "Quarta coisa" }),
  ],
  previsao: [],
  alertas: [
    { data: "2026-12-02", tipo: "x", gravidade: "conflito", mensagem: "Alerta que já passou.", itens: [] },
    { data: "2026-12-10", tipo: "dia_fechado_com_evento", gravidade: "info", mensagem: "Há evento num dia fechado.", itens: ["e1"] },
  ],
};

let voltar: () => void = () => {};
function Endereco() {
  const navegar = useNavigate();
  voltar = () => void navegar(-1);
  return <output data-testid="url">{useLocation().search}</output>;
}
const abrir = (url = "/calendario?mes=2026-12") => render(
  <MemoryRouter initialEntries={[url]}>
    <SessionContext.Provider value={{ user: { id: "u1", role: "ADMIN" } } as unknown as SessionContextValue}>
      <Calendario />
      <Endereco />
    </SessionContext.Provider>
  </MemoryRouter>,
);
const url = () => screen.getByTestId("url").textContent;
const achar = (role: string, name: string | RegExp) => screen.findByRole(role, { name }, { timeout: 8000 });
const titulo = () => screen.getByRole("heading", { level: 1 }).textContent;
const aba = async (nome: string) => fireEvent.click(await achar("tab", nome));
const estreitar = (sim: boolean) => {
  window.matchMedia = ((consulta: string) => ({ matches: sim && consulta.includes("640"), addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
};
const originalMatchMedia = window.matchMedia;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-04T12:00:00"));
  vi.mocked(getCalendar).mockResolvedValue(visao);
  vi.mocked(getCalendarNote).mockReturnValue(new Promise(() => {}));
  vi.mocked(getCalendarOptions).mockResolvedValue({ hoje: "2026-12-04", ambientes: [], categorias: [{ id: "c1", name: "Lembrete", color: "#2F5F98", icon: "bell", effect: "NENHUM", isActive: true, sortOrder: 1 }] });
});
afterEach(() => { vi.useRealTimers(); window.matchMedia = originalMatchMedia; });

describe("escolher a visão", () => {
  test("computador abre no Mês; celular, na Agenda", async () => {
    const { unmount } = abrir();
    expect(await achar("tab", "Mês")).toHaveAttribute("aria-selected", "true");
    unmount();
    estreitar(true);
    abrir();
    expect(await achar("tab", "Agenda")).toHaveAttribute("aria-selected", "true");
  });

  test("a escolha vai para o endereço e é lembrada", async () => {
    const { unmount } = abrir("/calendario");
    await aba("Semana");
    expect(url()).toContain("vista=semana");
    expect(url()).toContain("ref=2026-12-04");
    unmount();
    abrir("/calendario");
    expect(await achar("tab", "Semana")).toHaveAttribute("aria-selected", "true");
  });

  test("o endereço manda na preferência", async () => {
    localStorage.setItem("calendario:vista:u1", "agenda");
    abrir("/calendario?vista=dia&ref=2026-12-10");
    expect(await achar("tab", "Dia")).toHaveAttribute("aria-selected", "true");
  });
});

describe("semana", () => {
  test("pede de domingo a sábado e mostra todos os itens do dia", async () => {
    abrir("/calendario?vista=semana&ref=2026-12-10");
    const dia = await achar("region", /10 de dezembro/);
    expect(getCalendar).toHaveBeenCalledWith("2026-12-06", "2026-12-12", expect.anything());
    expect(titulo()).toBe("6 a 12 de dezembro de 2026");
    for (const nome of ["Entrega de bebidas", "Feira Exemplo", "Manutenção", "Quarta coisa"]) expect(within(dia).getByText(nome)).toBeInTheDocument();
    expect(screen.getAllByRole("region", { name: /de dezembro/ })).toHaveLength(7);
  });

  test("setas andam uma semana; Hoje volta", async () => {
    abrir("/calendario?vista=semana&ref=2026-12-10");
    fireEvent.click(await achar("button", "Próxima semana"));
    await waitFor(() => expect(url()).toContain("ref=2026-12-17"));
    fireEvent.click(screen.getByRole("button", { name: "Hoje" }));
    await waitFor(() => expect(url()).toContain("ref=2026-12-04"));
  });

  test("o título do dia abre o painel; o voltar fecha", async () => {
    abrir("/calendario?vista=semana&ref=2026-12-10");
    fireEvent.click(within(await achar("region", /10 de dezembro/)).getByRole("button", { name: /Abrir o dia 10 de dezembro/ }));
    expect(await achar("dialog", /10 de dezembro/)).toBeInTheDocument();
    await act(async () => voltar());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(url()).toContain("vista=semana");
  });
});

describe("dia", () => {
  test("divide por turno, inclusive os vazios, e o item das 23:30 fica no próprio dia", async () => {
    abrir("/calendario?vista=dia&ref=2026-12-10");
    await achar("heading", "Jantar");
    expect(getCalendar).toHaveBeenCalledWith("2026-12-10", "2026-12-10", expect.anything());
    for (const turno of ["Almoço", "Happy hour", "Jantar"]) expect(screen.getByRole("heading", { name: turno })).toBeInTheDocument();
    expect(screen.getByText("Nada marcado.")).toBeInTheDocument();
    expect(screen.getByText(/23:30/)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("a data do link vira o dia mostrado", async () => {
    localStorage.setItem("calendario:vista:u1", "dia");
    abrir("/calendario?data=2026-12-10");
    await achar("heading", "Jantar");
    expect(getCalendar).toHaveBeenCalledWith("2026-12-10", "2026-12-10", expect.anything());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("anotação salva em outra data leva a tela até ela", async () => {
    vi.mocked(createCalendarNote).mockResolvedValue({} as CalendarNote);
    abrir("/calendario?vista=dia&ref=2026-12-10");
    fireEvent.click(await achar("button", "Nova anotação"));
    await achar("combobox", "Categoria");
    expect(screen.getByLabelText("Data")).toHaveValue("2026-12-10");
    fireEvent.change(screen.getByLabelText("Título"), { target: { value: "Lembrete fictício" } });
    fireEvent.change(screen.getByLabelText("Categoria"), { target: { value: "c1" } });
    fireEvent.change(screen.getByLabelText("Data"), { target: { value: "2026-12-17" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(url()).toContain("ref=2026-12-17"));
    expect(url()).toContain("vista=dia");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("agenda", () => {
  test("começa em hoje; os dias anteriores aparecem a pedido", async () => {
    abrir("/calendario?vista=agenda&mes=2026-12");
    await achar("region", /10 de dezembro/);
    expect(getCalendar).toHaveBeenCalledWith("2026-12-01", "2026-12-31", expect.anything());
    expect(screen.queryByText("Coisa antiga")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Mostrar dias anteriores (1)" }));
    expect(screen.getByText("Coisa antiga")).toBeInTheDocument();
  });

  test("mês sem nada diz que não há nada", async () => {
    vi.mocked(getCalendar).mockResolvedValue({ ...visao, itens: [], alertas: [] });
    abrir("/calendario?vista=agenda&mes=2026-12");
    expect(await screen.findByText("Nada marcado daqui até o fim do mês nas camadas visíveis.", {}, { timeout: 8000 })).toBeInTheDocument();
  });

  test("abrir uma anotação direto da lista", async () => {
    abrir("/calendario?vista=agenda&mes=2026-12");
    fireEvent.click(await achar("button", "Abrir anotação: Entrega de bebidas"));
    expect(url()).toContain("anotacao=n1");
    expect(url()).toContain("ocorrencia=2026-12-10");
    expect(url()).toContain("vista=agenda");
  });
});

describe("busca no período", () => {
  test("lista só o que bate e diz o que foi pesquisado; limpar devolve a visão", async () => {
    abrir("/calendario?mes=2026-12");
    await achar("button", /^10 de dezembro/);
    fireEvent.change(screen.getByLabelText("Buscar no período"), { target: { value: "manutencao" } });
    expect(screen.getByText("Manutenção")).toBeInTheDocument();
    expect(screen.queryByText("Entrega de bebidas")).toBeNull();
    expect(screen.getByText(/1 resultado entre 29\/11 e 02\/01/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Limpar busca" }));
    expect(await achar("button", /^10 de dezembro/)).toBeInTheDocument();
  });

  test("sem resultado, avisa que meses fora do período não entram", async () => {
    abrir("/calendario?mes=2026-12");
    await achar("button", /^10 de dezembro/);
    fireEvent.change(screen.getByLabelText("Buscar no período"), { target: { value: "inexistente" } });
    expect(screen.getByText(/Nada encontrado.*fora desse período não entram/)).toBeInTheDocument();
  });
});

describe("painel Atenção", () => {
  test("mostra o que está por vir e abre o dia", async () => {
    abrir("/calendario?mes=2026-12");
    const painel = await achar("region", "Atenção");
    expect(within(painel).queryByText("Alerta que já passou.")).toBeNull();
    fireEvent.click(within(painel).getByRole("button", { name: /Há evento num dia fechado/ }));
    expect(await achar("dialog", /10 de dezembro/)).toBeInTheDocument();
  });

  test("muitos alertas: três à vista e o resto a pedido", async () => {
    const alertas = [11, 12, 13, 14, 15].map((d) => ({ data: `2026-12-${d}`, tipo: "x", gravidade: "info" as const, mensagem: `Aviso ${d}.`, itens: [] }));
    vi.mocked(getCalendar).mockResolvedValue({ ...visao, alertas });
    abrir("/calendario?mes=2026-12");
    const painel = await achar("region", "Atenção");
    expect(within(painel).getAllByRole("listitem")).toHaveLength(3);
    fireEvent.click(within(painel).getByRole("button", { name: "Ver todos (5)" }));
    expect(within(painel).getAllByRole("listitem")).toHaveLength(5);
  });

  test("sem alerta, o painel não aparece", async () => {
    vi.mocked(getCalendar).mockResolvedValue({ ...visao, alertas: [] });
    abrir("/calendario?mes=2026-12");
    await achar("button", /^10 de dezembro/);
    expect(screen.queryByRole("region", { name: "Atenção" })).toBeNull();
  });
});

describe("achados da revisão", () => {
  test("estreitar a janela não troca a visão nem apaga o que se digita", async () => {
    let estreito = false;
    const ouvintes: Array<() => void> = [];
    window.matchMedia = ((consulta: string) => ({
      get matches() { return estreito && consulta.includes("640"); },
      addEventListener: (_: string, f: () => void) => ouvintes.push(f), removeEventListener() {},
    })) as unknown as typeof window.matchMedia;
    abrir("/calendario");
    fireEvent.click(await achar("button", "Nova anotação"));
    await achar("combobox", "Categoria");
    fireEvent.change(screen.getByLabelText("Título"), { target: { value: "Texto fictício" } });
    await act(async () => { estreito = true; ouvintes.forEach((f) => f()); });
    expect(screen.getByLabelText("Título")).toHaveValue("Texto fictício");
    expect(getCalendar).toHaveBeenCalledTimes(1);
  });

  test("na visão do Dia não há botão que leve ao próprio dia", async () => {
    abrir("/calendario?vista=dia&ref=2026-12-10");
    await achar("heading", "Jantar");
    expect(screen.queryByRole("region", { name: "Atenção" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Buscar no período"), { target: { value: "manutencao" } });
    expect(screen.getByRole("heading", { name: /10 de dezembro/, level: 2 })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /10 de dezembro/ })).toBeNull();
  });

  test("olhando outro mês, a anotação nova nasce nele, mesmo com hoje na grade", async () => {
    abrir("/calendario?mes=2026-11");
    fireEvent.click(await achar("button", "Nova anotação"));
    await achar("combobox", "Categoria");
    expect(screen.getByLabelText("Data")).toHaveValue("2026-11-01");
  });

  test("a lista também avisa alta demanda", async () => {
    vi.mocked(getCalendar).mockResolvedValue({ ...visao, itens: [item({ id: "d1", titulo: "Data Fictícia", origem: "datas", tipo: "data", status: "ALTA_DEMANDA" })] });
    abrir("/calendario?vista=agenda&mes=2026-12");
    expect(await screen.findByText("Data Fictícia · alta demanda", {}, { timeout: 8000 })).toBeInTheDocument();
  });

  test("na Agenda, o que se salva com data passada fica à vista", async () => {
    vi.mocked(createCalendarNote).mockResolvedValue({} as CalendarNote);
    abrir("/calendario?vista=agenda&mes=2026-12");
    fireEvent.click(await achar("button", "Nova anotação"));
    await achar("combobox", "Categoria");
    fireEvent.change(screen.getByLabelText("Título"), { target: { value: "Lembrete fictício" } });
    fireEvent.change(screen.getByLabelText("Categoria"), { target: { value: "c1" } });
    fireEvent.change(screen.getByLabelText("Data"), { target: { value: "2026-12-02" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(await screen.findByText("Coisa antiga", {}, { timeout: 8000 })).toBeInTheDocument();
  });

  test("ir ao Mês e voltar para a Semana mantém a semana que se via", async () => {
    abrir("/calendario?vista=semana&ref=2026-12-17");
    await achar("region", /17 de dezembro/);
    await aba("Mês");
    await achar("button", /^17 de dezembro/);
    await aba("Semana");
    expect(url()).toContain("ref=2026-12-17");
  });

  test("limpar a busca devolve o foco ao campo; a aba aponta para o painel", async () => {
    abrir("/calendario?mes=2026-12");
    await achar("button", /^10 de dezembro/);
    fireEvent.change(screen.getByLabelText("Buscar no período"), { target: { value: "feira" } });
    fireEvent.click(screen.getByRole("button", { name: "Limpar busca" }));
    expect(screen.getByLabelText("Buscar no período")).toHaveFocus();
    expect(screen.getByRole("tabpanel")).toHaveAccessibleName("Mês");
  });
});
