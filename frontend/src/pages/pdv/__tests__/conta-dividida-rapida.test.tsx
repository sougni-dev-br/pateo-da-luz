// Lote 6: conta dividida com os mesmos atalhos do fechamento (cédulas, aviso de valor alto, desfazer, troco no sucesso).
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { pdv, type NotaDaConta, type ParteDaConta, type Pedido } from "../../../api/pdv";
import { Fechamento } from "../Fechamento";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: { pagar: vi.fn(), consumidorDaParte: vi.fn(), danfeDaParte: vi.fn() },
}));

const nota: NotaDaConta = { id: "n1", estado: "AUTORIZADA", modelo: 65, serie: 1, numero: 9, chave: "3".repeat(44), ambiente: "HOMOLOGACAO", cStat: 100, xMotivo: null, protocolo: "1", autorizadaEm: null, tentativas: 1 };
const parte = (ordem: number, extra: Partial<ParteDaConta> = {}): ParteDaConta => ({
  id: `parte${ordem}`, ordem, status: "ABERTA", total: "50.00", taxaServico: "4.55",
  situacao: { pago: "0.00", restante: "50.00", troco: "0.00" }, trocoValor: "0.00",
  consumidorFinal: null, consumidorTipo: null, concluidaEm: null, itens: [], nota: null, ...extra,
});
const dividida = (partes: ParteDaConta[], pagamentos: unknown[] = []) => ({
  id: "p1", status: "DIVIDIDA", nota: null, comanda: { pessoas: 2 }, itens: [], pagamentos,
  totais: { subtotal: "100.00", taxaServico: "10.00", desconto: "0.00", acrescimo: "0.00", total: "100.00" },
  situacao: { pago: "0.00", restante: "100.00", troco: "0.00" },
  divisao: { pessoas: partes.length, concluidas: partes.filter((p) => p.status === "CONCLUIDA").length, partes },
}) as unknown as Pedido;
const abrir = (pedido: Pedido, pedirAutorizacao = vi.fn()) =>
  render(<Fechamento pedido={pedido} aoAtualizar={vi.fn()} aoFechar={vi.fn()} pedirAutorizacao={pedirAutorizacao} />);
const valor = () => screen.getByLabelText(/Valor \(R\$\)/) as HTMLInputElement;

beforeEach(() => { vi.mocked(pdv.pagar).mockReset().mockResolvedValue(dividida([parte(1), parte(2)])); });

describe("conta dividida rápida", () => {
  test("cédula rápida só preenche o campo e o troco da parte aparece em destaque", () => {
    abrir(dividida([parte(1), parte(2)]));
    fireEvent.click(screen.getByRole("button", { name: "R$ 100" }));
    expect(valor().value).toBe("100");
    expect(screen.getByText(/Troco:/).closest("p")).toHaveTextContent(/R\$\s50,00/);
    expect(pdv.pagar).not.toHaveBeenCalled();
  });

  test("valor alto avisa, não trava e registra a parte com o valor digitado", async () => {
    abrir(dividida([parte(1), parte(2)]));
    fireEvent.change(valor(), { target: { value: "500" } });
    expect(screen.getByText(/Valor alto/)).toBeInTheDocument();
    const registrar = screen.getByRole("button", { name: /^Registrar/ });
    expect(registrar).toBeEnabled();
    fireEvent.click(registrar);
    await waitFor(() => expect(pdv.pagar).toHaveBeenCalledTimes(1));
    expect(vi.mocked(pdv.pagar).mock.calls[0][1]).toMatchObject({ parteId: "parte1", forma: "DINHEIRO", valor: "500.00" });
  });

  test("cartão não mostra cédulas e já vem com o valor exato da parte", async () => {
    abrir(dividida([parte(1), parte(2)]));
    fireEvent.click(screen.getByRole("button", { name: /Crédito/ }));
    expect(screen.queryByRole("group", { name: "Valores rápidos" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Registrar/ }));
    await waitFor(() => expect(pdv.pagar).toHaveBeenCalled());
    expect(vi.mocked(pdv.pagar).mock.calls[0][1]).toMatchObject({ forma: "CREDITO", valor: "50.00", parteId: "parte1" });
  });

  test("CPF/CNPJ fica recolhido, mas o campo continua acessível", () => {
    abrir(dividida([parte(1), parte(2)]));
    expect(screen.getByText(/CPF\/CNPJ na nota/).closest("details")).not.toHaveAttribute("open");
    expect(screen.getByLabelText(/CPF ou CNPJ na nota/)).toBeInTheDocument();
  });

  test("Desfazer tem texto e pede a autorização do estorno", () => {
    const pedirAutorizacao = vi.fn();
    const pg = { id: "g1", forma: "PIX_ESTATICO", valor: "20.00", status: "APROVADO", parteId: "parte1" };
    abrir(dividida([parte(1, { situacao: { pago: "20.00", restante: "30.00", troco: "0.00" } }), parte(2)], [pg]), pedirAutorizacao);
    fireEvent.click(screen.getByRole("button", { name: /Estornar Pix/ }));
    expect(screen.getByText("Desfazer")).toBeInTheDocument();
    expect(pedirAutorizacao).toHaveBeenCalledWith(expect.objectContaining({ titulo: "Estornar pagamento", pedeMotivo: true }));
  });

  test("parte fechada com troco: troco e Imprimir cupom em destaque", () => {
    abrir(dividida([parte(1, { status: "CONCLUIDA", nota, trocoValor: "7.50" }), parte(2)]));
    fireEvent.click(screen.getByRole("button", { name: /Pessoa 1/ }));
    expect(screen.getByText("Troco a devolver").closest("p")).toHaveTextContent(/R\$\s7,50/);
    expect(screen.getByRole("button", { name: /Imprimir cupom fiscal/ })).toBeInTheDocument();
  });
});
