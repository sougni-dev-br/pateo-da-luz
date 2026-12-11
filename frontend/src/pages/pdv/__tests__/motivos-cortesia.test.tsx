import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { pdv, type Catalogo, type EstadoPdv, type Pedido } from "../../../api/pdv";
import { partesPorItem } from "../Fechamento";
import { Lancamento } from "../Lancamento";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: { pedido: vi.fn(), catalogo: vi.fn(), cortesia: vi.fn(), desconto: vi.fn(), cancelarItem: vi.fn(), esgotado: vi.fn(), supervisores: vi.fn() },
}));

afterEach(() => { vi.clearAllMocks(); });

// Dados fictícios.
const item = { id: "i1", produtoId: "x1", codigo: "7", descricao: "Pudim", unidade: "UN", quantidade: "1", valorBruto: "10.00", status: "ATIVO", modificadores: [] };
const conta = (extra: object = {}) => ({
  id: "p1", status: "ABERTO", itens: [item], pagamentos: [], taxaServicoRemovida: false, taxaServicoPercentual: "10.00", consumidorFinal: null, consumidorTipo: null,
  comanda: { id: "c1", numero: 7, pessoas: 2, status: "ABERTA", mesa: { id: "m9", numero: 9 } },
  totais: { subtotal: "10.00", taxaServico: "1.00", desconto: "0.00", cortesia: "0.00", acrescimo: "0.00", total: "11.00" },
  situacao: { pago: "0.00", restante: "11.00", troco: "0.00" }, ...extra,
}) as unknown as Pedido;

const catalogo = (extra: object = {}) => ({
  grupos: [], modificadores: [], credenciadoras: [],
  produtos: [
    { id: "x1", codigo: "7", nome: "Pudim da casa", tipo: "UNITARIO", atalho: null, categoriaId: "g1", categoria: "Doces", preco: "10.00", tabela: null, esgotado: false },
    { id: "x2", codigo: "8", nome: "Mousse", tipo: "UNITARIO", atalho: null, categoriaId: "g1", categoria: "Doces", preco: "9.00", tabela: null, esgotado: true },
  ],
  motivos: [
    { id: "m-aniv", tipo: "CORTESIA", nome: "Aniversário" },
    { id: "m-canc", tipo: "CANCELAMENTO", nome: "Cliente desistiu" },
  ],
  ...extra,
}) as unknown as Catalogo;

async function abrir({ limite = "100.00", cardapio = catalogo(), pedido = conta() } = {}) {
  vi.mocked(pdv.pedido).mockResolvedValue(pedido);
  vi.mocked(pdv.catalogo).mockResolvedValue(cardapio);
  vi.mocked(pdv.cortesia).mockResolvedValue(pedido);
  vi.mocked(pdv.supervisores).mockResolvedValue([{ id: "s1", nome: "Supervisora" }]);
  render(<Lancamento pedidoId="p1" configuracao={{ descontoMaximoSemSupervisor: limite } as EstadoPdv["configuracao"]} aoVoltar={vi.fn()} aoTrocarDeConta={vi.fn()} />);
  await screen.findByRole("button", { name: /Pudim da casa/ });
}

const menuDoItem = (opcao: string) => {
  // O menu do Radix abre pelo teclado; o clique simulado não dispara o pointerdown dele.
  fireEvent.keyDown(screen.getByRole("button", { name: "Ações de Pudim" }), { key: "Enter" });
  fireEvent.click(screen.getByRole("menuitem", { name: opcao }));
};

describe("cortesia", () => {
  test("pede o motivo e manda o escolhido; o complemento é opcional", async () => {
    await abrir();
    menuDoItem("Cortesia");
    // O item que abre diálogo roda depois que o menu solta o foco.
    fireEvent.click(await screen.findByRole("button", { name: "Dar cortesia" }));
    expect(screen.getByText("Escolha o motivo da cortesia.")).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "Cliente desistiu" })).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Aniversário" }));
    fireEvent.click(screen.getByRole("button", { name: "Dar cortesia" }));
    await waitFor(() => expect(pdv.cortesia).toHaveBeenCalledWith(expect.any(String), "i1", true, { motivo: undefined, motivoId: "m-aniv" }));
  });

  test("acima do limite, segue para a senha do supervisor", async () => {
    await abrir({ limite: "0.00" });
    menuDoItem("Cortesia");
    fireEvent.click(await screen.findByRole("radio", { name: "Aniversário" }));
    fireEvent.click(screen.getByRole("button", { name: "Continuar com a senha" }));
    expect(await screen.findByText(/por conta da casa\. Motivo: Aniversário\./)).toBeInTheDocument();
    expect(pdv.cortesia).not.toHaveBeenCalled();
  });

  test("o item marcado aparece como cortesia, separado do desconto, e volta a ser cobrado direto", async () => {
    await abrir({ pedido: conta({ itens: [{ ...item, cortesia: true }], totais: { subtotal: "30.00", taxaServico: "2.00", desconto: "12.00", cortesia: "10.00", acrescimo: "0.00", total: "20.00" } }) });
    expect(screen.getByText(/− R\$\s10,00/)).toBeInTheDocument();
    expect(screen.getByText(/− R\$\s2,00/)).toBeInTheDocument();
    menuDoItem("Tirar a cortesia");
    await waitFor(() => expect(pdv.cortesia).toHaveBeenCalledWith(expect.any(String), "i1", false));
  });
});

describe("cancelamento com motivo padronizado", () => {
  test("o supervisor autoriza com um motivo da lista", async () => {
    await abrir();
    menuDoItem("Cancelar item");
    expect(await screen.findByRole("radio", { name: "Cliente desistiu" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Autorizar" })).toBeDisabled();
  });
});

describe("dividir por item", () => {
  test("quem ganhou a cortesia não paga o item nem o serviço dele", () => {
    const itens = [{ ...item, id: "a", valorBruto: "50.00", cortesia: true }, { ...item, id: "b", valorBruto: "50.00", cortesia: false }];
    const partes = partesPorItem(conta({ itens, totais: { subtotal: "100.00", taxaServico: "5.00", desconto: "50.00", cortesia: "50.00", acrescimo: "0.00", total: "55.00" } }));
    expect([partes.get("a"), partes.get("b")]).toEqual([0, 5500]);
  });
});

describe("produto esgotado", () => {
  test("não entra no rascunho, nem pelo código", async () => {
    await abrir();
    expect(screen.getByRole("button", { name: /Mousse/ })).toBeDisabled();
    const busca = screen.getByRole("textbox", { name: /Buscar produto/ });
    fireEvent.change(busca, { target: { value: "8" } });
    fireEvent.keyDown(busca, { key: "Enter" });
    expect(screen.getByRole("alert")).toHaveTextContent("Mousse está esgotado.");
    expect(screen.queryByRole("button", { name: "Marcar esgotados" })).toBeNull();
  });

  test("quem pode marca e libera tocando no produto", async () => {
    await abrir({ cardapio: catalogo({ podeEsgotar: true }) });
    vi.mocked(pdv.esgotado).mockResolvedValue({ id: "x2", esgotado: false });
    fireEvent.click(screen.getByRole("button", { name: "Marcar esgotados" }));
    fireEvent.click(screen.getByRole("button", { name: /Mousse/ }));
    await waitFor(() => expect(pdv.esgotado).toHaveBeenCalledWith("x2", false));
  });
});
