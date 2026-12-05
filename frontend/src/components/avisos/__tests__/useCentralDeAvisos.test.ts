import { act, renderHook } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import * as api from "../../../api/avisos";
import type { Aviso, ResumoDeNaoLidos } from "../../../api/avisos";
import { getMe, type AppUser } from "../../../api/client";
import type { NavGuardFn } from "../../../lib/navigationGuard";
import { INTERVALO_DE_CONSULTA_MS } from "../useAvisos";
import { useCentralDeAvisos } from "../useCentralDeAvisos";

vi.mock("../../../api/avisos");
vi.mock("../../../api/client", () => ({ getMe: vi.fn() }));

const telas = [
  { id: "purchases", path: "/compras", showInSidebar: true },
  { id: "products", path: "/estoque/produtos", showInSidebar: true }
];

const usuario = (modulos: string[]) => ({
  id: "u1", role: "VISUALIZACAO", mustChangePassword: false, inactivityTimeoutMinutes: 45,
  menuPermissions: Object.fromEntries(modulos.map((id) => [id, "VIEW"])), modulePermissions: {}
}) as unknown as AppUser;

const aviso = (extras: Partial<Aviso> = {}): Aviso => ({
  id: "a", priority: "HIGHLIGHT", type: "MODULE_RELEASED", title: "Novo módulo liberado", body: "Texto",
  link: "/modulo/products", moduleKey: "products", createdAt: "2026-12-04T12:00:00.000Z", expiresAt: null,
  readAt: null, seenAt: null, ...extras
});

let resposta: ResumoDeNaoLidos;
const avancar = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

async function montar({ guarda = null as NavGuardFn | null } = {}) {
  const navegar = vi.fn();
  const hook = renderHook(({ caminho }) => {
    const [user, setUser] = useState<AppUser | null>(usuario(["purchases"]));
    const telaAtual = telas.find((tela) => tela.path === caminho) ?? null;
    const central = useCentralDeAvisos({
      user, setUser, ativo: true, telas, telaAtual, caminho,
      podeVer: (id, alvo) => alvo.menuPermissions?.[id] === "VIEW",
      guarda: { current: guarda }, navegar
    });
    return { central, user };
  }, { initialProps: { caminho: "/compras" } });
  await avancar(0);
  return { ...hook, navegar };
}

