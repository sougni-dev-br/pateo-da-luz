import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { pdv, type Catalogo, type EstadoPdv, type Mapa, type Pedido, type Preferencias } from "../../../api/pdv";
import { Lancamento } from "../Lancamento";
import { MapaDeMesas } from "../MapaDeMesas";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: { mapa: vi.fn(), pedido: vi.fn(), catalogo: vi.fn(), lancar: vi.fn(), preferencias: vi.fn(), salvarPreferencias: vi.fn() },
}));

afterEach(() => vi.clearAllMocks());

const PADRAO: Preferencias = { mostrarMesasLivres: true, permanecerNaMesa: true, exibirPosicaoNaMesa: false };
const comPreferencias = (mudancas: Partial<Preferencias>) => vi.mocked(pdv.preferencias).mockResolvedValue({ ...PADRAO, ...mudancas });

// Dados fictícios.
const mapa = {
  mesas: [{
    id: "m9", numero: 9, nome: null, capacidade: null, status: "OCUPADA",
    comandas: [{ id: "c1", numero: 41, pedidoId: "p1", status: "ABERTA", total: "31.00", itens: 1, pessoas: 2, abertaEm: new Date().toISOString() }],
  }],
  avulsas: [],
} as unknown as Mapa;

const conta = (comanda: object = {}, extra: object = {}) => ({
  id: "p1", status: "ABERTO", itens: [], pagamentos: [], taxaServicoRemovida: false, consumidorFinal: null, consumidorTipo: null,
  comanda: { id: "c1", numero: 41, cartao: null, pessoas: 2, status: "ABERTA", mesa: { id: "m9", numero: 9 }, ...comanda },
  totais: { subtotal: "0.00", taxaServico: "0.00", desconto: "0.00", acrescimo: "0.00", total: "0.00" },
  situacao: { pago: "0.00", restante: "0.00", troco: "0.00" },
  ...extra,
}) as unknown as Pedido;

const catalogo = {
  grupos: [{ id: "g1", codigo: 1, nome: "Bebidas", paiId: null, cor: null }],
  produtos: [{ id: "x1", codigo: "7", nome: "Suco de laranja", tipo: "UNITARIO", atalho: null, categoriaId: "g1", categoria: "Bebidas", preco: "9.00", tabela: null }],
  modificadores: [], credenciadoras: [],
} as unknown as Catalogo;

function abrirConta(pedido: Pedido = conta()) {
  vi.mocked(pdv.pedido).mockResolvedValue(pedido);
  vi.mocked(pdv.catalogo).mockResolvedValue(catalogo);
  const aoVoltar = vi.fn();
  render(<Lancamento pedidoId="p1" configuracao={{} as EstadoPdv["configuracao"]} aoVoltar={aoVoltar} aoTrocarDeConta={vi.fn()} />);
  return { aoVoltar };
}

const suco = () => screen.findByRole("button", { name: /Suco de laranja/ });
const lancarNaConta = () => fireEvent.click(screen.getByRole("button", { name: /Lançar na conta/ }));

