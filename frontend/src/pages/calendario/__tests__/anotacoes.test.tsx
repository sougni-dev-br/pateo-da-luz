import { configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { CalendarNote, CalendarOptions, CalendarView } from "../../../api/client";
import { SessionContext, type SessionContextValue } from "../../../context/SessionContext";

// Anotações na tela do Calendário. Dados fictícios (repositório público).
vi.mock("../../../api/client", () => ({
  getCalendar: vi.fn(), getCalendarOptions: vi.fn(), getCalendarNote: vi.fn(), createCalendarNote: vi.fn(),
  updateCalendarNote: vi.fn(), deleteCalendarNote: vi.fn(), setCalendarNoteDone: vi.fn(),
}));

import { createCalendarNote, deleteCalendarNote, getCalendar, getCalendarNote, getCalendarOptions, setCalendarNoteDone, updateCalendarNote } from "../../../api/client";
import { Calendario } from "../Calendario";

const categoria = { id: "c1", name: "Lembrete", color: "#2F5F98", icon: "bell", effect: "NENHUM" as const, isActive: true, sortOrder: 0 };
const bloqueio = { ...categoria, id: "c3", name: "Bloqueio de ambiente", effect: "BLOQUEIO_AMBIENTE" as const };
const opcoes: CalendarOptions = {
  hoje: "2026-12-04", categorias: [categoria, { ...categoria, id: "c2", name: "Reunião" }, bloqueio],
  ambientes: [{ id: "area-1", name: "Varanda", isActive: true }, { id: "area-2", name: "Salão", isActive: true }, { id: "area-3", name: "Porão", isActive: false }],
};
const nota: CalendarNote = {
  id: "n1", title: "Reunião de equipe", description: "Pauta fictícia", categoryId: "c2", category: { ...categoria, id: "c2", name: "Reunião" },
  startDate: "2026-12-04", endDate: "2026-12-04", allDay: false, startTime: "23:30", endTime: null, shift: "JANTAR", areaId: "area-1",
  priority: "NORMAL", recurrence: "SEMANAL", weekdays: [5], recurrenceUntil: null, showOnBoard: false, done: false, completedDates: [],
  createdByName: "Operador", updatedByName: null,
  visibility: "PUBLICA", mine: true, can: { edit: true, remove: true, complete: true }, sharedGroups: [], sharedUsers: [],
};
const visao: CalendarView = {
  inicio: "2026-11-29", fim: "2027-01-02", hoje: "2026-12-04", fontes: [{ camada: "anotacoes", estado: "ok" }], previsao: [], alertas: [],
  itens: [{
    id: "anotacoes:n1:2026-12-11", origem: "anotacoes", tipo: "anotacao", titulo: "Reunião de equipe", inicio: "2026-12-11T23:30", fim: "2026-12-11",
    diaInteiro: false, turno: "JANTAR", ambiente: null, pessoas: null, status: null, cor: "#2F5F98", prioridade: "NORMAL",
    linkOrigem: "/calendario?anotacao=n1&data=2026-12-11", sensivel: true,
  }],
};

// Com a máquina carregada (suíte inteira) o 1 s padrão do waitFor estoura: os `achar` já esperam 8 s, e os demais esperam o mesmo.
configure({ asyncUtilTimeout: 8000 });

const Endereco = () => <output data-testid="url">{useLocation().search}</output>;
const todas = { view: true, create: true, edit: true, delete: true, approve: false, admin: false };
const soVer = { ...todas, create: false, edit: false, delete: false };
const abrir = (url = "/calendario?mes=2026-12", permissao = todas) => render(
  <MemoryRouter initialEntries={[url]}>
    <SessionContext.Provider value={{ user: { id: "u1", role: "VISUALIZACAO", modulePermissions: { calendar: permissao } } } as unknown as SessionContextValue}>
      <Calendario />
      <Endereco />
    </SessionContext.Provider>
  </MemoryRouter>,
);
const achar = (role: string, name: string | RegExp) => screen.findByRole(role, { name }, { timeout: 8000 });
const digitar = (rotulo: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(rotulo), { target: { value } });

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-04T12:00:00"));
  vi.mocked(getCalendar).mockResolvedValue(visao);
  vi.mocked(getCalendarOptions).mockResolvedValue(opcoes);
  vi.mocked(getCalendarNote).mockResolvedValue(nota);
  vi.mocked(createCalendarNote).mockResolvedValue(nota);
  vi.mocked(updateCalendarNote).mockResolvedValue(nota);
  vi.mocked(deleteCalendarNote).mockResolvedValue({ ok: true });
  vi.mocked(setCalendarNoteDone).mockResolvedValue({ ...nota, completedDates: ["2026-12-11"] });
});
afterEach(() => vi.useRealTimers());

