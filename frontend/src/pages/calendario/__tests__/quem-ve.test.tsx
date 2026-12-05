import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { CalendarItem, CalendarNote, CalendarView } from "../../../api/client";
import { SessionContext, type SessionContextValue } from "../../../context/SessionContext";

// Quem vê cada anotação. Dados fictícios (repositório público).
vi.mock("../../../api/client", () => ({
  getCalendar: vi.fn(), getCalendarOptions: vi.fn(), getCalendarNote: vi.fn(), createCalendarNote: vi.fn(),
  updateCalendarNote: vi.fn(), deleteCalendarNote: vi.fn(), setCalendarNoteDone: vi.fn(),
  getCalendarGroups: vi.fn(), getCalendarPeople: vi.fn(), saveCalendarGroup: vi.fn(), getCalendarCategories: vi.fn(),
}));

import {
  createCalendarNote, getCalendar, getCalendarCategories, getCalendarGroups, getCalendarNote, getCalendarOptions, getCalendarPeople, saveCalendarGroup,
} from "../../../api/client";
import { Calendario } from "../Calendario";
import { lembretesEmAberto } from "../visoes";

const categoria = { id: "c1", name: "Lembrete", color: "#2F5F98", icon: "bell", effect: "NENHUM" as const, isActive: true, sortOrder: 0 };
const fechada = { ...categoria, id: "c9", name: "Casa fechada", effect: "DIA_FECHADO" as const };
const pessoas = [{ id: "u1", name: "Operador" }, { id: "u2", name: "Usuário Dois" }, { id: "u3", name: "Usuário Três" }];
const grupos = [{ id: "g1", name: "Cozinha", isActive: true, userIds: ["u2"] }, { id: "g2", name: "Antigo", isActive: false, userIds: [] }];

const nota: CalendarNote = {
  id: "n1", title: "Conferir câmara fria", description: null, categoryId: "c1", category: categoria,
  startDate: "2026-12-04", endDate: "2026-12-04", allDay: true, startTime: null, endTime: null, shift: "DIA_TODO", areaId: null,
  priority: "NORMAL", recurrence: "NENHUMA", weekdays: [], recurrenceUntil: null, showOnBoard: false, done: false, completedDates: [],
  createdByName: "Operador", updatedByName: null,
  visibility: "PUBLICA", mine: true, can: { edit: true, remove: true, complete: true }, sharedGroups: [], sharedUsers: [],
};

const item = (id: string, campos: Partial<CalendarItem> = {}): CalendarItem => ({
  id: `anotacoes:${id}:2026-12-05`, origem: "anotacoes", tipo: "anotacao", titulo: `Item ${id}`, inicio: "2026-12-05", fim: "2026-12-05",
  diaInteiro: true, turno: "DIA_TODO", ambiente: null, pessoas: null, status: null, cor: "#2F5F98", prioridade: "NORMAL",
  linkOrigem: null, sensivel: true, visibilidade: "PUBLICA", ...campos,
});

const visao = (itens: CalendarItem[] = []): CalendarView => ({
  inicio: "2026-11-29", fim: "2027-01-02", hoje: "2026-12-04", fontes: [{ camada: "anotacoes", estado: "ok" }], previsao: [], alertas: [], itens,
});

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
const opcoesDe = (rotulo: string) => within(screen.getByRole("combobox", { name: rotulo })).getAllByRole("option").map((o) => o.textContent);

async function novaAnotacao(permissao = todas) {
  abrir("/calendario?mes=2026-12", permissao);
  fireEvent.click(await achar("button", "Nova anotação"));
  await achar("combobox", "Categoria");
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-04T12:00:00"));
  vi.mocked(getCalendar).mockResolvedValue(visao());
  vi.mocked(getCalendarOptions).mockResolvedValue({ hoje: "2026-12-04", categorias: [categoria, fechada], ambientes: [] });
  vi.mocked(getCalendarNote).mockResolvedValue(nota);
  vi.mocked(createCalendarNote).mockResolvedValue(nota);
  vi.mocked(getCalendarGroups).mockResolvedValue({ grupos });
  vi.mocked(getCalendarPeople).mockResolvedValue({ pessoas });
  vi.mocked(getCalendarCategories).mockResolvedValue({ categorias: [categoria] });
  vi.mocked(saveCalendarGroup).mockResolvedValue(grupos[0]);
});
afterEach(() => vi.useRealTimers());

