import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const sessao = vi.hoisted(() => ({ user: { id: "u1", role: "GESTAO_COMPLETA", modulePermissions: {} as Record<string, unknown> } }));
vi.mock("../../../../context/SessionContext", () => ({ useSession: () => sessao }));
vi.mock("../../../../api/customers", () => ({ getOpcoesDeCliente: vi.fn(), buscarClientes: vi.fn(), exportarClientes: vi.fn() }));
vi.mock("../../../../api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../api/client")>()),
  salvarArquivo: vi.fn(),
}));

import { salvarArquivo } from "../../../../api/client";
import { buscarClientes, exportarClientes, getOpcoesDeCliente } from "../../../../api/customers";
import { opcoes, pagina, soVer, tudo } from "./fixtures";
import { abrir } from "./montar";

const botao = () => screen.getByRole("button", { name: "Exportar CSV" });
const pronto = async () => {
  await screen.findByRole("table", { name: "Clientes" });
  return botao();
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 5, 12));
  sessao.user.modulePermissions = { customers: tudo, reservations: tudo, "customers-export": soVer };
  vi.mocked(getOpcoesDeCliente).mockResolvedValue(opcoes());
  vi.mocked(buscarClientes).mockResolvedValue(pagina());
  vi.mocked(exportarClientes).mockResolvedValue(new Blob(["csv"]));
  vi.spyOn(window, "confirm").mockReturnValue(true);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("Exportação de clientes", () => {
  test("sem a permissão de exportar, o botão não existe", async () => {
    sessao.user.modulePermissions = { customers: tudo, reservations: tudo };
    abrir("/reservas/clientes");
    await screen.findByRole("table", { name: "Clientes" });
    expect(screen.queryByRole("button", { name: "Exportar CSV" })).not.toBeInTheDocument();
  });

  test("avisa que sai só quem autorizou e leva os filtros em uso, sem paginação nem consentimento", async () => {
    abrir({ pathname: "/reservas/clientes", search: "?origem=o1&aceite=sim&mes=12&pagina=2", state: { q: "", tag: "vip" } });
    fireEvent.click(await pronto());
    expect(screen.getByText(/somente quem autorizou divulgação/i)).toBeInTheDocument();
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining("dados pessoais"));
    await waitFor(() => expect(salvarArquivo).toHaveBeenCalledWith(expect.any(Blob), "clientes-marketing-2026-12-05.csv"));
    expect(exportarClientes).toHaveBeenCalledWith({ sourceId: "o1", birthMonth: 12, tag: "vip" });
    expect(await screen.findByText(/Arquivo gerado/)).toBeInTheDocument();
  });

  test("sem confirmar, nada é pedido ao servidor", async () => {
    vi.mocked(window.confirm).mockReturnValue(false);
    abrir("/reservas/clientes");
    fireEvent.click(await pronto());
    expect(exportarClientes).not.toHaveBeenCalled();
  });

  test("enquanto gera, o botão fica travado: um toque, um arquivo", async () => {
    vi.mocked(exportarClientes).mockReturnValue(new Promise(() => {}));
    abrir("/reservas/clientes");
    fireEvent.click(await pronto());
    const gerando = screen.getByRole("button", { name: "Gerando…" });
    expect(gerando).toBeDisabled();
    fireEvent.click(gerando);
    expect(exportarClientes).toHaveBeenCalledTimes(1);
  });

  test("a recusa do servidor aparece e nada é salvo", async () => {
    vi.mocked(exportarClientes).mockRejectedValue(new Error("São mais de 20.000 clientes: use um filtro para exportar em partes."));
    abrir("/reservas/clientes");
    fireEvent.click(await pronto());
    expect(await screen.findByRole("alert")).toHaveTextContent("mais de 20.000");
    expect(salvarArquivo).not.toHaveBeenCalled();
    expect(botao()).toBeEnabled();
  });

  test("mudar de filtro durante a geração não esconde a falha nem libera um segundo pedido", async () => {
    let recusar: (e: Error) => void = () => undefined;
    vi.mocked(exportarClientes).mockImplementation(() => new Promise((_ok, falhar) => { recusar = falhar; }));
    abrir("/reservas/clientes");
    fireEvent.click(await pronto());
    fireEvent.change(screen.getByLabelText("Mês de aniversário"), { target: { value: "12" } });
    await waitFor(() => expect(screen.getByTestId("endereco").textContent).toContain("mes=12"));
    expect(screen.getByRole("button", { name: "Gerando…" })).toBeDisabled();
    recusar(new Error("Sem conexão."));
    expect(await screen.findByRole("alert")).toHaveTextContent("Sem conexão.");
  });

  test("o aviso do arquivo anterior some quando o filtro muda", async () => {
    abrir("/reservas/clientes");
    fireEvent.click(await pronto());
    await screen.findByText(/Arquivo gerado/);
    fireEvent.change(screen.getByLabelText("Mês de aniversário"), { target: { value: "12" } });
    await waitFor(() => expect(screen.queryByText(/Arquivo gerado/)).not.toBeInTheDocument());
  });

  test("filtrando quem não autorizou, não há o que exportar", async () => {
    abrir("/reservas/clientes?aceite=nao");
    expect(await pronto()).toBeDisabled();
    expect(screen.getByText(/Com o filtro “Não autorizou” não há o que exportar/)).toBeInTheDocument();
  });

  test("lista vazia não exporta", async () => {
    vi.mocked(buscarClientes).mockResolvedValue(pagina({ total: 0, items: [] }));
    abrir("/reservas/clientes");
    expect(await screen.findByText("Nenhum cliente cadastrado ainda.")).toBeInTheDocument();
    expect(botao()).toBeDisabled();
  });
});
