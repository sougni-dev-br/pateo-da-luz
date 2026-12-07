import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import * as api from "../../../api/avisos";
import type { Aviso, ResumoDeNaoLidos } from "../../../api/avisos";
import { INTERVALO_DE_CONSULTA_MS, useAvisos } from "../useAvisos";

vi.mock("../../../api/avisos");

const aviso = (id: string, priority: Aviso["priority"] = "NORMAL"): Aviso => ({
  id, priority, type: "ANNOUNCEMENT", title: `Aviso ${id}`, body: "Texto", link: null, moduleKey: null,
  createdAt: "2026-12-04T12:00:00.000Z", expiresAt: null, readAt: null, seenAt: null
});

let resposta: ResumoDeNaoLidos;
let selos: string[];
const responder = (total: number, extras: Partial<ResumoDeNaoLidos> = {}) => {
  resposta = { total, criticos: [], destaques: [], ...extras };
};

function visibilidade(estado: DocumentVisibilityState) {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => estado });
  document.dispatchEvent(new Event("visibilitychange"));
}

const avancar = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

async function montar(onAcessoMudou = vi.fn()) {
  const hook = renderHook(({ usuarioId }) => useAvisos({ usuarioId, onAcessoMudou }), {
    initialProps: { usuarioId: "u1" as string | null }
  });
  await avancar(0);
  return { ...hook, onAcessoMudou };
}