describe("criar", () => {
  test("título, categoria e data bastam; o mês recarrega", async () => {
    abrir();
    fireEvent.click(await achar("button", "Nova anotação"));
    await achar("combobox", "Categoria");
    digitar("Título", "  Ligar para o fornecedor  ");
    digitar("Categoria", "c1");
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(createCalendarNote).toHaveBeenCalledWith({
      title: "Ligar para o fornecedor", description: null, categoryId: "c1", startDate: "2026-12-04", endDate: "2026-12-04", allDay: true,
      startTime: null, endTime: null, shift: "DIA_TODO", areaId: null, priority: "NORMAL", recurrence: "NENHUMA", weekdays: [], recurrenceUntil: null, showOnBoard: false,
      visibility: "PUBLICA", groupIds: [], userIds: [],
    }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(getCalendar).toHaveBeenCalledTimes(2);
  });

  test("sem título ou categoria, avisa e não envia", async () => {
    abrir();
    fireEvent.click(await achar("button", "Nova anotação"));
    await achar("combobox", "Categoria");
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(screen.getByText("Informe o título.")).toBeInTheDocument();
    expect(screen.getByText("Escolha a categoria.")).toBeInTheDocument();
    expect(createCalendarNote).not.toHaveBeenCalled();
  });

  test("a partir de um dia, a data vem preenchida; salvar volta ao dia", async () => {
    abrir();
    fireEvent.click(await achar("button", /^15 de dezembro/));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Nova anotação neste dia" }));
    await achar("combobox", "Categoria");
    expect(screen.getByLabelText("Data")).toHaveValue("2026-12-15");
    digitar("Título", "Limpeza");
    digitar("Categoria", "c1");
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(screen.getByRole("dialog")).toHaveTextContent("terça-feira, 15 de dezembro"));
  });

  test("mais opções: horário e repetição semanal vão no envio", async () => {
    abrir();
    fireEvent.click(await achar("button", "Nova anotação"));
    await achar("combobox", "Categoria");
    digitar("Título", "Reunião");
    digitar("Categoria", "c2");
    fireEvent.click(screen.getByRole("button", { name: "Mais opções" }));
    fireEvent.click(screen.getByRole("switch", { name: "Dia inteiro" }));
    digitar("Começa às", "21:00");
    digitar("Repete", "SEMANAL");
    fireEvent.click(screen.getByRole("button", { name: "segunda-feira" }));
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(createCalendarNote).toHaveBeenCalledWith(expect.objectContaining({ allDay: false, startTime: "21:00", recurrence: "SEMANAL", weekdays: [1] })));
  });

  test("a recusa do servidor aparece com o nome do campo em português, sem perder o que foi digitado", async () => {
    vi.mocked(createCalendarNote).mockRejectedValue(new Error("endDate: o fim é antes do início"));
    abrir();
    fireEvent.click(await achar("button", "Nova anotação"));
    await achar("combobox", "Categoria");
    digitar("Título", "Obra");
    digitar("Categoria", "c1");
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(await screen.findByText("Data final: o fim é antes do início")).toBeInTheDocument();
    expect(screen.getByLabelText("Título")).toHaveValue("Obra");
  });

  test("fechar com algo digitado pede confirmação", async () => {
    abrir();
    fireEvent.click(await achar("button", "Nova anotação"));
    await achar("combobox", "Categoria");
    digitar("Título", "Rascunho");
    fireEvent.click(screen.getByRole("button", { name: "Fechar" }));
    expect(screen.getByText("Descartar o que foi digitado?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Descartar" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(createCalendarNote).not.toHaveBeenCalled();
  });
});

describe("abrir uma anotação", () => {
  const link = "/calendario?anotacao=n1&data=2026-12-11";

  test("o link direto carrega a ficha; editar a série envia todos os campos e preserva o ambiente", async () => {
    abrir(link);
    expect(await screen.findByDisplayValue("Reunião de equipe", {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.getByText(/vale para a série inteira/i)).toBeInTheDocument();
    digitar("Título", "Reunião geral");
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(updateCalendarNote).toHaveBeenCalledWith("n1", expect.objectContaining({ title: "Reunião geral", areaId: "area-1", weekdays: [5], startDate: "2026-12-04" })));
  });

  test("ao salvar, envia a data da gravação lida: se outra pessoa gravou antes, o servidor recusa", async () => {
    vi.mocked(getCalendarNote).mockResolvedValue({ ...nota, updatedAt: "2026-12-03T10:00:00.000Z" });
    abrir(link);
    expect(await screen.findByDisplayValue("Reunião de equipe", {}, { timeout: 8000 })).toBeInTheDocument();
    vi.mocked(updateCalendarNote).mockRejectedValueOnce(new Error("A anotação mudou enquanto você mexia nela. Abra de novo e repita."));
    digitar("Título", "Reunião geral");
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(updateCalendarNote).toHaveBeenCalledWith("n1", expect.objectContaining({ title: "Reunião geral", updatedAt: "2026-12-03T10:00:00.000Z" })));
    expect(await screen.findByText(/mudou enquanto você mexia/)).toBeInTheDocument();
    // A tela antiga do servidor (ficha sem a data) segue gravando como antes.
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  test("depois de concluir, o salvar usa a data da ficha devolvida (a conclusão também grava)", async () => {
    vi.mocked(getCalendarNote).mockResolvedValue({ ...nota, recurrence: "NENHUMA", weekdays: [], updatedAt: "2026-12-03T10:00:00.000Z" });
    vi.mocked(setCalendarNoteDone).mockResolvedValue({ ...nota, recurrence: "NENHUMA", weekdays: [], done: true, updatedAt: "2026-12-03T11:00:00.000Z" });
    abrir(link);
    fireEvent.click(await achar("button", "Concluir"));
    await achar("button", "Reabrir");
    digitar("Título", "Reunião geral");
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(updateCalendarNote).toHaveBeenCalledWith("n1", expect.objectContaining({ updatedAt: "2026-12-03T11:00:00.000Z" })));
  });

  test("concluir vale só para a ocorrência do dia", async () => {
    abrir(link);
    fireEvent.click(await achar("button", "Concluir em 11/12"));
    await waitFor(() => expect(setCalendarNoteDone).toHaveBeenCalledWith("n1", { done: true, date: "2026-12-11" }));
    expect(await achar("button", "Reabrir em 11/12")).toBeInTheDocument();
  });

  test("excluir pede confirmação e fecha", async () => {
    abrir(link);
    fireEvent.click(await achar("button", "Excluir"));
    expect(deleteCalendarNote).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirmar exclusão" }));
    await waitFor(() => expect(deleteCalendarNote).toHaveBeenCalledWith("n1"));
    await waitFor(() => expect(screen.queryByDisplayValue("Reunião de equipe")).toBeNull());
  });

  test("quem só vê lê a anotação, sem salvar, concluir ou excluir", async () => {
    vi.mocked(getCalendarNote).mockResolvedValue({ ...nota, mine: false, can: { edit: false, remove: false, complete: false } });
    abrir(link, soVer);
    expect(await screen.findByDisplayValue("Reunião de equipe", {}, { timeout: 8000 })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Salvar|Concluir|Excluir/ })).toBeNull();
  });

  test("do painel do dia chega-se à anotação e fechar volta ao dia", async () => {
    abrir();
    fireEvent.click(await achar("button", /^11 de dezembro/));
    fireEvent.click(await achar("button", "Abrir anotação: Reunião de equipe"));
    await screen.findByDisplayValue("Reunião de equipe", {}, { timeout: 8000 });
    expect(screen.getByTestId("url")).toHaveTextContent("anotacao=n1");
    fireEvent.click(screen.getByRole("button", { name: "Fechar" }));
    await waitFor(() => expect(screen.getByRole("dialog")).toHaveTextContent("sexta-feira, 11 de dezembro"));
    expect(screen.getByTestId("url")).not.toHaveTextContent("anotacao");
  });

  test("anotação que não existe mais avisa", async () => {
    vi.mocked(getCalendarNote).mockRejectedValue(new Error("Anotação não encontrada."));
    abrir(link);
    expect(await screen.findByText("Anotação não encontrada.", {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Salvar" })).toBeNull();
  });

  test("identificador estranho na URL é ignorado", async () => {
    abrir("/calendario?mes=2026-12&anotacao=../users");
    await achar("button", /^10 de dezembro/);
    expect(getCalendarNote).not.toHaveBeenCalled();
  });
});

describe("ambiente", () => {
  const novaCom = async (categoriaId: string) => {
    abrir();
    fireEvent.click(await achar("button", "Nova anotação"));
    await achar("combobox", "Categoria");
    digitar("Título", "Dedetização");
    digitar("Categoria", categoriaId);
  };
  const salvar = () => fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

  test("só aparece na categoria que bloqueia ambiente, com os ativos", async () => {
    await novaCom("c1");
    expect(screen.queryByLabelText(/^Ambiente/)).toBeNull();
    digitar("Categoria", "c3");
    const opcoesDoCampo = within(screen.getByLabelText(/^Ambiente/)).getAllByRole("option").map((o) => o.textContent);
    expect(opcoesDoCampo).toEqual(["Nenhum ambiente", "Varanda", "Salão"]);
  });

  test("o ambiente escolhido vai no envio", async () => {
    await novaCom("c3");
    digitar(/^Ambiente/, "area-2");
    salvar();
    await waitFor(() => expect(createCalendarNote).toHaveBeenCalledWith(expect.objectContaining({ categoryId: "c3", areaId: "area-2" })));
  });

  test("trocar para uma categoria sem bloqueio solta o ambiente", async () => {
    await novaCom("c3");
    digitar(/^Ambiente/, "area-2");
    digitar("Categoria", "c1");
    salvar();
    await waitFor(() => expect(createCalendarNote).toHaveBeenCalledWith(expect.objectContaining({ categoryId: "c1", areaId: null })));
  });

  test("passar para Só eu solta a categoria de bloqueio e o ambiente junto", async () => {
    await novaCom("c3");
    digitar(/^Ambiente/, "area-2");
    digitar("Quem vê", "PRIVADA");
    expect(screen.queryByLabelText(/^Ambiente/)).toBeNull();
    digitar("Categoria", "c1");
    digitar("Quem vê", "PUBLICA");
    salvar();
    await waitFor(() => expect(createCalendarNote).toHaveBeenCalledWith(expect.objectContaining({ categoryId: "c1", areaId: null })));
  });

  test("o ambiente desativado da anotação continua escolhido", async () => {
    vi.mocked(getCalendarNote).mockResolvedValue({ ...nota, categoryId: "c3", category: bloqueio, areaId: "area-3" });
    abrir("/calendario?mes=2026-12&anotacao=n1&data=2026-12-11");
    expect(await screen.findByLabelText(/^Ambiente/, {}, { timeout: 8000 })).toHaveValue("area-3");
    expect(screen.getByRole("option", { name: "Porão (desativado)" })).toBeInTheDocument();
  });

  test("sem ambiente cadastrado, o campo explica", async () => {
    vi.mocked(getCalendarOptions).mockResolvedValue({ ...opcoes, ambientes: [] });
    await novaCom("c3");
    expect(screen.getByText("Nenhum ambiente cadastrado nas Reservas.")).toBeInTheDocument();
  });
});
