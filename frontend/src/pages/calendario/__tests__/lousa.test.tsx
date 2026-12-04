import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { CalendarBoard } from "../../../api/client";
import { Lousa } from "../lousa/Lousa";
import LousaPublica from "../lousa/LousaPublica";

// Modo Lousa (TV). Dados fictícios (repositório público).
const item = (titulo: string, inicio: string, extra: Partial<CalendarBoard["itens"][number]> = {}) => ({
  origem: "anotacoes" as const, tipo: "anotacao" as const, titulo, inicio, fim: inicio, diaInteiro: inicio.length === 10,
  turno: "DIA_TODO" as const, cor: "#2F5F98", prioridade: "NORMAL" as const, status: null, ...extra,
});
const semana: CalendarBoard = {
  visao: "semana", inicio: "2026-11-29", fim: "2026-12-05", hoje: "2026-12-04", geradoEm: "2026-12-04T15:00:00.000Z",
  itens: [
    item("Entrega de bebidas", "2026-12-04T21:30", { fim: "2026-12-04" }),
    item("Dia fictício", "2026-12-02", { origem: "datas", tipo: "feriado" }),
    item("Mostra de teatro", "2026-12-05", { origem: "eventos", tipo: "evento_externo" }),
  ],
  porte: [{ data: "2026-12-04", tamanho: "GRANDE" }],
  falhas: [],
};
const mes: CalendarBoard = {
  ...semana, visao: "mes", fim: "2027-01-02",
  itens: Array.from({ length: 7 }, (_v, i) => item(`Aviso ${i + 1}`, "2026-12-10")),
};
const recusa = (status: number) => Object.assign(new Error("recusado"), { status });
const CODIGO = "a".repeat(43);

const passar = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const dia = (nome: RegExp) => screen.getByRole("region", { name: nome });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(new Date(2026, 11, 4, 12, 0, 0));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("quadro", () => {
  test("a semana mostra cada dia com itens, datas, horário e porte do buffet", async () => {
    render(<Lousa buscar={vi.fn(async () => semana)} />);
    await passar(0);
    const hoje = dia(/^4 de dezembro/);
    expect(hoje).toHaveAttribute("aria-current", "date");
    expect(within(hoje).getByText("Entrega de bebidas")).toBeInTheDocument();
    expect(within(hoje).getByText("21:30")).toBeInTheDocument();
    expect(within(hoje).getByText("Buffet grande")).toBeInTheDocument();
    expect(within(dia(/^2 de dezembro/)).getByText("Dia fictício · feriado")).toBeInTheDocument();
    expect(within(dia(/^30 de novembro/)).getByText("Nada marcado.")).toBeInTheDocument();
    expect(screen.getAllByRole("region", { name: /de (novembro|dezembro)/ })).toHaveLength(7);
  });

  test("o mês corta o que não cabe na célula e diz quantos faltam", async () => {
    render(<Lousa buscar={vi.fn(async () => mes)} visaoInicial="mes" />);
    await passar(0);
    const cheio = dia(/^10 de dezembro/);
    expect(within(cheio).getAllByRole("listitem")).toHaveLength(3);
    expect(within(cheio).getByText("+4")).toBeInTheDocument();
  });

  test("troca entre semana e mês", async () => {
    const buscar = vi.fn(async (visao: string) => (visao === "mes" ? mes : semana));
    const aoMudar = vi.fn();
    render(<Lousa buscar={buscar} aoMudarVisao={aoMudar} />);
    await passar(0);
    fireEvent.click(screen.getByRole("button", { name: "Mês" }));
    await passar(0);
    expect(buscar).toHaveBeenLastCalledWith("mes", expect.anything());
    expect(aoMudar).toHaveBeenCalledWith("mes");
    expect(screen.getByRole("button", { name: "Mês" })).toHaveAttribute("aria-pressed", "true");
    expect(dia(/^10 de dezembro/)).toBeInTheDocument();
  });

  test("avisa quando uma fonte não carregou no servidor", async () => {
    render(<Lousa buscar={vi.fn(async () => ({ ...semana, falhas: ["Painel de eventos"] }))} />);
    await passar(0);
    expect(screen.getByRole("alert")).toHaveTextContent("Não carregou: Painel de eventos");
  });
});