describe("useAvisos", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    visibilidade("visible");
    responder(0);
    selos = [];
    vi.mocked(api.contarNaoLidos).mockImplementation(async () => resposta);
    vi.mocked(api.modulosComSelo).mockImplementation(async () => ({ modulos: selos }));
    vi.mocked(api.marcarAvisoComoLido).mockResolvedValue({ ok: true });
    vi.mocked(api.marcarAvisoComoVisto).mockResolvedValue({ ok: true });
    vi.mocked(api.marcarTodosOsAvisos).mockResolvedValue({ lidos: 0 });
    vi.mocked(api.registrarVisitaAoModulo).mockResolvedValue({ ok: true });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.resetAllMocks();
    document.title = "";
    document.body.innerHTML = "";
  });

  test("consulta ao abrir e depois a cada minuto", async () => {
    const { result } = await montar();
    expect(api.contarNaoLidos).toHaveBeenCalledTimes(1);
    responder(2);
    await avancar(INTERVALO_DE_CONSULTA_MS);
    expect(result.current.total).toBe(2);
  });

  test("para de consultar com a aba escondida e volta ao reaparecer", async () => {
    await montar();
    act(() => visibilidade("hidden"));
    await avancar(INTERVALO_DE_CONSULTA_MS * 5);
    expect(api.contarNaoLidos).toHaveBeenCalledTimes(1);
    await act(async () => { visibilidade("visible"); });
    await avancar(0);
    expect(api.contarNaoLidos).toHaveBeenCalledTimes(2);
  });

  test("sem usuário não consulta nada", async () => {
    renderHook(() => useAvisos({ usuarioId: null, onAcessoMudou: vi.fn() }));
    await avancar(INTERVALO_DE_CONSULTA_MS);
    expect(api.contarNaoLidos).not.toHaveBeenCalled();
  });

  test("conta no título da aba e devolve o título ao zerar", async () => {
    document.title = "Pateo da Luz - Gestão Eficiente";
    responder(3);
    await montar();
    expect(document.title).toBe("(3) Pateo da Luz");
    responder(0);
    await avancar(INTERVALO_DE_CONSULTA_MS);
    expect(document.title).toBe("Pateo da Luz - Gestão Eficiente");
  });

  test("aviso crítico abre o modal na carga, agrupado", async () => {
    responder(2, { criticos: [aviso("a", "CRITICAL"), aviso("b", "CRITICAL")] });
    const { result } = await montar();
    expect(result.current.criticos.map((item) => item.id)).toEqual(["a", "b"]);
  });

  test("aviso novo é percebido mesmo quando o total não sobe", async () => {
    responder(1, { ultimoEm: "2026-12-04T12:00:00.000Z" });
    const { result, onAcessoMudou } = await montar();
    responder(1, { ultimoEm: "2026-12-04T12:05:00.000Z" });
    await avancar(INTERVALO_DE_CONSULTA_MS);
    expect(onAcessoMudou).toHaveBeenCalledTimes(1);
    expect(result.current.chegadas).toBe(1);
  });

  test("ler o mais recente não parece chegada, e o seguinte continua sendo percebido", async () => {
    responder(2, { ultimoEm: "2026-12-04T12:05:00.000Z" });
    const { onAcessoMudou } = await montar();
    responder(1, { ultimoEm: "2026-12-04T12:00:00.000Z" });
    await avancar(INTERVALO_DE_CONSULTA_MS);
    responder(1, { ultimoEm: "2026-12-04T12:05:00.000Z" });
    await avancar(INTERVALO_DE_CONSULTA_MS);
    expect(onAcessoMudou).not.toHaveBeenCalled();
    responder(1, { ultimoEm: "2026-12-04T12:10:00.000Z" });
    await avancar(INTERVALO_DE_CONSULTA_MS);
    expect(onAcessoMudou).toHaveBeenCalledTimes(1);
  });

  test("crítico que chega na consulta periódica espera o próximo foco", async () => {
    const { result } = await montar();
    responder(1, { criticos: [aviso("a", "CRITICAL")] });
    await avancar(INTERVALO_DE_CONSULTA_MS);
    expect(result.current.criticos).toEqual([]);
    await avancar(5000);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await avancar(0);
    expect(result.current.criticos).toHaveLength(1);
  });

  test("não abre o modal por cima de outro diálogo", async () => {
    document.body.innerHTML = '<div role="dialog"></div>';
    responder(1, { criticos: [aviso("a", "CRITICAL")] });
    const { result } = await montar();
    expect(result.current.criticos).toEqual([]);
  });

  test("'Depois' marca como visto, mantém não lido e não reabre", async () => {
    responder(1, { criticos: [aviso("a", "CRITICAL")] });
    const { result } = await montar();
    act(() => result.current.dispensarCriticos());
    expect(api.marcarAvisoComoVisto).toHaveBeenCalledWith("a", true);
    expect(result.current.total).toBe(1);
    await avancar(5000);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await avancar(0);
    expect(result.current.criticos).toEqual([]);
  });

  test("destaques entram num toast só, sem repetir", async () => {
    responder(1, { destaques: [aviso("a", "HIGHLIGHT")] });
    const { result } = await montar();
    responder(2, { destaques: [aviso("b", "HIGHLIGHT"), aviso("a", "HIGHLIGHT")] });
    await avancar(INTERVALO_DE_CONSULTA_MS);
    expect(result.current.destaques.map((item) => item.id)).toEqual(["a", "b"]);
    act(() => result.current.fecharToast());
    await avancar(INTERVALO_DE_CONSULTA_MS);
    expect(result.current.destaques).toEqual([]);
  });

  test("marcar como lido baixa o contador na hora", async () => {
    responder(2, { destaques: [aviso("a", "HIGHLIGHT")] });
    const { result } = await montar();
    act(() => result.current.marcarLido(aviso("a", "HIGHLIGHT")));
    expect(result.current.total).toBe(1);
    expect(result.current.destaques).toEqual([]);
    expect(api.marcarAvisoComoLido).toHaveBeenCalledWith("a");
  });

  test("marcar todos zera o contador", async () => {
    responder(4);
    const { result } = await montar();
    act(() => result.current.marcarTodos());
    expect(result.current.total).toBe(0);
    expect(api.marcarTodosOsAvisos).toHaveBeenCalled();
  });

  test("aviso novo depois da carga pede a atualização do acesso", async () => {
    responder(1);
    const { onAcessoMudou } = await montar();
    expect(onAcessoMudou).not.toHaveBeenCalled();
    responder(2);
    await avancar(INTERVALO_DE_CONSULTA_MS);
    expect(onAcessoMudou).toHaveBeenCalledTimes(1);
    await avancar(INTERVALO_DE_CONSULTA_MS);
    expect(onAcessoMudou).toHaveBeenCalledTimes(1);
  });

  test("a visita apaga o selo do módulo", async () => {
    selos = ["purchases", "products"];
    const { result } = await montar();
    act(() => result.current.visitar(["purchases"]));
    expect(result.current.selos).toEqual(["products"]);
    expect(api.registrarVisitaAoModulo).toHaveBeenCalledWith("purchases");
  });

  test("trocar de usuário descarta o que era do anterior", async () => {
    responder(5);
    const { result, rerender } = await montar();
    responder(0);
    rerender({ usuarioId: null });
    expect(result.current.total).toBe(0);
  });

  test("falha na consulta mantém o último número", async () => {
    responder(2);
    const { result } = await montar();
    vi.mocked(api.contarNaoLidos).mockRejectedValueOnce(new Error("sem rede"));
    await avancar(INTERVALO_DE_CONSULTA_MS);
    expect(result.current.total).toBe(2);
  });
});
