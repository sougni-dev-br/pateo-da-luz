// Relatórios, PR 2: ao pedir a conta, o PDV pergunta quantas pessoas são — uma vez, com um toque. Dados fictícios.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { EVENTO_IDENTIFICACAO_NECESSARIA, pdv, type Catalogo, type EstadoPdv, type Pedido, type PreConta } from "../../../api/pdv";
import { Lancamento } from "../Lancamento";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: { pedido: vi.fn(), catalogo: vi.fn(), pessoas: vi.fn(), preConta: vi.fn(), pedirConta: vi.fn() },
}));
vi.mock("../Fechamento", () => ({ Fechamento: () => <p>tela de pagamento</p> }));
vi.mock("../ImpressaoPreConta", () => ({ useImpressaoDaPreConta: () => ({ imprimir: vi.fn(), portal: null }) }));

afterEach(() => vi.clearAllMocks());

const conta = (comanda: object = {}) => ({
  id: "p1", status: "ABERTO", itens: [], pagamentos: [], taxaServicoRemovida: false, consumidorFinal: null, consumidorTipo: null,
  comanda: { id: "c1", numero: 7, status: "ABERTA", pessoas: 1, pessoasInformadas: false, mesa: { id: "m9", numero: 9 }, ...comanda },
  totais: { subtotal: "0.00", taxaServico: "0.00", desconto: "0.00", acrescimo: "0.00", total: "0.00" },
  situacao: { pago: "0.00", restante: "0.00", troco: "0.00" },
}) as unknown as Pedido;

async function abrir(pedido = conta()) {
  vi.mocked(pdv.pedido).mockResolvedValue(pedido);
  vi.mocked(pdv.catalogo).mockResolvedValue({ grupos: [], produtos: [], modificadores: [], credenciadoras: [] } as unknown as Catalogo);
  vi.mocked(pdv.pessoas).mockImplementation(async (_id, pessoas) => conta({ pessoas, pessoasInformadas: true }));
  vi.mocked(pdv.preConta).mockResolvedValue({} as PreConta);
  vi.mocked(pdv.pedirConta).mockResolvedValue(conta({ status: "CONTA_PEDIDA" }));
  render(<Lancamento pedidoId="p1" configuracao={{} as EstadoPdv["configuracao"]} aoVoltar={vi.fn()} aoTrocarDeConta={vi.fn()} />);
  return screen.findByRole("button", { name: /Pré-conta/ });
}

const pergunta = () => screen.queryByRole("dialog", { name: "Quantas pessoas?" });
const botao = (name: string | RegExp) => screen.getByRole("button", { name });

describe("pessoas ao pedir a conta", () => {
  test("pré-conta pergunta antes e segue com o número respondido", async () => {
    fireEvent.click(await abrir());
    expect(pergunta()).toBeInTheDocument();
    expect(pdv.preConta).not.toHaveBeenCalled();
    fireEvent.click(botao("3 pessoas"));
    await waitFor(() => expect(pdv.preConta).toHaveBeenCalledWith("p1", 3));
    expect(pdv.pessoas).toHaveBeenCalledWith("c1", 3);
    expect(pergunta()).toBeNull();
  });

  test("quem já informou não é perguntado", async () => {
    fireEvent.click(await abrir(conta({ pessoas: 4, pessoasInformadas: true })));
    await waitFor(() => expect(pdv.preConta).toHaveBeenCalledWith("p1", 4));
    expect(pergunta()).toBeNull();
  });

  test("\"Não sei\" segue sem gravar e não pergunta de novo nesta conta", async () => {
    const preConta = await abrir();
    fireEvent.click(preConta);
    fireEvent.click(botao("Não sei"));
    await waitFor(() => expect(pdv.preConta).toHaveBeenCalledTimes(1));
    fireEvent.click(botao(/Pedir a conta/));
    await waitFor(() => expect(pdv.pedirConta).toHaveBeenCalledWith("c1"));
    expect(pdv.pessoas).not.toHaveBeenCalled();
    expect(pergunta()).toBeNull();
  });

  test("Enter por reflexo não grava um número: o foco não começa num botão", async () => {
    fireEvent.click(await abrir());
    await waitFor(() => expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true));
    expect(document.activeElement?.tagName).not.toBe("BUTTON");
  });

  test("sai da frente quando pedem identificação, sem fazer a ação", async () => {
    fireEvent.click(await abrir());
    act(() => { window.dispatchEvent(new Event(EVENTO_IDENTIFICACAO_NECESSARIA)); });
    expect(pergunta()).toBeNull();
    expect(pdv.preConta).not.toHaveBeenCalled();
  });

  test("fechar a pergunta desiste da ação", async () => {
    fireEvent.click(await abrir());
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(pergunta()).toBeNull());
    expect(pdv.preConta).not.toHaveBeenCalled();
  });

  test("ir para o pagamento (aba ou F4) também pergunta, e abre o pagamento depois", async () => {
    await abrir();
    fireEvent.keyDown(window, { key: "F4" });
    expect(pergunta()).toBeInTheDocument();
    expect(screen.queryByText("tela de pagamento")).toBeNull();
    fireEvent.click(botao("2 pessoas"));
    expect(await screen.findByText("tela de pagamento")).toBeInTheDocument();
  });

  test("mesa grande: digita o número", async () => {
    fireEvent.click(await abrir());
    fireEvent.change(screen.getByLabelText("Outro número"), { target: { value: "18" } });
    fireEvent.click(botao("Confirmar"));
    await waitFor(() => expect(pdv.pessoas).toHaveBeenCalledWith("c1", 18));
  });
});
