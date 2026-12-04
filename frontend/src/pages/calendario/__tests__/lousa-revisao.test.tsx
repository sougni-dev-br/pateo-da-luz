import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { SessionContext, type SessionContextValue } from "../../../context/SessionContext";

// Falhas apontadas na revisão do Modo Lousa. Dados fictícios.
vi.mock("../../../api/client", () => ({
  getCalendar: vi.fn(), getCalendarCategories: vi.fn(), saveCalendarCategory: vi.fn(), getCalendarDates: vi.fn(), saveCalendarDate: vi.fn(),
  getCalendarBoard: vi.fn(), getCalendarBoardAccesses: vi.fn(), createCalendarBoardAccess: vi.fn(), revokeCalendarBoardAccess: vi.fn(),
}));

import { createCalendarBoardAccess, getCalendar, getCalendarBoard, getCalendarBoardAccesses, type CalendarBoard } from "../../../api/client";
import { AppShell } from "../../../design-system/shell/AppShell";
import { Calendario } from "../Calendario";
import { Lousa } from "../lousa/Lousa";
import { LousaDaEquipe } from "../lousa/LousaDaEquipe";
import { recarregandoUmaVezPorDia } from "../lousa/publico";
import { RecarregaSeFalhar } from "../lousa/RecarregaSeFalhar";

const item = (titulo: string, inicio: string) => ({
  origem: "anotacoes" as const, tipo: "anotacao" as const, titulo, inicio, fim: inicio, diaInteiro: true,
  turno: "DIA_TODO" as const, cor: "#2F5F98", prioridade: "NORMAL" as const, status: null,
});
const semana: CalendarBoard = {
  visao: "semana", inicio: "2026-11-29", fim: "2026-12-05", hoje: "2026-12-04", geradoEm: "2026-12-04T15:00:00.000Z",
  itens: Array.from({ length: 6 }, (_v, i) => item(`Aviso ${i + 1}`, "2026-12-04")), porte: [], falhas: [],
};
const acesso = { id: "a1", label: "TV da cozinha", createdAt: "2026-12-01T12:00:00.000Z", expiresAt: "2027-03-01T12:00:00.000Z", revokedAt: null, lastSeenAt: null, situacao: "ativo" as const };
const visao = { inicio: "2026-11-29", fim: "2026-12-05", hoje: "2026-12-04", fontes: [], itens: [], previsao: [], alertas: [], porte: [] };

const ADMIN = { calendar: { view: true, admin: true }, "calendar-board": { view: true, admin: true } };
const comSessao = (filho: React.ReactNode, modulePermissions: Record<string, Record<string, boolean>> = ADMIN) => (
  <SessionContext.Provider value={{ user: { id: "u1", role: "PERSONALIZADO", modulePermissions } } as unknown as SessionContextValue}>{filho}</SessionContext.Provider>
);
const achar = (role: string, name: string | RegExp) => screen.findByRole(role, { name }, { timeout: 8000 });

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.mocked(getCalendar).mockResolvedValue(visao);
  vi.mocked(getCalendarBoard).mockResolvedValue(semana);
  vi.mocked(getCalendarBoardAccesses).mockResolvedValue({ acessos: [acesso] });
  vi.mocked(createCalendarBoardAccess).mockResolvedValue({ codigo: "c".repeat(43), acesso });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.className = "";
});

const relogioFalso = () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(new Date(2026, 11, 4, 12, 0, 0));
};
const passar = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe("o que não cabe na célula", () => {
  let altura = 100;
  const linhas = (celula: Element) => Array.from(celula.querySelectorAll("[data-linha]"));
  beforeEach(() => {
    altura = 100;
    const celula = (el: Element) => el.classList.contains("lousa-dia");
    vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (this: Element) { return celula(this) ? altura : 0; });
    vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(function (this: Element) {
      return celula(this) ? 20 + 20 * (linhas(this).length + this.querySelectorAll(".lousa-mais").length) : 0;
    });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const dona = this.closest(".lousa-dia");
      const bottom = !dona ? 0 : this === dona ? altura : 20 + 20 * (linhas(dona).indexOf(this) + 1);
      return { bottom } as DOMRect;
    });
  });

  test("a semana mostra só o que cabe e diz quantos faltam", async () => {
    relogioFalso();
    render(<Lousa buscar={vi.fn(async () => semana)} />);
    await passar(0);
    const hoje = screen.getByRole("region", { name: /^4 de dezembro/ });
    expect(within(hoje).getAllByRole("listitem")).toHaveLength(2);
    expect(within(hoje).getByText("+4")).toBeInTheDocument();
  });

  test("se a tela cresce, volta a mostrar tudo", async () => {
    relogioFalso();
    render(<Lousa buscar={vi.fn(async () => semana)} />);
    await passar(0);
    altura = 400;
    await act(async () => { window.dispatchEvent(new Event("resize")); });
    const hoje = screen.getByRole("region", { name: /^4 de dezembro/ });
    expect(within(hoje).getAllByRole("listitem")).toHaveLength(6);
    expect(within(hoje).queryByText(/^\+/)).toBeNull();
  });
});