describe("atualização", () => {
  test("busca de novo a cada 5 minutos e mostra relógio e hora da última atualização", async () => {
    const buscar = vi.fn(async () => semana);
    render(<Lousa buscar={buscar} />);
    await passar(0);
    expect(screen.getByText("Atualizado às 12:00")).toBeInTheDocument();
    await passar(4 * 60_000);
    expect(buscar).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Relógio")).toHaveTextContent("12:04");
    await passar(60_000);
    expect(buscar).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Atualizado às 12:05")).toBeInTheDocument();
  });

  test("se falhar, mantém os dados, avisa que estão antigos e tenta de novo em 1 minuto", async () => {
    const buscar = vi.fn().mockResolvedValueOnce(semana).mockRejectedValueOnce(new Error("sem rede")).mockResolvedValue(semana);
    render(<Lousa buscar={buscar} />);
    await passar(0);
    await passar(5 * 60_000);
    expect(screen.getByRole("alert")).toHaveTextContent("podem estar desatualizados");
    expect(screen.getByRole("alert")).toHaveTextContent("12:00");
    expect(screen.getByText("Entrega de bebidas")).toBeInTheDocument();
    await passar(60_000);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("sem nenhuma resposta ainda, diz que não carregou", async () => {
    render(<Lousa buscar={vi.fn().mockRejectedValue(new Error("sem rede"))} />);
    await passar(0);
    expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível carregar a lousa");
  });

  test("uma busca que não responde conta como falha", async () => {
    const buscar = vi.fn((_visao: string, sinal: AbortSignal) => new Promise<CalendarBoard>((_ok, erro) => sinal.addEventListener("abort", () => erro(new Error("abortada")))));
    render(<Lousa buscar={buscar} />);
    await passar(30_000);
    expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível carregar a lousa");
  });

  test("a volta da internet atualiza na hora", async () => {
    const buscar = vi.fn(async () => semana);
    render(<Lousa buscar={buscar} />);
    await passar(0);
    await act(async () => { window.dispatchEvent(new Event("online")); });
    await passar(0);
    expect(buscar).toHaveBeenCalledTimes(2);
  });

  test("acesso encerrado apaga a tela e para de buscar", async () => {
    const buscar = vi.fn().mockResolvedValueOnce(semana).mockRejectedValue(recusa(401));
    render(<Lousa buscar={buscar} />);
    await passar(0);
    await passar(5 * 60_000);
    expect(screen.queryByText("Entrega de bebidas")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent("Este link da lousa foi encerrado");
    await passar(20 * 60_000);
    expect(buscar).toHaveBeenCalledTimes(2);
  });
});

describe("página pública (TV)", () => {
  const responder = (status: number, corpo: unknown) => vi.fn(async () => new Response(JSON.stringify(corpo), { status }));

  test("manda o código num cabeçalho, nunca no endereço", async () => {
    const pedir = responder(200, semana);
    vi.stubGlobal("fetch", pedir);
    window.history.replaceState(null, "", `/lousa#${CODIGO}`);
    render(<LousaPublica />);
    await passar(0);
    const [url, opcoes] = pedir.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/public\/calendario\/lousa\?visao=semana$/);
    expect(url).not.toContain(CODIGO);
    expect(opcoes.headers).toEqual({ "x-lousa-codigo": CODIGO });
    expect(screen.getByText("Entrega de bebidas")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sair da lousa" })).toBeNull();
  });

  test("guarda a visão no endereço para a TV voltar nela ao recarregar", async () => {
    const pedir = responder(200, mes);
    vi.stubGlobal("fetch", pedir);
    window.history.replaceState(null, "", `/lousa?visao=mes#${CODIGO}`);
    render(<LousaPublica />);
    await passar(0);
    expect(String((pedir.mock.calls[0] as unknown as [string])[0])).toMatch(/visao=mes$/);
    fireEvent.click(screen.getByRole("button", { name: "Semana" }));
    await passar(0);
    expect(window.location.search).toBe("?visao=semana");
    expect(window.location.hash).toBe(`#${CODIGO}`);
  });

  test("link sem código não chama o servidor", async () => {
    const pedir = responder(200, semana);
    vi.stubGlobal("fetch", pedir);
    window.history.replaceState(null, "", "/lousa");
    render(<LousaPublica />);
    await passar(0);
    expect(pedir).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Link da lousa incompleto");
  });

  test("código recusado mostra que o link foi encerrado", async () => {
    vi.stubGlobal("fetch", responder(401, { message: "Acesso da lousa inválido ou encerrado." }));
    window.history.replaceState(null, "", `/lousa#${CODIGO}`);
    render(<LousaPublica />);
    await passar(0);
    expect(screen.getByRole("alert")).toHaveTextContent("Este link da lousa foi encerrado");
  });

  test("erro do servidor não é tratado como link encerrado", async () => {
    vi.stubGlobal("fetch", responder(500, {}));
    window.history.replaceState(null, "", `/lousa#${CODIGO}`);
    render(<LousaPublica />);
    await passar(0);
    expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível carregar a lousa");
  });
});