describe("useCentralDeAvisos", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resposta = { total: 0, criticos: [], destaques: [] };
    vi.mocked(api.contarNaoLidos).mockImplementation(async () => resposta);
    vi.mocked(api.modulosComSelo).mockResolvedValue({ modulos: [] });
    vi.mocked(api.marcarAvisoComoLido).mockResolvedValue({ ok: true });
    vi.mocked(api.marcarAvisoComoVisto).mockResolvedValue({ ok: true });
    vi.mocked(api.registrarVisitaAoModulo).mockResolvedValue({ ok: true });
    vi.mocked(getMe).mockResolvedValue(usuario(["purchases", "products"]));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.resetAllMocks();
  });

  test("abrir um aviso atualiza o acesso, marca como lido e navega", async () => {
    const { result, navegar } = await montar();
    await act(() => result.current.central.abrir(aviso()));
    expect(result.current.user?.menuPermissions).toHaveProperty("products");
    expect(result.current.user?.inactivityTimeoutMinutes).toBe(45);
    expect(api.marcarAvisoComoLido).toHaveBeenCalledWith("a");
    expect(navegar).toHaveBeenCalledWith("/estoque/produtos");
  });

  test("destino que a pessoa já não vê: mostra o texto no painel em vez de navegar", async () => {
    vi.mocked(getMe).mockResolvedValue(usuario(["purchases"]));
    const { result, navegar } = await montar();
    await act(() => result.current.central.abrir(aviso()));
    expect(navegar).not.toHaveBeenCalled();
    expect(result.current.central.painel).toEqual({ expandido: "a" });
    expect(api.marcarAvisoComoLido).toHaveBeenCalledWith("a");
  });

  test("com edição não salva e o usuário desistindo, nada muda", async () => {
    const { result, navegar } = await montar({ guarda: () => false });
    await act(() => result.current.central.abrir(aviso()));
    expect(navegar).not.toHaveBeenCalled();
    expect(api.marcarAvisoComoLido).not.toHaveBeenCalled();
  });

  test("aviso sem destino abre o painel com o texto", async () => {
    const { result, navegar } = await montar();
    await act(() => result.current.central.abrir(aviso({ link: null })));
    expect(result.current.central.painel).toEqual({ expandido: "a" });
    expect(navegar).not.toHaveBeenCalled();
  });

  test("perder a tela em uso só vale na navegação seguinte", async () => {
    const { result, rerender } = await montar();
    vi.mocked(getMe).mockResolvedValue(usuario(["products"]));
    resposta = { total: 1, criticos: [], destaques: [] };
    await avancar(INTERVALO_DE_CONSULTA_MS);
    expect(result.current.user?.menuPermissions).toHaveProperty("purchases");
    rerender({ caminho: "/estoque/produtos" });
    expect(result.current.user?.menuPermissions).not.toHaveProperty("purchases");
  });

  test("a releitura do acesso disparada por um aviso não conta como atividade", async () => {
    await montar();
    resposta = { total: 1, criticos: [], destaques: [] };
    await avancar(INTERVALO_DE_CONSULTA_MS);
    expect(getMe).toHaveBeenCalledWith({ automatica: true });
  });

  test("comunicado que não mexe no acesso não troca o objeto do usuário", async () => {
    vi.mocked(getMe).mockResolvedValue(usuario(["purchases"]));
    const { result } = await montar();
    const antes = result.current.user;
    resposta = { total: 1, criticos: [], destaques: [] };
    await avancar(INTERVALO_DE_CONSULTA_MS);
    expect(result.current.user).toBe(antes);
  });

  test("guarda é consultada depois da espera, na hora de sair", async () => {
    let responder: (user: AppUser) => void = () => undefined;
    const guarda = vi.fn(() => false);
    const { result, navegar } = await montar({ guarda });
    vi.mocked(getMe).mockReturnValue(new Promise((resolve) => { responder = resolve; }));
    let pronto: Promise<void> = Promise.resolve();
    act(() => { pronto = result.current.central.abrir(aviso()); });
    expect(guarda).not.toHaveBeenCalled();
    await act(async () => { responder(usuario(["purchases", "products"])); await pronto; });
    expect(guarda).toHaveBeenCalledTimes(1);
    expect(navegar).not.toHaveBeenCalled();
  });

  test("quem mudou de tela durante a espera não é levado de volta", async () => {
    let responder: (user: AppUser) => void = () => undefined;
    const { result, rerender, navegar } = await montar();
    vi.mocked(getMe).mockReturnValue(new Promise((resolve) => { responder = resolve; }));
    let pronto: Promise<void> = Promise.resolve();
    act(() => { pronto = result.current.central.abrir(aviso()); });
    rerender({ caminho: "/estoque/produtos" });
    await act(async () => { responder(usuario(["purchases", "products"])); await pronto; });
    expect(navegar).not.toHaveBeenCalled();
  });

  test("falha ao registrar a visita não vira repetição sem fim", async () => {
    vi.mocked(api.modulosComSelo).mockResolvedValue({ modulos: ["products"] });
    vi.mocked(api.registrarVisitaAoModulo).mockRejectedValue(new Error("falhou"));
    const { rerender } = await montar();
    await act(async () => { rerender({ caminho: "/estoque/produtos" }); });
    await avancar(5_000);
    expect(api.registrarVisitaAoModulo).toHaveBeenCalledTimes(1);
    expect(api.contarNaoLidos).toHaveBeenCalledTimes(1);
  });

  test("carga que falhou não deixa a volta do relógio abrir o modal", async () => {
    vi.mocked(api.contarNaoLidos).mockRejectedValueOnce(new Error("sem rede"));
    const { result } = await montar();
    resposta = { total: 1, criticos: [aviso({ priority: "CRITICAL" })], destaques: [] };
    await avancar(INTERVALO_DE_CONSULTA_MS);
    expect(result.current.central.avisos.total).toBe(1);
    expect(result.current.central.avisos.criticos).toHaveLength(0);
  });

  test("entrar na tela com selo registra a visita", async () => {
    vi.mocked(api.modulosComSelo).mockResolvedValue({ modulos: ["products"] });
    const { result, rerender } = await montar();
    expect([...result.current.central.novosNoMenu]).toEqual(["products"]);
    await act(async () => { rerender({ caminho: "/estoque/produtos" }); });
    expect(api.registrarVisitaAoModulo).toHaveBeenCalledWith("products");
    expect(result.current.central.novosNoMenu.size).toBe(0);
  });
});