describe("dados antigos e virada do dia", () => {
  beforeEach(relogioFalso);

  test("mostra a data de hoje junto do relógio", async () => {
    render(<Lousa buscar={vi.fn(async () => semana)} />);
    await passar(0);
    expect(screen.getByRole("timer", { name: "Relógio" })).toHaveTextContent("12:00");
    expect(screen.getByText("sexta-feira, 4 de dezembro")).toBeInTheDocument();
  });

  test("busca de novo assim que o dia vira", async () => {
    vi.setSystemTime(new Date(2026, 11, 4, 23, 59, 58));
    const buscar = vi.fn(async () => semana);
    render(<Lousa buscar={buscar} />);
    await passar(0);
    await passar(5_000);
    expect(buscar).toHaveBeenCalledTimes(2);
  });

  test("dados de outro dia são avisados com a data", async () => {
    const buscar = vi.fn().mockResolvedValueOnce(semana).mockRejectedValue(new Error("sem rede"));
    render(<Lousa buscar={buscar} />);
    await passar(0);
    vi.setSystemTime(new Date(2026, 11, 7, 9, 0, 0));
    await passar(5_000);
    expect(screen.getByRole("alert")).toHaveTextContent("de 04/12 às 12:00");
    expect(screen.getByText("Atualizado em 04/12 às 12:00")).toBeInTheDocument();
  });

  test("ao trocar de visão sem rede, não mostra a visão anterior", async () => {
    const buscar = vi.fn().mockResolvedValueOnce(semana).mockRejectedValue(new Error("sem rede"));
    render(<Lousa buscar={buscar} />);
    await passar(0);
    fireEvent.click(screen.getByRole("button", { name: "Mês" }));
    await passar(0);
    expect(screen.queryByText("Aviso 1")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível carregar a lousa");
  });
});

describe("TV ligada por semanas", () => {
  beforeEach(relogioFalso);

  test("recarrega a página uma vez por dia, só depois de uma resposta boa", async () => {
    const recarregar = vi.fn();
    const buscar = vi.fn().mockResolvedValue(semana);
    const comRecarga = recarregandoUmaVezPorDia(buscar, recarregar);
    const sinal = new AbortController().signal;
    await comRecarga("semana", sinal);
    expect(recarregar).not.toHaveBeenCalled();
    vi.setSystemTime(new Date(2026, 11, 5, 12, 0, 1));
    buscar.mockRejectedValueOnce(new Error("sem rede"));
    await expect(comRecarga("semana", sinal)).rejects.toThrow("sem rede");
    expect(recarregar).not.toHaveBeenCalled();
    await comRecarga("semana", sinal);
    expect(recarregar).toHaveBeenCalledTimes(1);
  });

  test("se a tela não carregar, avisa e tenta de novo sozinha", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const recarregar = vi.fn();
    const Quebrada = (): never => { throw new Error("pedaço não carregou"); };
    render(<RecarregaSeFalhar recarregar={recarregar}><Quebrada /></RecarregaSeFalhar>);
    expect(screen.getByRole("alert")).toHaveTextContent("Tentando de novo");
    await passar(60_000);
    expect(recarregar).toHaveBeenCalledTimes(1);
  });
});

