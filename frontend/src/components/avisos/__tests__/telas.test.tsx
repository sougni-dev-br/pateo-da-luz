import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MessageCircle } from "lucide-react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import * as api from "../../../api/avisos";
import type { Aviso } from "../../../api/avisos";
import { SidebarNav } from "../../../design-system/shell/SidebarNav";
import { ModalCritico } from "../ModalCritico";
import { PainelDeAvisos } from "../PainelDeAvisos";
import { SinoDeAvisos } from "../SinoDeAvisos";
import { DURACAO_DO_TOAST_MS, ToastDeAviso } from "../ToastDeAviso";

vi.mock("../../../api/avisos");

const aviso = (id: string, extras: Partial<Aviso> = {}): Aviso => ({
  id, priority: "HIGHLIGHT", type: "ANNOUNCEMENT", title: `Aviso ${id}`, body: `Texto do aviso ${id}`, link: null,
  moduleKey: null, createdAt: new Date().toISOString(), expiresAt: null, readAt: null, seenAt: null, ...extras
});

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe("sino", () => {
  test("sem não lidos não há selo; acima de 99 mostra 99+", () => {
    const { rerender } = render(<SinoDeAvisos total={0} onClick={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Avisos" }).textContent).toBe("");
    rerender(<SinoDeAvisos total={140} onClick={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Avisos, 99+ não lidos" }).textContent).toBe("99+");
  });
});

describe("painel", () => {
  const montar = (extras: Partial<Parameters<typeof PainelDeAvisos>[0]> = {}) => {
    const props = {
      total: 2, chegadas: 0, expandidoInicial: null,
      onFechar: vi.fn(), onAbrir: vi.fn(), onLido: vi.fn(), onMarcarTodos: vi.fn(), ...extras
    };
    render(<PainelDeAvisos {...props} />);
    return props;
  };

  beforeEach(() => {
    vi.mocked(api.listarAvisos).mockResolvedValue({
      itens: [aviso("com-link", { link: "/compras" }), aviso("sem-link")], proximoCursor: null
    });
  });

  test("clicar num aviso com link abre o destino", async () => {
    const props = montar();
    fireEvent.click(await screen.findByText("Aviso com-link"));
    expect(props.onAbrir).toHaveBeenCalledWith(expect.objectContaining({ id: "com-link" }));
  });

  test("aviso sem link abre o texto e fica lido", async () => {
    const props = montar();
    fireEvent.click(await screen.findByText("Aviso sem-link"));
    expect(props.onLido).toHaveBeenCalledWith(expect.objectContaining({ id: "sem-link" }));
    expect(screen.getByRole("button", { name: /Aviso sem-link/ })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: /Aviso sem-link/ }).textContent).toContain("· Lido");
  });

  test("marcar todas como lidas atualiza a lista", async () => {
    const props = montar();
    await screen.findByText("Aviso com-link");
    fireEvent.click(screen.getByRole("button", { name: "Marcar todas como lidas" }));
    expect(props.onMarcarTodos).toHaveBeenCalled();
    expect(screen.queryByText("Não lido")).toBeNull();
    expect(screen.getByRole("button", { name: /Aviso com-link/ }).textContent).toContain("· Lido");
  });

  test("recarga por aviso que chegou é automática; a abertura é do usuário", async () => {
    const props = { total: 1, expandidoInicial: null, onFechar: vi.fn(), onAbrir: vi.fn(), onLido: vi.fn(), onMarcarTodos: vi.fn() };
    const { rerender } = render(<PainelDeAvisos {...props} chegadas={3} />);
    await screen.findByText("Aviso com-link");
    expect(api.listarAvisos).toHaveBeenLastCalledWith(null, { automatica: false });
    rerender(<PainelDeAvisos {...props} chegadas={4} />);
    await waitFor(() => expect(api.listarAvisos).toHaveBeenLastCalledWith(null, { automatica: true }));
  });

  test("carrega a página seguinte sem perder a primeira", async () => {
    vi.mocked(api.listarAvisos).mockImplementation(async (cursor) => cursor
      ? { itens: [aviso("antigo")], proximoCursor: null }
      : { itens: [aviso("recente")], proximoCursor: "c1" });
    montar();
    fireEvent.click(await screen.findByRole("button", { name: "Carregar mais" }));
    expect(await screen.findByText("Aviso antigo")).toBeInTheDocument();
    expect(screen.getByText("Aviso recente")).toBeInTheDocument();
  });

  test("falha mostra a mensagem e permite tentar de novo", async () => {
    vi.mocked(api.listarAvisos).mockRejectedValueOnce(new Error("sem rede"));
    montar();
    fireEvent.click(await screen.findByRole("button", { name: "Tentar novamente" }));
    expect(await screen.findByText("Aviso sem-link")).toBeInTheDocument();
  });

  test("texto de aviso nunca vira HTML", async () => {
    vi.mocked(api.listarAvisos).mockResolvedValue({ itens: [aviso("x", { body: "<img src=x onerror=alert(1)>" })], proximoCursor: null });
    montar();
    await screen.findByText("<img src=x onerror=alert(1)>");
    expect(document.querySelector(".avisos-painel img")).toBeNull();
  });
});

describe("toast", () => {
  const props = (avisos: Aviso[]) => ({
    avisos, onExibido: vi.fn(), onAbrir: vi.fn(), onAbrirPainel: vi.fn(), onFechar: vi.fn()
  });

  test("marca como visto ao aparecer e some sozinho", () => {
    vi.useFakeTimers();
    const p = props([aviso("a")]);
    render(<ToastDeAviso {...p} />);
    expect(p.onExibido).toHaveBeenCalledWith(["a"]);
    act(() => { vi.advanceTimersByTime(DURACAO_DO_TOAST_MS); });
    expect(p.onFechar).toHaveBeenCalledTimes(1);
  });

  test("não some enquanto o ponteiro está em cima", () => {
    vi.useFakeTimers();
    const p = props([aviso("a")]);
    render(<ToastDeAviso {...p} />);
    fireEvent.mouseEnter(screen.getByRole("status"));
    act(() => { vi.advanceTimersByTime(DURACAO_DO_TOAST_MS * 3); });
    expect(p.onFechar).not.toHaveBeenCalled();
  });

  test("clicar abre o aviso; vários viram um só, que abre o painel", () => {
    const um = props([aviso("a")]);
    const { unmount } = render(<ToastDeAviso {...um} />);
    fireEvent.click(screen.getByText("Aviso a"));
    expect(um.onAbrir).toHaveBeenCalled();
    unmount();
    const varios = props([aviso("a"), aviso("b")]);
    render(<ToastDeAviso {...varios} />);
    expect(screen.getAllByRole("status")).toHaveLength(1);
    fireEvent.click(screen.getByText("2 novos avisos"));
    expect(varios.onAbrirPainel).toHaveBeenCalled();
  });
});

describe("modal crítico", () => {
  test("agrupa vários e oferece as duas saídas", () => {
    const onVerAgora = vi.fn();
    const onDepois = vi.fn();
    render(<ModalCritico avisos={[aviso("a"), aviso("b")]} onVerAgora={onVerAgora} onDepois={onDepois} />);
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(screen.getByRole("dialog", { name: "2 avisos importantes" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ver agora" }));
    fireEvent.click(screen.getByRole("button", { name: "Depois" }));
    expect(onVerAgora).toHaveBeenCalledTimes(1);
    expect(onDepois).toHaveBeenCalledTimes(1);
  });

  test("Esc vale como 'Depois'", async () => {
    const onDepois = vi.fn();
    render(<ModalCritico avisos={[aviso("a")]} onVerAgora={vi.fn()} onDepois={onDepois} />);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(onDepois).toHaveBeenCalled());
  });
});

describe("selo NOVO no menu", () => {
  const grupos = [{ group: "Operação", items: [{ id: "purchases", label: "Compras", icon: MessageCircle }] }];
  const menu = (novos: Set<string>, activeId = "outra") => (
    <SidebarNav groups={grupos} activeId={activeId} favorites={[]} novos={novos} onNavigate={vi.fn()} onToggleFavorite={vi.fn()} />
  );

  test("aparece no item e sai quando o módulo é aberto", () => {
    window.localStorage.clear();
    const { rerender } = render(menu(new Set(["purchases"])));
    expect(screen.getByRole("button", { name: /Compras\s*NOVO/ })).toBeInTheDocument();
    rerender(menu(new Set()));
    expect(screen.queryByText("NOVO")).toBeNull();
  });

  test("com o grupo fechado o selo sobe para o título do grupo", () => {
    window.localStorage.clear();
    render(menu(new Set(["purchases"])));
    fireEvent.click(screen.getByRole("button", { name: "Operação" }));
    expect(screen.getByRole("button", { name: /Operação\s*NOVO/ })).toBeInTheDocument();
  });
});
