import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { pdv, type DadosDoDanfe, type NotaDaConta, type ParteDaConta, type Pedido } from "../../../api/pdv";
import { Fechamento } from "../Fechamento";
import { MapaDeMesas, rotuloDaDivisao } from "../MapaDeMesas";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: {
    dividir: vi.fn(), desfazerDivisao: vi.fn(), pagar: vi.fn(), fecharParte: vi.fn(), consumidorDaParte: vi.fn(),
    danfeDaParte: vi.fn(), reenviarNotaDaParte: vi.fn(), fechar: vi.fn(), danfe: vi.fn(), mapa: vi.fn(), abrirComanda: vi.fn(),
  },
}));

const autorizada: NotaDaConta = {
  id: "n1", estado: "AUTORIZADA", modelo: 65, serie: 1, numero: 40, chave: "3".repeat(44), ambiente: "HOMOLOGACAO",
  cStat: 100, xMotivo: null, protocolo: "1", autorizadaEm: null, tentativas: 1,
};

const parte = (ordem: number, parcial: Partial<ParteDaConta> = {}): ParteDaConta => ({
  id: `parte${ordem}`, ordem, status: "ABERTA", total: "21.82", taxaServico: "1.98",
  situacao: { pago: "0.00", restante: "21.82", troco: "0.00" }, trocoValor: "0.00",
  consumidorFinal: null, consumidorTipo: null, concluidaEm: null, itens: [], nota: null, ...parcial,
});

// Só os campos que a tela de pagamento usa.
function conta(parcial: Partial<Pedido> = {}): Pedido {
  return {
    id: "p1", status: "ABERTO", nota: null, comanda: { pessoas: 1 }, divisao: null,
    itens: [{ id: "i1", status: "ATIVO", valorBruto: "59.50", quantidade: "1", descricao: "Prato" }], pagamentos: [],
    totais: { subtotal: "59.50", taxaServico: "5.95", desconto: "0.00", acrescimo: "0.00", total: "65.45" },
    situacao: { pago: "0.00", restante: "65.45", troco: "0.00" },
    ...parcial,
  } as unknown as Pedido;
}

const dividida = (partes: ParteDaConta[], parcial: Partial<Pedido> = {}) => conta({
  status: "DIVIDIDA", divisao: { pessoas: partes.length, concluidas: partes.filter((p) => p.status === "CONCLUIDA").length, partes }, ...parcial,
});

const abrir = (pedido: Pedido, aoAtualizar = vi.fn()) => {
  render(<Fechamento pedido={pedido} aoAtualizar={aoAtualizar} aoFechar={vi.fn()} pedirAutorizacao={vi.fn()} />);
  return { aoAtualizar };
};

beforeEach(() => vi.clearAllMocks());

describe("dividir a conta", () => {
  test("conta aberta sem pagamento: escolhe de 2 a 20 partes e divide", async () => {
    const resultado = dividida([parte(1), parte(2), parte(3)]);
    vi.mocked(pdv.dividir).mockResolvedValue(resultado);
    const { aoAtualizar } = abrir(conta());
    expect(screen.getByRole("button", { name: "Menos uma parte" })).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByRole("button", { name: "Mais uma parte" }));
    fireEvent.click(screen.getByRole("button", { name: "Dividir em 3" }));
    await waitFor(() => expect(aoAtualizar).toHaveBeenCalledWith(resultado));
    expect(vi.mocked(pdv.dividir).mock.calls[0].slice(1)).toEqual(["p1", 3]);
  });

  test("conta com pagamento não oferece dividir", () => {
    abrir(conta({ pagamentos: [{ id: "pg", status: "APROVADO", forma: "DINHEIRO", valor: "10.00" }] as Pedido["pagamentos"] }));
    expect(screen.queryByRole("button", { name: /Dividir em/ })).toBeNull();
  });

  test("o mapa mostra quantas partes fecharam", () => {
    expect(rotuloDaDivisao({ partes: 3, concluidas: 1 })).toBe("Dividida · 1 de 3");
  });
});

