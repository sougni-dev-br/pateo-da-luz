import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { SessionContext, type SessionContextValue } from "../../../context/SessionContext";

// Categorias e datas comemorativas. Dados fictícios (repositório público).
vi.mock("../../../api/client", () => ({
  getCalendar: vi.fn(async () => ({ inicio: "2026-11-29", fim: "2027-01-02", hoje: "2026-12-04", fontes: [], itens: [], previsao: [], alertas: [] })),
  getCalendarCategories: vi.fn(), saveCalendarCategory: vi.fn(), getCalendarDates: vi.fn(), saveCalendarDate: vi.fn(),
}));

import { getCalendarCategories, getCalendarDates, saveCalendarCategory, saveCalendarDate } from "../../../api/client";
import { Calendario } from "../Calendario";

const categoria = { id: "c1", name: "Lembrete", color: "#2F5F98", icon: "bell", effect: "NENHUM" as const, isActive: true, sortOrder: 10 };
const maes = { id: "d1", name: "Dia das Mães", scope: "COMEMORATIVA" as const, rule: "DIA_DA_SEMANA_NO_MES" as const, month: 5, day: null, weekday: 0, nth: 2, offsetDays: 0, date: null, isHoliday: false, highDemand: true, isActive: true };

const abrir = (url: string, role = "ADMIN") => render(
  <MemoryRouter initialEntries={[url]}>
    <SessionContext.Provider value={{ user: { id: "u1", role, modulePermissions: { calendar: { view: true } } } } as unknown as SessionContextValue}>
      <Calendario />
    </SessionContext.Provider>
  </MemoryRouter>,
);
const achar = (role: string, name: string | RegExp) => screen.findByRole(role, { name }, { timeout: 8000 });
const digitar = (rotulo: string, value: string) => fireEvent.change(screen.getByLabelText(rotulo), { target: { value } });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getCalendarCategories).mockResolvedValue({ categorias: [categoria] });
  vi.mocked(getCalendarDates).mockResolvedValue({ regras: [maes] });
  vi.mocked(saveCalendarCategory).mockResolvedValue(categoria);
  vi.mocked(saveCalendarDate).mockResolvedValue(maes);
});

describe("acesso", () => {
  test("só quem administra vê a configuração", async () => {
    abrir("/calendario?mes=2026-12&config=categorias", "VISUALIZACAO");
    await achar("button", /^10 de dezembro/);
    expect(screen.queryByRole("button", { name: "Configurar" })).toBeNull();
    expect(getCalendarCategories).not.toHaveBeenCalled();
  });

  test("abre pela tela e volta ao mês", async () => {
    abrir("/calendario?mes=2026-12");
    fireEvent.click(await achar("button", "Configurar"));
    expect(await achar("button", "Editar Lembrete")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Voltar ao mês" }));
    expect(await achar("button", /^10 de dezembro/)).toBeInTheDocument();
  });
});

describe("categorias", () => {
  test("cria", async () => {
    abrir("/calendario?config=categorias");
    fireEvent.click(await achar("button", "Nova categoria"));
    digitar("Nome", "Entregas");
    digitar("Efeito no dia", "DIA_FECHADO");
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(saveCalendarCategory).toHaveBeenCalledWith(expect.objectContaining({ name: "Entregas", effect: "DIA_FECHADO", isActive: true }), undefined));
    await waitFor(() => expect(getCalendarCategories).toHaveBeenCalledTimes(2));
  });

  test("edita e mostra a recusa do servidor", async () => {
    vi.mocked(saveCalendarCategory).mockRejectedValue(new Error("Já existe um cadastro com este nome."));
    abrir("/calendario?config=categorias");
    fireEvent.click(await achar("button", "Editar Lembrete"));
    fireEvent.click(screen.getByRole("switch", { name: "Ativa" }));
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(await screen.findByText("Já existe um cadastro com este nome.")).toBeInTheDocument();
    expect(saveCalendarCategory).toHaveBeenCalledWith({ name: "Lembrete", color: "#2F5F98", icon: "bell", effect: "NENHUM", isActive: false, sortOrder: 10 }, "c1");
  });
});

describe("datas", () => {
  test("descreve a regra e edita", async () => {
    abrir("/calendario?config=datas");
    expect(await screen.findByText("2º domingo de maio", {}, { timeout: 8000 })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Editar Dia das Mães" }));
    fireEvent.click(screen.getByRole("switch", { name: "Alta demanda" }));
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(saveCalendarDate).toHaveBeenCalledWith(expect.objectContaining({ rule: "DIA_DA_SEMANA_NO_MES", month: 5, weekday: 0, nth: 2, highDemand: false }), "d1"));
  });

  test("cria uma data fixa", async () => {
    abrir("/calendario?config=datas");
    fireEvent.click(await achar("button", "Nova data"));
    digitar("Nome", "Aniversário da casa");
    digitar("Dia", "20");
    digitar("Mês", "3");
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(saveCalendarDate).toHaveBeenCalledWith(expect.objectContaining({ name: "Aniversário da casa", rule: "FIXA", day: 20, month: 3 }), undefined));
  });
});
