import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { CalendarNote, CalendarOptions, CalendarView } from "../../../api/client";
import { SessionContext, type SessionContextValue } from "../../../context/SessionContext";

// Achados da revisão do PR 4. Dados fictícios (repositório público).
vi.mock("../../../api/client", () => ({
  getCalendar: vi.fn(), getCalendarOptions: vi.fn(), getCalendarNote: vi.fn(), createCalendarNote: vi.fn(),
  updateCalendarNote: vi.fn(), deleteCalendarNote: vi.fn(), setCalendarNoteDone: vi.fn(),
  getCalendarCategories: vi.fn(), saveCalendarCategory: vi.fn(), getCalendarDates: vi.fn(), saveCalendarDate: vi.fn(),
}));

import { createCalendarNote, getCalendar, getCalendarCategories, getCalendarDates, getCalendarNote, getCalendarOptions, saveCalendarCategory, saveCalendarDate, updateCalendarNote } from "../../../api/client";
import { Calendario } from "../Calendario";

const categoria = { id: "c1", name: "Lembrete", color: "#2F5F98", icon: "bell", effect: "NENHUM" as const, isActive: true, sortOrder: 10 };
const opcoes: CalendarOptions = { hoje: "2026-12-04", categorias: [categoria] };
const serie: CalendarNote = {
  id: "n1", title: "Reunião de equipe", description: null, categoryId: "c1", category: categoria,
  startDate: "2026-03-06", endDate: "2026-03-06", allDay: true, startTime: null, endTime: null, shift: "DIA_TODO", areaId: null,
  priority: "NORMAL", recurrence: "SEMANAL", weekdays: [5], recurrenceUntil: null, showOnBoard: false, done: false, completedDates: [],
  createdByName: "Operador", updatedByName: null,
};
const visao: CalendarView = { inicio: "2026-11-29", fim: "2027-01-02", hoje: "2026-12-04", fontes: [{ camada: "anotacoes", estado: "ok" }], itens: [], previsao: [], alertas: [] };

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
const achar = (role: string, name: string | RegExp) => screen.findByRole(role, { name }, { timeout: 8000 });
const digitar = (rotulo: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(rotulo), { target: { value } });
const url = () => screen.getByTestId("url").textContent;
const novaPreenchida = async () => {
  fireEvent.click(await achar("button", "Nova anotação"));
  await achar("combobox", "Categoria");
  digitar("Título", "Lembrete fictício");
  digitar("Categoria", "c1");
};

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-04T12:00:00"));
  vi.mocked(getCalendar).mockResolvedValue(visao);
  vi.mocked(getCalendarOptions).mockResolvedValue(opcoes);
  vi.mocked(getCalendarNote).mockResolvedValue(serie);
  vi.mocked(createCalendarNote).mockResolvedValue(serie);
  vi.mocked(updateCalendarNote).mockResolvedValue(serie);
  vi.mocked(getCalendarCategories).mockResolvedValue({ categorias: [categoria] });
  vi.mocked(getCalendarDates).mockResolvedValue({ regras: [] });
  vi.mocked(saveCalendarCategory).mockResolvedValue(categoria);
});
afterEach(() => vi.useRealTimers());

describe("salvando", () => {
  test("não dá para fechar no meio do salvamento", async () => {
    vi.mocked(createCalendarNote).mockReturnValue(new Promise(() => {}));
    abrir();
    await novaPreenchida();
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    fireEvent.click(screen.getByRole("button", { name: "Fechar" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByText("Descartar o que foi digitado?")).toBeNull();
    expect(screen.getByRole("button", { name: "Cancelar" })).toBeDisabled();
  });

  test("se o voltar do navegador fechou antes da resposta, ela não volta de novo", async () => {
    let responder: (n: CalendarNote) => void = () => {};
    vi.mocked(createCalendarNote).mockReturnValue(new Promise((r) => { responder = r; }));
    abrir("/calendario?mes=2026-12");
    fireEvent.click(await achar("button", /^10 de dezembro/));
    fireEvent.click(await achar("button", "Nova anotação neste dia"));
    await achar("combobox", "Categoria");
    digitar("Título", "Lembrete fictício");
    digitar("Categoria", "c1");
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await act(async () => voltar());
    expect(url()).toBe("?mes=2026-12&data=2026-12-10");
    await act(async () => responder(serie));
    expect(url()).toBe("?mes=2026-12&data=2026-12-10");
    await waitFor(() => expect(getCalendar).toHaveBeenCalledTimes(2));
  });
});

describe("depois de salvar", () => {
  test("série que começou meses atrás não tira a pessoa do mês", async () => {
    abrir("/calendario?mes=2026-12&anotacao=n1&ocorrencia=2026-12-11");
    await achar("button", "Salvar");
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(url()).toBe("?mes=2026-12");
  });

  test("data anterior ao limite da navegação: fecha, sem convidar a salvar de novo", async () => {
    abrir();
    await novaPreenchida();
    digitar("Data", "2015-05-10");
    vi.mocked(createCalendarNote).mockResolvedValue({ ...serie, startDate: "2015-05-10", endDate: "2015-05-10", recurrence: "NENHUMA" });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(createCalendarNote).toHaveBeenCalledTimes(1);
  });

  test("anotação marcada para outro mês leva até ele", async () => {
    abrir();
    await novaPreenchida();
    digitar("Data", "2027-03-10");
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(url()).toBe("?mes=2027-03"));
  });
});

describe("cadastros", () => {
  test("deslocamento negativo pode ser digitado desde o sinal", async () => {
    vi.mocked(saveCalendarDate).mockResolvedValue({} as never);
    abrir("/calendario?config=datas");
    fireEvent.click(await achar("button", "Nova data"));
    digitar("Nome", "Data móvel fictícia");
    digitar("Regra", "PASCOA");
    const campo = screen.getByLabelText(/Deslocamento em dias/) as HTMLInputElement;
    // Num campo numérico, o "-" sozinho chega como vazio.
    fireEvent.change(campo, { target: { value: "" } });
    expect(campo.value).toBe("");
    fireEvent.change(campo, { target: { value: "-47" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(saveCalendarDate).toHaveBeenCalledWith(expect.objectContaining({ offsetDays: -47 }), undefined));
  });

  test("fechar com o formulário alterado pede confirmação", async () => {
    abrir("/calendario?config=categorias");
    fireEvent.click(await achar("button", "Nova categoria"));
    digitar("Nome", "Entregas");
    fireEvent.click(screen.getByRole("button", { name: "Fechar" }));
    expect(screen.getByText("Descartar o que foi digitado?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Descartar" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(saveCalendarCategory).not.toHaveBeenCalled();
  });

  test("não fecha no meio do salvamento", async () => {
    vi.mocked(saveCalendarCategory).mockReturnValue(new Promise(() => {}));
    abrir("/calendario?config=categorias");
    fireEvent.click(await achar("button", "Nova categoria"));
    digitar("Nome", "Entregas");
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    fireEvent.click(screen.getByRole("button", { name: "Fechar" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