describe("campo Quem vê", () => {
  test("começa em Público e oferece as três opções", async () => {
    await novaAnotacao();
    expect(screen.getByLabelText("Quem vê")).toHaveValue("PUBLICA");
    expect(opcoesDe("Quem vê")).toEqual(["Público", "Grupo", "Só eu"]);
    expect(getCalendarPeople).not.toHaveBeenCalled();
  });

  test("grupo: escolhe grupos ativos e outras pessoas; sem ninguém, avisa e não envia", async () => {
    await novaAnotacao();
    digitar("Título", "Pedido de hortifrúti");
    digitar("Categoria", "c1");
    digitar("Quem vê", "GRUPO");
    await achar("checkbox", "Cozinha");
    expect(screen.queryByRole("checkbox", { name: /Antigo/ })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Operador" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(screen.getByText("Escolha pelo menos um grupo ou pessoa.")).toBeInTheDocument();
    expect(createCalendarNote).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("checkbox", { name: "Cozinha" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Usuário Três" }));
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(createCalendarNote).toHaveBeenCalledWith(expect.objectContaining({
      visibility: "GRUPO", groupIds: ["g1"], userIds: ["u3"], showOnBoard: false,
    })));
  });

  test("Só eu: sem Modo Lousa, sem categoria que fecha o dia e sem destinatários", async () => {
    await novaAnotacao();
    digitar("Título", "Ligar para o contador");
    fireEvent.click(screen.getByRole("button", { name: "Mais opções" }));
    fireEvent.click(screen.getByRole("switch", { name: "Mostrar no Modo Lousa" }));
    digitar("Categoria", "c9");
    digitar("Quem vê", "PRIVADA");
    expect(screen.queryByRole("switch", { name: "Mostrar no Modo Lousa" })).toBeNull();
    expect(opcoesDe("Categoria")).toEqual(["Escolha…", "Lembrete"]);
    expect(screen.getByLabelText("Categoria")).toHaveValue("");
    expect(screen.getByText(/Categorias que fecham o dia/)).toBeInTheDocument();
    digitar("Categoria", "c1");
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(createCalendarNote).toHaveBeenCalledWith(expect.objectContaining({
      visibility: "PRIVADA", groupIds: [], userIds: [], showOnBoard: false, categoryId: "c1",
    })));
  });

  test("quem só vê o Calendário cria apenas o que é só dele", async () => {
    await novaAnotacao(soVer);
    expect(screen.getByLabelText("Quem vê")).toHaveValue("PRIVADA");
    expect(opcoesDe("Quem vê")).toEqual(["Só eu"]);
    digitar("Título", "Trazer uniforme");
    digitar("Categoria", "c1");
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(createCalendarNote).toHaveBeenCalledWith(expect.objectContaining({ visibility: "PRIVADA" })));
    expect(getCalendarGroups).not.toHaveBeenCalled();
  });

  test("quem só vê cria a partir de um dia", async () => {
    abrir("/calendario?mes=2026-12&data=2026-12-11", soVer);
    fireEvent.click(await achar("button", "Nova anotação neste dia"));
    await achar("combobox", "Categoria");
    expect(screen.getByLabelText("Data")).toHaveValue("2026-12-11");
  });
});

