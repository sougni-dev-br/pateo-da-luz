import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { MODOS_PADRAO, pdv, type Catalogo, type EstadoPdv, type FichaNaMesa, type Mapa, type Pedido } from "../../../api/pdv";
import { Lancamento } from "../Lancamento";
import { MapaDeMesas } from "../MapaDeMesas";
import { ondeEsta } from "../ondeEsta";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: { mapa: vi.fn(), pedido: vi.fn(), catalogo: vi.fn(), lancar: vi.fn(), preferencias: vi.fn(), abrirComanda: vi.fn() },
}));

afterEach(() => vi.clearAllMocks());

const preferencias = () => vi.mocked(pdv.preferencias).mockResolvedValue({ mostrarMesasLivres: true, permanecerNaMesa: true, exibirPosicaoNaMesa: false });
const modos = (fichaNaMesa: FichaNaMesa) => ({ ...MODOS_PADRAO, usaComandas: true, comandaAte: 100, fichaNaMesa });

// Dados fictícios.
const daFicha = { id: "c1", numero: 61, cartao: 61, pedidoId: "p1", status: "ABERTA", total: "31.00", itens: 1, pessoas: 1, abertaEm: new Date().toISOString() };
const mapa = (fichaNaMesa: FichaNaMesa) => ({
  modos: modos(fichaNaMesa),
  mesas: [{ id: "m9", numero: 9, nome: null, capacidade: null, status: "OCUPADA", comandas: [daFicha] }],
  avulsas: [], cartoes: fichaNaMesa === "CONTA_PROPRIA" ? [daFicha] : [],
}) as unknown as Mapa;

async function abrirMesa9() {
  const aoAbrirConta = vi.fn();
  render(<MapaDeMesas sessaoId="s1" podeVender aoAbrirConta={aoAbrirConta} />);
  fireEvent.click(await screen.findByRole("button", { name: /Mesa 9/ }));
  return { aoAbrirConta };
}

describe("cada ficha paga a sua conta na mesa", () => {
  test("tocar na mesa mostra as contas dela e abre mais uma pelo número", async () => {
    preferencias();
    vi.mocked(pdv.mapa).mockResolvedValue(mapa("CONTA_PROPRIA"));
    vi.mocked(pdv.abrirComanda).mockResolvedValue({ id: "p2" } as Pedido);
    const { aoAbrirConta } = await abrirMesa9();
    const tela = within(screen.getByRole("dialog", { name: "Mesa 9" }));
    expect(tela.getByRole("button", { name: /Comanda 61/ })).toBeInTheDocument();
    fireEvent.change(tela.getByLabelText("Comanda nº"), { target: { value: "62" } });
    fireEvent.click(tela.getByRole("button", { name: "Abrir nesta mesa" }));
    await waitFor(() => expect(aoAbrirConta).toHaveBeenCalledWith("p2"));
    expect(vi.mocked(pdv.abrirComanda).mock.calls[0][0]).toMatchObject({ mesaId: "m9", cartao: 62 });
  });

  test("número já aberto leva à conta dele; fora da faixa é avisado", async () => {
    preferencias();
    vi.mocked(pdv.mapa).mockResolvedValue(mapa("CONTA_PROPRIA"));
    const { aoAbrirConta } = await abrirMesa9();
    const tela = within(screen.getByRole("dialog", { name: "Mesa 9" }));
    fireEvent.change(tela.getByLabelText("Comanda nº"), { target: { value: "500" } });
    fireEvent.click(tela.getByRole("button", { name: "Abrir nesta mesa" }));
    expect(await tela.findByText("As comandas vão de 1 a 100.")).toBeInTheDocument();
    fireEvent.change(tela.getByLabelText("Comanda nº"), { target: { value: "61" } });
    fireEvent.click(tela.getByRole("button", { name: "Abrir nesta mesa" }));
    expect(aoAbrirConta).toHaveBeenCalledWith("p1");
    expect(pdv.abrirComanda).not.toHaveBeenCalled();
  });

  test("a comanda que está na mesa não se repete na lista de comandas abertas", async () => {
    preferencias();
    vi.mocked(pdv.mapa).mockResolvedValue(mapa("CONTA_PROPRIA"));
    render(<MapaDeMesas sessaoId="s1" podeVender aoAbrirConta={vi.fn()} />);
    await screen.findByRole("button", { name: /Mesa 9/ });
    expect(screen.queryByRole("heading", { name: "Comandas abertas" })).toBeNull();
    expect(screen.getByRole("button", { name: "Ver mesas (1 aberta)" })).toBeInTheDocument();
  });

  test("a conta é chamada pelos dois números", () => {
    expect(ondeEsta({ mesa: 9, cartao: 61, numero: 61 })).toBe("Mesa 9 · Comanda 61");
  });
});

