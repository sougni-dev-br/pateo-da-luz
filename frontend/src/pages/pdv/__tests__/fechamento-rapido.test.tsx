// Lote 5: pagar rápido (atalhos de cédula, aviso suave de valor alto, desfazer com texto, troco no sucesso).
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { pdv, type Pedido } from "../../../api/pdv";
import { Fechamento, valorAlto } from "../Fechamento";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: { pagar: vi.fn(), estornar: vi.fn() },
}));

const conta = (extra: Partial<Pedido> = {}) => ({
  id: "p1", status: "ABERTO", nota: null, comanda: { pessoas: 1 }, itens: [], pagamentos: [], trocoValor: "0.00",
  totais: { subtotal: "200.00", taxaServico: "20.00", desconto: "10.00", acrescimo: "0.00", total: "210.00" },
  situacao: { pago: "0.00", restante: "210.00", troco: "0.00" },
  ...extra,
}) as unknown as Pedido;

const abrir = (pedido = conta(), pedirAutorizacao = vi.fn()) =>
  render(<Fechamento pedido={pedido} aoAtualizar={vi.fn()} aoFechar={vi.fn()} pedirAutorizacao={pedirAutorizacao} />);
const valor = () => screen.getByLabelText(/Valor \(R\$\)/) as HTMLInputElement;

beforeEach(() => { vi.mocked(pdv.pagar).mockReset().mockResolvedValue(conta()); });

describe("valorAlto", () => {
  test("avisa só acima de 3 vezes a referência", () => {
    expect(valorAlto(63000, 21000)).toBe(false);
    expect(valorAlto(63001, 21000)).toBe(true);
    expect(valorAlto(Number.NaN, 21000)).toBe(false);
    expect(valorAlto(5000, 0)).toBe(false);
  });
});

describe("fechamento rápido", () => {
  test("mostra o consumo, o serviço e o desconto que formam o total", () => {
    abrir();
    expect(screen.getByText(/Consumo R\$\s200,00 · serviço R\$\s20,00 · desconto −R\$\s10,00/)).toBeInTheDocument();
  });

  test("atalho de cédula só preenche o campo; Exato limpa e volta ao valor da conta", () => {
    abrir();
    fireEvent.click(screen.getByRole("button", { name: "R$ 100" }));
    expect(valor().value).toBe("100");
    fireEvent.click(screen.getByRole("button", { name: "Exato" }));
    expect(valor().value).toBe("");
    expect(pdv.pagar).not.toHaveBeenCalled();
  });

  test("cédula de R$ 200 numa conta de R$ 210 não dá troco e não registra sozinha", () => {
    abrir();
    fireEvent.click(screen.getByRole("button", { name: "R$ 200" }));
    expect(screen.queryByText(/Troco:/)).toBeNull();
  });

  test("cédula maior que a conta mostra o troco em destaque", () => {
    abrir(conta({ situacao: { pago: "0.00", restante: "35.00", troco: "0.00" } }));
    fireEvent.click(screen.getByRole("button", { name: "R$ 50" }));
    expect(screen.getByText(/Troco:/).closest("p")).toHaveTextContent(/R\$\s15,00/);
  });

  test("valor alto avisa mas não trava: o registro segue habilitado e funciona", async () => {
    abrir();
    fireEvent.change(valor(), { target: { value: "2100" } });
    expect(screen.getByText(/Valor alto/)).toBeInTheDocument();
    const registrar = screen.getByRole("button", { name: /^Registrar/ });
    expect(registrar).toBeEnabled();
    fireEvent.click(registrar);
    await waitFor(() => expect(pdv.pagar).toHaveBeenCalledTimes(1));
  });

  test("valor normal ou cartão não mostram o aviso; atalhos de cédula só no dinheiro", () => {
    abrir();
    fireEvent.change(valor(), { target: { value: "300" } });
    expect(screen.queryByText(/Valor alto/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Crédito/ }));
    expect(screen.queryByRole("group", { name: "Valores rápidos" })).toBeNull();
  });

  test("bandeira e maquininha ficam recolhidas, mas o cartão registra com o valor exato", async () => {
    abrir();
    fireEvent.click(screen.getByRole("button", { name: /Crédito/ }));
    expect(screen.getByText(/Bandeira e maquininha/).closest("details")).not.toHaveAttribute("open");
    fireEvent.click(screen.getByRole("button", { name: /^Registrar/ }));
    await waitFor(() => expect(pdv.pagar).toHaveBeenCalled());
    expect(vi.mocked(pdv.pagar).mock.calls[0][1]).toMatchObject({ forma: "CREDITO", valor: "210.00" });
  });

  test("Desfazer tem texto e continua pedindo a autorização do estorno", () => {
    const pedirAutorizacao = vi.fn();
    abrir(conta({ pagamentos: [{ id: "g1", forma: "PIX_ESTATICO", valor: "10.00", status: "APROVADO", pagadorRotulo: null, bandeira: null, lancadoEm: "" }] as never }), pedirAutorizacao);
    fireEvent.click(screen.getByRole("button", { name: /Estornar Pix/ }));
    expect(screen.getByText("Desfazer")).toBeInTheDocument();
    expect(pedirAutorizacao).toHaveBeenCalledWith(expect.objectContaining({ titulo: "Estornar pagamento", pedeMotivo: true }));
  });

  test("conta fechada com troco: troco e Imprimir cupom em destaque", () => {
    const nota = { id: "n1", estado: "AUTORIZADA", modelo: 65, serie: 1, numero: 7, chave: "x", ambiente: "HOMOLOGACAO", cStat: null, xMotivo: null, protocolo: null, autorizadaEm: null, tentativas: 1 };
    abrir(conta({ status: "FECHADO", nota, trocoValor: "12.50", situacao: { pago: "210.00", restante: "0.00", troco: "12.50" } } as never));
    expect(screen.getByText("Troco a devolver").closest("p")).toHaveTextContent(/R\$\s12,50/);
    expect(screen.getByRole("button", { name: /Imprimir cupom fiscal/ })).toBeInTheDocument();
  });
});