describe("ficha da anotação", () => {
  test("membro do grupo: vê com quem é, pode concluir, não edita", async () => {
    vi.mocked(getCalendarNote).mockResolvedValue({
      ...nota, visibility: "GRUPO", mine: false, can: { edit: false, remove: false, complete: true },
      sharedGroups: [{ id: "g1", name: "Cozinha" }], sharedUsers: [{ id: "u1", name: "Operador" }],
    });
    abrir("/calendario?mes=2026-12&anotacao=n1", soVer);
    await achar("button", "Concluir");
    expect(screen.getByText("Grupo: Cozinha, Operador")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Salvar" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Excluir" })).toBeNull();
    expect(getCalendarPeople).not.toHaveBeenCalled();
  });

  test("autor que só vê edita e exclui o que é só dele", async () => {
    vi.mocked(getCalendarNote).mockResolvedValue({ ...nota, visibility: "PRIVADA" });
    abrir("/calendario?mes=2026-12&anotacao=n1", soVer);
    await achar("button", "Salvar");
    expect(screen.getByRole("button", { name: "Excluir" })).toBeInTheDocument();
    expect(opcoesDe("Quem vê")).toEqual(["Só eu"]);
  });

  test("quem não criou não muda quem vê", async () => {
    vi.mocked(getCalendarNote).mockResolvedValue({ ...nota, mine: false });
    abrir("/calendario?mes=2026-12&anotacao=n1");
    await achar("button", "Salvar");
    expect(screen.getByLabelText("Quem vê")).toBeDisabled();
  });

  test("autor sem permissão de excluir não pode recolher para Só eu", async () => {
    vi.mocked(getCalendarNote).mockResolvedValue({ ...nota, can: { edit: true, remove: false, complete: true } });
    abrir("/calendario?mes=2026-12&anotacao=n1", { ...todas, delete: false });
    await achar("button", "Salvar");
    expect(opcoesDe("Quem vê")).toEqual(["Público", "Grupo"]);
  });

  test("grupo já escolhido e depois desativado continua marcado", async () => {
    vi.mocked(getCalendarNote).mockResolvedValue({ ...nota, visibility: "GRUPO", sharedGroups: [{ id: "g2", name: "Antigo" }] });
    abrir("/calendario?mes=2026-12&anotacao=n1");
    expect(await achar("checkbox", "Antigo")).toBeChecked();
  });

  test("falha ao carregar pessoas avisa e não derruba a ficha", async () => {
    vi.mocked(getCalendarPeople).mockRejectedValue(new Error("fora do ar"));
    await novaAnotacao();
    digitar("Quem vê", "GRUPO");
    expect(await screen.findByText(/fora do ar/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Salvar" })).toBeInTheDocument();
  });
});

describe("revisão", () => {
  test("anotação restrita cuja categoria passou a fechar o dia pede outra categoria", async () => {
    vi.mocked(getCalendarNote).mockResolvedValue({ ...nota, visibility: "PRIVADA", categoryId: "c9", category: fechada });
    abrir("/calendario?mes=2026-12&anotacao=n1");
    await achar("button", "Salvar");
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(screen.getByText("Escolha a categoria.")).toBeInTheDocument();
  });

  test("o aviso de destinatários some quando deixa de valer", async () => {
    await novaAnotacao();
    digitar("Quem vê", "GRUPO");
    await achar("checkbox", "Cozinha");
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Cozinha" }));
    expect(screen.queryByText("Escolha pelo menos um grupo ou pessoa.")).toBeNull();
  });

  test("muitos conflitos não escondem os lembretes: o urgente fica à vista", async () => {
    const conflito = (n: number) => ({ data: "2026-12-05", tipo: "dia_fechado", gravidade: "conflito" as const, mensagem: `Conflito ${n}`, itens: [] });
    vi.mocked(getCalendar).mockResolvedValue({
      ...visao([item("calmo", { visibilidade: "PRIVADA" }), item("pressa", { prioridade: "URGENTE", inicio: "2026-12-08", fim: "2026-12-08" })]),
      alertas: [conflito(1), conflito(2), conflito(3)],
    });
    abrir();
    const atencao = await achar("region", "Atenção");
    expect(within(atencao).getByRole("button", { name: /Item pressa/ })).toBeInTheDocument();
    expect(within(atencao).getByRole("button", { name: "Ver todos (5)" })).toBeInTheDocument();
  });
});