describe("conta dividida", () => {
  test("um cartão por pessoa; o pagamento vai para a parte escolhida", async () => {
    vi.mocked(pdv.pagar).mockResolvedValue(dividida([parte(1), parte(2)]));
    abrir(dividida([parte(1), parte(2)]));
    expect(screen.getByRole("heading", { name: "Conta dividida em 2" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Pessoa 2/, pressed: false }));
    const cartao = screen.getByRole("group", { name: "Pessoa 2" });
    fireEvent.click(within(cartao).getByRole("button", { name: /Registrar Dinheiro de R\$\s21,82/ }));
    await waitFor(() => expect(pdv.pagar).toHaveBeenCalled());
    expect(vi.mocked(pdv.pagar).mock.calls[0]).toEqual(["p1", expect.objectContaining({ forma: "DINHEIRO", valor: "21.82", parteId: "parte2" })]);
  });

  test("CPF da parte vai só para aquela parte", async () => {
    vi.mocked(pdv.consumidorDaParte).mockResolvedValue(dividida([parte(1), parte(2)]));
    abrir(dividida([parte(1), parte(2)]));
    fireEvent.change(screen.getByLabelText(/CPF ou CNPJ na nota/), { target: { value: "52998224725" } });
    fireEvent.click(screen.getByRole("button", { name: "Informar" }));
    await waitFor(() => expect(pdv.consumidorDaParte).toHaveBeenCalledWith("p1", "parte1", "52998224725"));
  });

  test("parte paga: fecha e imprime o cupom da parte; com 'Sem cupom' não imprime", async () => {
    window.print = vi.fn();
    const paga = parte(1, { situacao: { pago: "21.82", restante: "0.00", troco: "0.00" } });
    const fechada = dividida([parte(1, { status: "CONCLUIDA", nota: autorizada }), parte(2)]);
    vi.mocked(pdv.fecharParte).mockResolvedValue(fechada);
    // Sem dados de cupom: o teste confere só que o cupom da parte foi pedido.
    vi.mocked(pdv.danfeDaParte).mockResolvedValue(null as unknown as DadosDoDanfe);

    const primeira = render(<Fechamento pedido={dividida([paga, parte(2)])} aoAtualizar={vi.fn()} aoFechar={vi.fn()} pedirAutorizacao={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Fechar a parte da pessoa 1" }));
    await waitFor(() => expect(pdv.danfeDaParte).toHaveBeenCalledWith("p1", "parte1"));
    primeira.unmount();

    vi.mocked(pdv.danfeDaParte).mockClear();
    abrir(dividida([paga, parte(2)]));
    fireEvent.click(screen.getByLabelText(/Sem cupom/));
    fireEvent.click(screen.getByRole("button", { name: "Fechar a parte da pessoa 1" }));
    await waitFor(() => expect(pdv.fecharParte).toHaveBeenCalledTimes(2));
    expect(pdv.danfeDaParte).not.toHaveBeenCalled();
  });

  test("parte esperando a nota recusada mostra o motivo e reenvia só ela", async () => {
    const recusada = { ...autorizada, estado: "REJEITADA" as const, cStat: 778, xMotivo: "NCM inexistente" };
    vi.mocked(pdv.reenviarNotaDaParte).mockResolvedValue(dividida([parte(1, { status: "CONCLUIDA", nota: autorizada })]));
    abrir(dividida([parte(1, { status: "AGUARDANDO_NOTA", nota: recusada }), parte(2, { status: "CONCLUIDA", nota: autorizada })]));
    fireEvent.click(screen.getByRole("button", { name: /Pessoa 1/ }));
    expect(screen.getByText(/778.*NCM inexistente/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reenviar a nota" }));
    await waitFor(() => expect(pdv.reenviarNotaDaParte).toHaveBeenCalledWith("p1", "parte1"));
  });

  test("desfazer só sem pagamento; com parte fechada, oferece dividir de novo o que falta", () => {
    const { unmount } = render(<Fechamento pedido={dividida([parte(1), parte(2)])} aoAtualizar={vi.fn()} aoFechar={vi.fn()} pedirAutorizacao={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Desfazer a divisão" })).toBeTruthy();
    unmount();
    abrir(dividida([parte(1, { status: "CONCLUIDA" }), parte(2)]));
    expect(screen.queryByRole("button", { name: "Desfazer a divisão" })).toBeNull();
    expect(screen.getByRole("button", { name: "Dividir de novo o que falta" })).toBeTruthy();
  });
});

const CAMPO_VALOR = /^Valor \(R\$\)/;

describe("teclado na tela do pagamento", () => {
  test("conta inteira e parte da conta dividida: as teclas preenchem o valor, sem registrar sozinhas", () => {
    const { unmount } = render(<Fechamento pedido={conta()} aoAtualizar={vi.fn()} aoFechar={vi.fn()} pedirAutorizacao={vi.fn()} />);
    const teclado = () => screen.getByRole("group", { name: "Teclado: valor do pagamento" });
    for (const t of ["7", "0", ",", "5"]) fireEvent.click(within(teclado()).getByRole("button", { name: t }));
    expect(screen.getByLabelText(CAMPO_VALOR)).toHaveValue("70,5");
    expect(screen.getByRole("button", { name: /^Registrar .* de R\$\s70,50$/ })).toBeInTheDocument();
    fireEvent.click(within(teclado()).getByRole("button", { name: "Apagar o último" }));
    expect(screen.getByLabelText(CAMPO_VALOR)).toHaveValue("70,");
    fireEvent.click(within(teclado()).getByRole("button", { name: "Limpar" }));
    expect(screen.getByLabelText(CAMPO_VALOR)).toHaveValue("");
    expect(pdv.pagar).not.toHaveBeenCalled();
    unmount();
    abrir(dividida([parte(1), parte(2)]));
    const daParte = screen.getAllByRole("group", { name: "Teclado: valor do pagamento" })[0];
    fireEvent.click(within(daParte).getByRole("button", { name: "9" }));
    expect(screen.getAllByLabelText(CAMPO_VALOR)[0]).toHaveValue("9");
    expect(pdv.pagar).not.toHaveBeenCalled();
  });
});

describe("abrir mesa", () => {
  test("um toque abre a mesa; depois de uma falha, tocar de novo reenvia o mesmo clientId", async () => {
    vi.mocked(pdv.mapa).mockResolvedValue({ mesas: [{ id: "m2", numero: 2, nome: null, capacidade: null, status: "LIVRE", comandas: [] }], avulsas: [] });
    vi.mocked(pdv.abrirComanda).mockRejectedValueOnce(new Error("Sem conexão com o servidor.")).mockResolvedValueOnce(conta({ id: "p9" }));
    const aoAbrirConta = vi.fn();
    render(<MapaDeMesas sessaoId="s1" podeVender aoAbrirConta={aoAbrirConta} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Ver mesas/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Mesa 2: Livre" }));
    await screen.findByText("Sem conexão com o servidor.");
    fireEvent.click(screen.getByRole("button", { name: "Mesa 2: Livre" }));
    await waitFor(() => expect(aoAbrirConta).toHaveBeenCalledWith("p9"));
    const [primeira, segunda] = vi.mocked(pdv.abrirComanda).mock.calls.map(([dados]) => dados);
    expect(primeira).toMatchObject({ mesaId: "m2", sessaoId: "s1" });
    expect(primeira).not.toHaveProperty("pessoas");
    expect(segunda.clientId).toBe(primeira.clientId);
  });
});