describe("aba de configurações", () => {
  test("as opções aparecem, abrem com o que a pessoa salvou e gravam na hora", async () => {
    vi.mocked(pdv.mapa).mockResolvedValue(mapa);
    comPreferencias({ exibirPosicaoNaMesa: true });
    vi.mocked(pdv.salvarPreferencias).mockResolvedValue({ ...PADRAO, permanecerNaMesa: false, exibirPosicaoNaMesa: true });
    render(<MapaDeMesas sessaoId="s1" podeVender aoAbrirConta={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Configurações" }));
    const tela = within(screen.getByRole("dialog", { name: "Configurações" }));
    const permanecer = tela.getByRole("switch", { name: "Permanecer na mesa após enviar o pedido" });
    expect(permanecer).toBeChecked();
    expect(tela.getByRole("switch", { name: "Exibir posição na mesa" })).toBeChecked();
    fireEvent.click(permanecer);
    await waitFor(() => expect(pdv.salvarPreferencias).toHaveBeenCalledWith({ permanecerNaMesa: false }));
  });
});

describe("produção que não saiu", () => {
  test("a mesa avisa no mapa, para quem voltou logo depois de enviar", async () => {
    vi.mocked(pdv.mapa).mockResolvedValue({ ...mapa, mesas: [{ ...mapa.mesas[0], comandas: [{ ...mapa.mesas[0].comandas[0], producaoParada: true }] }] });
    comPreferencias({});
    render(<MapaDeMesas sessaoId="s1" podeVender aoAbrirConta={vi.fn()} />);
    expect(await screen.findByRole("button", { name: /Mesa 9.*produção não saiu/ })).toBeInTheDocument();
  });
});

describe("permanecer na mesa após enviar", () => {
  test("desligado, volta ao mapa depois de lançar", async () => {
    comPreferencias({ permanecerNaMesa: false });
    vi.mocked(pdv.lancar).mockResolvedValue(conta());
    const { aoVoltar } = abrirConta();
    fireEvent.click(await suco());
    lancarNaConta();
    await waitFor(() => expect(aoVoltar).toHaveBeenCalledTimes(1));
  });

  test("ligado (padrão), continua na conta", async () => {
    comPreferencias({});
    vi.mocked(pdv.lancar).mockResolvedValue(conta());
    const { aoVoltar } = abrirConta();
    fireEvent.click(await suco());
    lancarNaConta();
    await waitFor(() => expect(pdv.lancar).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole("button", { name: /Lançar na conta/ })).toBeNull());
    expect(aoVoltar).not.toHaveBeenCalled();
  });

  test("balcão não sai da conta: falta receber", async () => {
    comPreferencias({ permanecerNaMesa: false });
    const balcao = conta({ mesa: null });
    vi.mocked(pdv.lancar).mockResolvedValue(balcao);
    const { aoVoltar } = abrirConta(balcao);
    fireEvent.click(await suco());
    lancarNaConta();
    await waitFor(() => expect(screen.queryByRole("button", { name: /Lançar na conta/ })).toBeNull());
    expect(aoVoltar).not.toHaveBeenCalled();
  });

  test("comanda que não saiu segura a tela, para o aviso não se perder", async () => {
    comPreferencias({ permanecerNaMesa: false });
    vi.mocked(pdv.lancar).mockResolvedValue(conta({}, { impressoesPendentes: [{ id: "i1", tipo: "PRODUCAO", status: "SEM_IMPRESSORA", ambiente: "Bar" }] }));
    const { aoVoltar } = abrirConta();
    fireEvent.click(await suco());
    lancarNaConta();
    expect(await screen.findByText(/Bar: a comanda não saiu/)).toBeInTheDocument();
    expect(aoVoltar).not.toHaveBeenCalled();
  });
});

describe("posição na mesa", () => {
  test("ligada, a posição escolhida vai no item; produtos iguais de posições diferentes não se somam", async () => {
    comPreferencias({ exibirPosicaoNaMesa: true });
    vi.mocked(pdv.lancar).mockResolvedValue(conta());
    abrirConta();
    const posicoes = within(await screen.findByRole("group", { name: "Posição na mesa" }));
    // O botão do catálogo é guardado antes: depois do toque, o rascunho ganha botões com o mesmo nome.
    const produto = await suco();
    fireEvent.click(posicoes.getByRole("button", { name: "1" }));
    fireEvent.click(produto);
    fireEvent.click(posicoes.getByRole("button", { name: "2" }));
    fireEvent.click(produto);
    lancarNaConta();
    await waitFor(() => expect(pdv.lancar).toHaveBeenCalled());
    const itens = vi.mocked(pdv.lancar).mock.calls[0][1];
    expect(itens.map((i) => [i.quantidade, i.posicao])).toEqual([["1", 1], ["1", 2]]);
  });

  test("desligada, não há o que escolher", async () => {
    comPreferencias({});
    abrirConta();
    await suco();
    expect(screen.queryByRole("group", { name: "Posição na mesa" })).toBeNull();
  });

  test("a conta mostra a posição do item já lançado", async () => {
    comPreferencias({});
    abrirConta(conta({}, { itens: [{
      id: "it1", descricao: "Suco de laranja", quantidade: "1", unidade: "UN", valorBruto: "9.00", status: "ATIVO",
      modificadores: [], observacao: null, enviadoProducaoEm: null, posicao: 3,
    }] }));
    expect(await screen.findByText("Posição 3")).toBeInTheDocument();
  });
});