describe("marcas e Atenção", () => {
  test("a lista do dia diz o tipo de cada anotação", async () => {
    vi.mocked(getCalendar).mockResolvedValue(visao([item("a"), item("b", { visibilidade: "GRUPO" }), item("c", { visibilidade: "PRIVADA" })]));
    abrir("/calendario?mes=2026-12&data=2026-12-05");
    const painel = await achar("dialog", /5 de dezembro/);
    for (const [titulo, marca] of [["Item a", "Público"], ["Item b", "Grupo"], ["Item c", "Só eu"]]) {
      expect(within(painel).getByText(titulo).closest("li")).toHaveTextContent(marca);
    }
  });

  test("o dia na grade do mês avisa que há lembrete restrito", async () => {
    vi.mocked(getCalendar).mockResolvedValue(visao([item("c", { visibilidade: "PRIVADA" })]));
    abrir();
    const celula = await achar("button", /^5 de dezembro/);
    expect(celula.querySelector("[data-quem-ve='PRIVADA']")).not.toBeNull();
  });

  test("lembretes: de hoje a sete dias, não concluídos, restritos ou prioritários", () => {
    const v = visao([
      item("publico"),
      item("grupo", { visibilidade: "GRUPO" }),
      item("meu", { visibilidade: "PRIVADA", inicio: "2026-12-04", fim: "2026-12-04" }),
      item("urgente", { prioridade: "URGENTE", inicio: "2026-12-11", fim: "2026-12-11" }),
      item("longe", { visibilidade: "PRIVADA", inicio: "2026-12-12", fim: "2026-12-12" }),
      item("passado", { visibilidade: "PRIVADA", inicio: "2026-12-03", fim: "2026-12-03" }),
      item("feito", { visibilidade: "PRIVADA", status: "CONCLUIDA" }),
      item("emCurso", { visibilidade: "GRUPO", inicio: "2026-12-01", fim: "2026-12-08" }),
    ]);
    expect(lembretesEmAberto(v).map((l) => [l.item.titulo, l.data])).toEqual([
      ["Item meu", "2026-12-04"], ["Item emCurso", "2026-12-04"], ["Item grupo", "2026-12-05"], ["Item urgente", "2026-12-11"],
    ]);
  });

  test("o lembrete aparece no Atenção e abre a anotação", async () => {
    vi.mocked(getCalendar).mockResolvedValue(visao([item("n1", { visibilidade: "PRIVADA" })]));
    abrir();
    const atencao = await achar("region", "Atenção");
    fireEvent.click(within(atencao).getByRole("button", { name: /Item n1/ }));
    await waitFor(() => expect(screen.getByTestId("url")).toHaveTextContent("anotacao=n1"));
  });

  test("a semana impressa não leva anotação de grupo nem Só eu", async () => {
    window.print = vi.fn();
    vi.mocked(getCalendar).mockResolvedValue(visao([item("a"), item("b", { visibilidade: "GRUPO" }), item("c", { visibilidade: "PRIVADA" })]));
    abrir("/calendario?vista=semana&ref=2026-12-05");
    fireEvent.click(await achar("button", "Imprimir semana"));
    const folha = document.querySelector(".cal-impressao")!;
    expect(folha).toHaveTextContent("Item a");
    expect(folha).not.toHaveTextContent("Item b");
    expect(folha).not.toHaveTextContent("Item c");
  });
});

describe("Configurar > Grupos", () => {
  const admin = { ...todas, admin: true };

  test("lista, cria com membros e avisa o que falta", async () => {
    abrir("/calendario?mes=2026-12&config=grupos", admin);
    expect(await screen.findByText("1 pessoa", {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.getByText(/Inativo/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Novo grupo" }));
    await achar("checkbox", "Usuário Dois");
    digitar("Nome", "Salão");
    fireEvent.click(screen.getByRole("checkbox", { name: "Usuário Dois" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Operador" }));
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(saveCalendarGroup).toHaveBeenCalledWith({ name: "Salão", isActive: true, userIds: ["u2", "u1"] }, undefined));
  });

  test("membro desativado aparece para poder ser retirado", async () => {
    vi.mocked(getCalendarGroups).mockResolvedValue({ grupos: [{ ...grupos[0], userIds: ["u2", "sumiu"] }] });
    abrir("/calendario?mes=2026-12&config=grupos", admin);
    fireEvent.click(await achar("button", "Editar Cozinha"));
    fireEvent.click(await achar("checkbox", "Usuário desativado"));
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(saveCalendarGroup).toHaveBeenCalledWith({ name: "Cozinha", isActive: true, userIds: ["u2"] }, "g1"));
  });

  test("quem não administra não vê a aba", async () => {
    abrir("/calendario?mes=2026-12&config=grupos");
    await achar("button", /^10 de dezembro/);
    expect(getCalendarGroups).not.toHaveBeenCalled();
  });
});
