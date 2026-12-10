import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { EVENTO_IDENTIFICACAO_NECESSARIA, pdv, type Catalogo, type EstadoPdv, type Pedido } from "../../../api/pdv";
import { acaoDaTecla, Lancamento } from "../Lancamento";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: { pedido: vi.fn(), catalogo: vi.fn() },
}));

afterEach(() => {
  vi.clearAllMocks();
  // O jsdom não tem scrollIntoView: o teste que o simula devolve o protótipo ao normal mesmo se falhar.
  delete (Element.prototype as Partial<Element>).scrollIntoView;
});

const tecla = (key: string) => ({ key, ctrlKey: false, metaKey: false, altKey: false });

// Só o que a tela de lançamento lê; dados fictícios.
const pedido = {
  id: "p1", status: "ABERTO", itens: [], pagamentos: [], taxaServicoRemovida: false, consumidorFinal: null, consumidorTipo: null,
  comanda: { id: "c1", numero: 7, pessoas: 2, status: "OCUPADA", mesa: { id: "m9", numero: 9 } },
  totais: { subtotal: "0.00", taxaServico: "0.00", desconto: "0.00", acrescimo: "0.00", total: "0.00" },
  situacao: { pago: "0.00", restante: "0.00", troco: "0.00" },
} as unknown as Pedido;

const catalogo = {
  grupos: [{ id: "g1", codigo: 1, nome: "Bebidas", paiId: null, cor: null }],
  produtos: [{ id: "x1", codigo: "7", nome: "Suco de laranja", tipo: "UNITARIO", atalho: null, categoriaId: "g1", categoria: "Bebidas", preco: "9.00", tabela: null }],
  modificadores: [], credenciadoras: [],
} as unknown as Catalogo;

function abrir() {
  vi.mocked(pdv.pedido).mockResolvedValue(pedido);
  vi.mocked(pdv.catalogo).mockResolvedValue(catalogo);
  const aoVoltar = vi.fn();
  render(<Lancamento pedidoId="p1" configuracao={{} as EstadoPdv["configuracao"]} aoVoltar={aoVoltar} aoTrocarDeConta={vi.fn()} />);
  return { aoVoltar };
}

describe("conta em folha, no celular", () => {
  test("recolhe quando pedem identificação, para não cobrir a grade de nomes", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined }));
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: "Ver conta" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    act(() => { window.dispatchEvent(new Event(EVENTO_IDENTIFICACAO_NECESSARIA)); });
    expect(screen.queryByRole("dialog")).toBeNull();
    vi.unstubAllGlobals();
  });
});

describe("teclas de função do lançamento", () => {
  test("F3 (mesas) e F9 (pesquisar) valem até dentro do campo de busca", () => {
    expect(acaoDaTecla(tecla("F3"), true)).toBe("mesas");
    expect(acaoDaTecla(tecla("F9"), true)).toBe("buscar");
    expect(acaoDaTecla({ ...tecla("F3"), ctrlKey: true }, false)).toBeNull();
  });

  test("F3 volta às mesas com o rascunho vazio", async () => {
    const { aoVoltar } = abrir();
    const busca = await screen.findByRole("textbox", { name: /Buscar produto/ });
    fireEvent.keyDown(busca, { key: "F3" });
    expect(aoVoltar).toHaveBeenCalledTimes(1);
  });

  test("F3 com item no rascunho avisa e fica na conta", async () => {
    const { aoVoltar } = abrir();
    fireEvent.click(await screen.findByRole("button", { name: /Suco de laranja/ }));
    fireEvent.keyDown(window, { key: "F3" });
    expect(aoVoltar).not.toHaveBeenCalled();
    expect(await screen.findByText(/Há itens no rascunho/)).toBeInTheDocument();
  });

  test("o aviso vem para a vista mesmo com a página rolada", async () => {
    const rolar = vi.fn();
    Element.prototype.scrollIntoView = rolar;
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: /Suco de laranja/ }));
    fireEvent.keyDown(window, { key: "F3" });
    await screen.findByText(/Há itens no rascunho/);
    expect(rolar).toHaveBeenCalledWith({ block: "nearest" });
    // F3 de novo com o mesmo aviso na tela: rola outra vez.
    rolar.mockClear();
    fireEvent.keyDown(window, { key: "F3" });
    expect(rolar).toHaveBeenCalledWith({ block: "nearest" });
  });

  test("tirar o último item do rascunho apaga o aviso do F3", async () => {
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: /Suco de laranja/ }));
    fireEvent.keyDown(window, { key: "F3" });
    await screen.findByText(/Há itens no rascunho/);
    fireEvent.click(screen.getByRole("button", { name: "Tirar Suco de laranja" }));
    await waitFor(() => expect(screen.queryByText(/Há itens no rascunho/)).not.toBeInTheDocument());
  });

  test("F3 e F9 não deixam o navegador agir (localizar próximo)", async () => {
    abrir();
    await screen.findByRole("textbox", { name: /Buscar produto/ });
    expect(fireEvent.keyDown(window, { key: "F9" })).toBe(false);
    expect(fireEvent.keyDown(window, { key: "F3" })).toBe(false);
  });

  test("F9 leva à busca e seleciona o que estava digitado", async () => {
    abrir();
    const busca = await screen.findByRole("textbox", { name: /Buscar produto/ }) as HTMLInputElement;
    fireEvent.change(busca, { target: { value: "suco" } });
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.keyDown(window, { key: "F9" });
    await waitFor(() => expect(document.activeElement).toBe(busca));
    expect([busca.selectionStart, busca.selectionEnd]).toEqual([0, 4]);
  });

  test("a conta vem antes dos produtos (à esquerda)", async () => {
    abrir();
    const conta = await screen.findByRole("tablist", { name: "Conta ou pagamento" });
    const busca = await screen.findByRole("textbox", { name: /Buscar produto/ });
    expect(conta.compareDocumentPosition(busca) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const mesas = screen.getByRole("button", { name: "Mesas" });
    expect(mesas).toHaveAttribute("aria-keyshortcuts", "F3");
    expect(mesas).toHaveTextContent("Mesas (F3)");
  });
});