const conta = (itens: unknown[] = []) => ({
  id: "p1", status: "ABERTO", itens, pagamentos: [], taxaServicoRemovida: false, consumidorFinal: null, consumidorTipo: null,
  comanda: { id: "c1", numero: 9, cartao: null, pessoas: 2, status: "ABERTA", mesa: { id: "m9", numero: 9 } },
  totais: { subtotal: "0.00", taxaServico: "0.00", desconto: "0.00", acrescimo: "0.00", total: "0.00" },
  situacao: { pago: "0.00", restante: "0.00", troco: "0.00" },
}) as unknown as Pedido;

const catalogo = {
  grupos: [{ id: "g1", codigo: 1, nome: "Bebidas", paiId: null, cor: null }],
  produtos: [{ id: "x1", codigo: "7", nome: "Suco de laranja", tipo: "UNITARIO", atalho: null, categoriaId: "g1", categoria: "Bebidas", preco: "9.00", tabela: null }],
  modificadores: [], credenciadoras: [],
} as unknown as Catalogo;

function abrirConta(fichaNaMesa: FichaNaMesa, pedido = conta()) {
  preferencias();
  vi.mocked(pdv.pedido).mockResolvedValue(pedido);
  vi.mocked(pdv.catalogo).mockResolvedValue(catalogo);
  render(<Lancamento pedidoId="p1" configuracao={{ modos: modos(fichaNaMesa) } as EstadoPdv["configuracao"]} aoVoltar={vi.fn()} aoTrocarDeConta={vi.fn()} />);
}
const suco = () => screen.findByRole("button", { name: /Suco de laranja/ });

describe("a mesa paga e a ficha identifica quem pediu", () => {
  test("a ficha vai no item; produtos iguais de fichas diferentes não se somam", async () => {
    vi.mocked(pdv.lancar).mockResolvedValue(conta());
    abrirConta("IDENTIFICA");
    const produto = await suco();
    const ficha = screen.getByLabelText("Ficha nº");
    fireEvent.change(ficha, { target: { value: "57" } });
    fireEvent.click(produto);
    fireEvent.change(ficha, { target: { value: "58" } });
    fireEvent.click(produto);
    fireEvent.click(screen.getByRole("button", { name: /Lançar na conta/ }));
    await waitFor(() => expect(pdv.lancar).toHaveBeenCalled());
    expect(vi.mocked(pdv.lancar).mock.calls[0][1].map((i) => [i.quantidade, i.ficha])).toEqual([["1", 57], ["1", 58]]);
  });

  test("ficha fora da faixa não entra no lançamento", async () => {
    abrirConta("IDENTIFICA");
    const produto = await suco();
    fireEvent.change(screen.getByLabelText("Ficha nº"), { target: { value: "500" } });
    fireEvent.click(produto);
    expect(await screen.findByText(/Corrija a ficha antes de lançar/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Lançar na conta/ })).toBeNull();
  });

  test("a conta mostra a ficha do item; desligado, não há o campo", async () => {
    abrirConta("NAO", conta([{
      id: "it1", descricao: "Suco de laranja", quantidade: "1", unidade: "UN", valorBruto: "9.00", status: "ATIVO",
      modificadores: [], observacao: null, enviadoProducaoEm: null, ficha: 57,
    }]));
    expect(await screen.findByText("Ficha 57")).toBeInTheDocument();
    expect(screen.queryByLabelText("Ficha nº")).toBeNull();
  });
});
