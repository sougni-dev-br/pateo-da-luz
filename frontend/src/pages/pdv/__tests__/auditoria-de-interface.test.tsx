import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: { pedido: vi.fn(), reimprimirComanda: vi.fn() },
}));

import { pdv, type Pedido, type ProdutoDoCatalogo } from "../../../api/pdv";
import { AvisoDaProducao, ESPERA_PARA_CONFERIR_MS } from "../AvisoDaProducao";
import { MenuDoAparelho } from "../MenuDoAparelho";
import { Rascunho, type LinhaDoRascunho } from "../Rascunho";

afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });

test("no rascunho, o menos não apaga o item de quantidade 1: tirar é só pela lixeira", () => {
  const produto = { id: "p1", nome: "Prato Fictício", preco: "10.00", tipo: "UNIDADE", categoriaId: "c1" } as unknown as ProdutoDoCatalogo;
  const linha: LinhaDoRascunho = { chave: "l1", clientId: "x1", produto, quantidade: 1, modificadorIds: [], observacao: "" };
  const aoRemover = vi.fn();
  render(<Rascunho linhas={[linha]} modificadores={[]} enviando={false} aoMudar={vi.fn()} aoRemover={aoRemover} aoLancar={vi.fn()} />);
  expect((screen.getByRole("button", { name: "Diminuir" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Tirar Prato Fictício" }));
  expect(aoRemover).toHaveBeenCalledWith("l1");
});

test("uma falha ao reler a conta não encerra a conferência da impressão", async () => {
  vi.useFakeTimers();
  vi.mocked(pdv.pedido).mockRejectedValue(new Error("sem rede"));
  const pedido = { id: "ped1", impressoesPendentes: [{ id: "i1", status: "PENDENTE", tipo: "PRODUCAO", ambiente: "Cozinha" }] } as unknown as Pedido;
  render(<AvisoDaProducao pedido={pedido} aoAtualizar={vi.fn()} />);
  await act(() => vi.advanceTimersByTimeAsync(ESPERA_PARA_CONFERIR_MS));
  await act(() => vi.advanceTimersByTimeAsync(ESPERA_PARA_CONFERIR_MS));
  expect(pdv.pedido).toHaveBeenCalledTimes(2);
});

describe("lugar do primeiro acesso no menu", () => {
  const eu = {
    aparelho: { id: "a1", nome: "Caixa" }, terminal: { id: "t1", nome: "Caixa", modo: "PESSOAL" as const, janelaSegundos: 90 },
    turnoAberto: false, ocupado: null, identificacao: null, gestores: [],
    pessoas: [{ id: "p9", nome: "Gestora Fictícia", bloqueada: false, cadastrarSenha: true }],
  };
  const antesDasRotinas = () => Boolean(
    screen.getByRole("heading", { name: "Primeiro acesso" }).compareDocumentPosition(screen.getByRole("heading", { name: "Gestão" })) & Node.DOCUMENT_POSITION_FOLLOWING);

  test("loja parada: aparece antes das rotinas, sem precisar rolar", () => {
    render(<MenuDoAparelho eu={eu} aoEscolher={vi.fn()} aoAtualizar={vi.fn()} />);
    expect(antesDasRotinas()).toBe(true);
  });

  test("turno aberto: continua ao alcance, depois das rotinas", () => {
    render(<MenuDoAparelho eu={{ ...eu, turnoAberto: true }} aoEscolher={vi.fn()} aoAtualizar={vi.fn()} />);
    expect(antesDasRotinas()).toBe(false);
  });
});