describe("lousa dentro do sistema", () => {
  const noShell = (permissoes?: Record<string, Record<string, boolean>>) => render(
    <MemoryRouter initialEntries={["/calendario/lousa"]}>
      {comSessao(
        <AppShell sidebar={<nav><button type="button">Menu escondido</button></nav>}>
          <Routes>
            <Route path="/calendario/lousa" element={<LousaDaEquipe />} />
            <Route path="/calendario" element={<p>Tela do calendário</p>} />
            <Route path="/" element={<p>Tela inicial</p>} />
          </Routes>
        </AppShell>, permissoes,
      )}
    </MemoryRouter>,
  );

  test("o menu coberto sai do alcance do teclado e volta ao sair", async () => {
    noShell();
    const menu = screen.getByText("Menu escondido");
    await waitFor(() => expect(menu.closest("[inert]")).not.toBeNull());
    fireEvent.click(await achar("button", "Sair da lousa"));
    expect(await screen.findByText("Tela do calendário")).toBeInTheDocument();
    expect(menu.closest("[inert]")).toBeNull();
  });

  test("quem não vê o calendário sai para a tela inicial", async () => {
    noShell({ "calendar-board": { view: true } });
    fireEvent.click(await achar("button", "Sair da lousa"));
    expect(await screen.findByText("Tela inicial")).toBeInTheDocument();
  });
});

describe("link recém-gerado", () => {
  function Voltar() {
    const navegar = useNavigate();
    return <button type="button" data-testid="voltar" onClick={() => navegar(-1)}>voltar</button>;
  }
  const gerar = async () => {
    render(
      <MemoryRouter initialEntries={["/calendario?mes=2026-12"]}>
        {comSessao(<><Voltar /><Routes><Route path="/calendario" element={<Calendario />} /></Routes></>, { calendar: { view: true }, "calendar-board": { view: true, admin: true } })}
      </MemoryRouter>,
    );
    fireEvent.click(await achar("button", "Configurar"));
    fireEvent.click(await achar("button", "Novo acesso"));
    fireEvent.change(screen.getByLabelText("Onde fica a TV"), { target: { value: "TV do salão" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    return screen.findByRole("textbox", { name: "Link da lousa" });
  };

  test("Esc não joga o link fora", async () => {
    const campo = await gerar();
    fireEvent.keyDown(campo, { key: "Escape" });
    expect(screen.getByRole("textbox", { name: "Link da lousa" })).toBeInTheDocument();
    expect(screen.getByText(/feche pelo botão/i)).toBeInTheDocument();
  });

  test("o voltar do navegador também não", async () => {
    await gerar();
    fireEvent.click(screen.getByTestId("voltar"));
    expect(await screen.findByText(/feche pelo botão/i)).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Link da lousa" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Já guardei o link" }));
    expect(screen.queryByRole("textbox", { name: "Link da lousa" })).toBeNull();
  });
});

describe("acesso parado", () => {
  test("diz que quem gerou foi desativado e deixa revogar", async () => {
    vi.mocked(getCalendarBoardAccesses).mockResolvedValue({ acessos: [{ ...acesso, situacao: "sem-responsavel" as const }] });
    render(<MemoryRouter initialEntries={["/calendario?config=lousa"]}>{comSessao(<Routes><Route path="/calendario" element={<Calendario />} /></Routes>)}</MemoryRouter>);
    expect(await screen.findByText(/Parado: quem gerou o link foi desativado/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Revogar TV da cozinha" })).toBeInTheDocument();
  });
});

describe("impressão sem aviso de término", () => {
  const abrir = async () => {
    const janela = vi.fn();
    vi.stubGlobal("print", janela);
    render(<MemoryRouter initialEntries={["/calendario?mes=2026-12&vista=semana&ref=2026-12-04"]}>{comSessao(<Routes><Route path="/calendario" element={<Calendario />} /></Routes>)}</MemoryRouter>);
    const botao = await achar("button", "Imprimir semana");
    fireEvent.click(botao);
    await waitFor(() => expect(janela).toHaveBeenCalledTimes(1));
    return { janela, botao };
  };

  test("o botão continua funcionando", async () => {
    const { janela, botao } = await abrir();
    fireEvent.click(botao);
    await waitFor(() => expect(janela).toHaveBeenCalledTimes(2));
    expect(document.querySelectorAll(".cal-impressao")).toHaveLength(1);
  });

  test("sair do modo de impressão também limpa", async () => {
    let aoMudar: ((e: { matches: boolean }) => void) | undefined;
    const original = window.matchMedia;
    vi.stubGlobal("matchMedia", (consulta: string) => (consulta === "print"
      ? { matches: false, addEventListener: (_t: string, f: (e: { matches: boolean }) => void) => { aoMudar = f; }, removeEventListener: () => {} }
      : original?.(consulta) ?? { matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
    await abrir();
    await act(async () => { aoMudar?.({ matches: false }); });
    expect(document.querySelector(".cal-impressao")).toBeNull();
    expect(document.body).not.toHaveClass("imprimindo-calendario");
  });
});
