import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";

const sessao = vi.hoisted(() => ({ user: { id: "u1", role: "GESTAO_COMPLETA", modulePermissions: {} as Record<string, unknown> } }));
vi.mock("../../../context/SessionContext", () => ({ useSession: () => sessao }));
vi.mock("../../../api/reservations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/reservations")>()),
  getOpcoesDeReserva: vi.fn(), getReserva: vi.fn(), salvarConsumo: vi.fn(), buscarPratos: vi.fn(), mudarStatus: vi.fn(),
}));

import { ApiError } from "../../../api/client";
import { buscarPratos, getOpcoesDeReserva, getReserva, mudarStatus, salvarConsumo } from "../../../api/reservations";
import { consumo, ficha, opcoes } from "./fixtures";
import { abrirDetalhe, esperarFicha, tudo } from "./montarDetalhe";

const sinal = { amount: 50, date: "2026-12-01", paymentMethodId: "f1", methodLabel: "PIX", notes: null };
const chegou = (o: Parameters<typeof ficha>[0] = {}) =>
  ficha({ status: "CHEGOU", actualPeople: 4, deposit: sinal, nextStatuses: ["CONCLUIDA"], consumption: consumo({ deposit: 50, difference: -50 }), ...o });
const area = () => screen.getByRole("region", { name: "Consumo e pagamento" });
const totais = () => within(area()).getByRole("group", { name: "Totais da mesa" });
const digitar = (rotulo: string, value: string) => fireEvent.change(screen.getByLabelText(rotulo), { target: { value } });
const botao = (name: string | RegExp) => screen.getByRole("button", { name });
const abrirLeitura = async () => { abrirDetalhe(); await esperarFicha(); await screen.findByRole("group", { name: "Totais da mesa" }); };
/** O editor só aparece depois das formas de pagamento. */
const abrir = async () => { abrirDetalhe(); await esperarFicha(); await screen.findByRole("button", { name: "Salvar consumo" }); };
const itemAvulso = (descricao: string, centavos: string) => {
  fireEvent.click(botao("Item avulso"));
  digitar("Descrição do item 1", descricao);
  digitar("Preço unitário do item 1 (R$)", centavos);
};

beforeEach(() => {
  vi.clearAllMocks();
  sessao.user.modulePermissions = { reservations: tudo };
  vi.mocked(getOpcoesDeReserva).mockResolvedValue(opcoes());
  vi.mocked(getReserva).mockResolvedValue(chegou());
  vi.mocked(buscarPratos).mockResolvedValue({ items: [{ id: "d1", name: "Prato de teste", price: 42.5 }, { id: "d2", name: "Prato sem preço", price: null }] });
});

describe("Consumo da mesa", () => {
  test("antes da chegada só explica quando o consumo é lançado", async () => {
    vi.mocked(getReserva).mockResolvedValue(ficha());
    abrirDetalhe();
    await esperarFicha();
    expect(area()).toHaveTextContent("O consumo é lançado depois que o cliente chega.");
    expect(screen.queryByRole("button", { name: "Item avulso" })).not.toBeInTheDocument();
  });

  test("busca o prato, soma, desconta o sinal e salva", async () => {
    vi.mocked(salvarConsumo).mockResolvedValue(chegou({
      updatedAt: "2026-12-04T16:00:00.000Z",
      consumption: consumo({
        items: [{ dishId: "d1", description: "Prato de teste", quantity: 2, unitPrice: 42.5, subtotal: 85 }],
        payments: [{ paymentMethodId: "f2", methodLabel: "Dinheiro", amount: 35 }], total: 85, deposit: 50, paidTotal: 35, difference: 0, perPerson: 21.25,
      }),
    }));
    await abrir();
    expect(botao("Salvar consumo")).toBeDisabled();
    digitar("Buscar prato", "pra");
    fireEvent.click(await screen.findByRole("button", { name: /^Prato de teste/ }));
    expect(buscarPratos).toHaveBeenCalledWith("pra", expect.anything());
    expect(screen.getByLabelText("Preço unitário do item 1 (R$)")).toHaveValue("42,50");
    digitar("Quantidade do item 1", "2");
    expect(totais()).toHaveTextContent(/Total consumido\s*R\$\s*85,00/);
    expect(totais()).toHaveTextContent(/Sinal pago\s*–\s*R\$\s*50,00/);
    expect(totais()).toHaveTextContent(/Falta receber\s*R\$\s*35,00/);
    expect(totais()).toHaveTextContent(/Por pessoa\s*R\$\s*21,25/);
    fireEvent.click(botao("Adicionar pagamento"));
    // O pagamento novo já vem com o que falta, sem somar o sinal de novo.
    expect(screen.getByLabelText("Valor do pagamento 1 (R$)")).toHaveValue("35,00");
    digitar("Forma do pagamento 1", "f2");
    digitar("Número da venda no PDV (opcional)", "PDV-1");
    fireEvent.click(botao("Salvar consumo"));
    await waitFor(() => expect(salvarConsumo).toHaveBeenCalledWith("r1", {
      updatedAt: "2026-12-01T13:00:00.000Z", pdvSaleRef: "PDV-1",
      items: [{ dishId: "d1", description: "Prato de teste", quantity: 2, unitPrice: 42.5 }],
      payments: [{ paymentMethodId: "f2", methodLabel: null, amount: 35 }],
    }));
    expect(await screen.findByText("Consumo salvo.")).toBeInTheDocument();
    expect(botao("Salvar consumo")).toBeDisabled();
  });

  test("item avulso exige descrição; remover tira da conta", async () => {
    await abrir();
    fireEvent.click(botao("Item avulso"));
    fireEvent.click(botao("Salvar consumo"));
    expect(screen.getByRole("alert")).toHaveTextContent("Item 1: informe a descrição.");
    expect(salvarConsumo).not.toHaveBeenCalled();
    digitar("Descrição do item 1", "Taxa de rolha");
    digitar("Preço unitário do item 1 (R$)", "3000");
    expect(totais()).toHaveTextContent(/Recebido a mais\s*R\$\s*20,00/);
    fireEvent.click(botao("Remover item 1"));
    expect(screen.queryByLabelText("Descrição do item 1")).not.toBeInTheDocument();
  });

  test("com alteração pendente, a situação não muda antes de salvar", async () => {
    await abrir();
    expect(botao("Concluir")).toBeEnabled();
    fireEvent.click(botao("Item avulso"));
    expect(botao("Concluir")).toBeDisabled();
    expect(screen.getByRole("region", { name: "Situação" })).toHaveTextContent("Salve ou descarte as alterações");
    fireEvent.click(botao("Descartar alterações"));
    expect(botao("Concluir")).toBeEnabled();
  });

  test("tela desatualizada oferece carregar a versão atual", async () => {
    vi.mocked(salvarConsumo).mockRejectedValue(new ApiError("A reserva mudou enquanto você editava.", 409, { stale: true }));
    await abrir();
    itemAvulso("Item", "100");
    fireEvent.click(botao("Salvar consumo"));
    expect(await screen.findByRole("alert")).toHaveTextContent("A reserva mudou");
    // O que foi digitado continua na tela até o operador decidir.
    expect(screen.getByLabelText("Descrição do item 1")).toHaveValue("Item");
    vi.mocked(getReserva).mockResolvedValue(chegou({ updatedAt: "2026-12-04T17:00:00.000Z" }));
    await act(async () => { fireEvent.click(botao("Carregar a versão atual")); });
    await waitFor(() => expect(screen.queryByLabelText("Descrição do item 1")).not.toBeInTheDocument());
  });

  test("enquanto salva, nada mais pode ser digitado", async () => {
    vi.mocked(salvarConsumo).mockReturnValue(new Promise(() => undefined));
    await abrir();
    itemAvulso("Item", "100");
    fireEvent.click(botao("Salvar consumo"));
    expect(botao("Item avulso")).toBeDisabled();
    expect(screen.getByLabelText("Descrição do item 1")).toBeDisabled();
  });

  test("enquanto a situação é gravada, o consumo fica travado", async () => {
    vi.mocked(mudarStatus).mockReturnValue(new Promise(() => undefined));
    await abrir();
    fireEvent.click(botao("Concluir"));
    expect(botao("Item avulso")).toBeDisabled();
  });

  test("sem as formas de pagamento, o que já foi lançado continua visível", async () => {
    vi.mocked(getOpcoesDeReserva).mockRejectedValue(new ApiError("Falhou.", 500));
    vi.mocked(getReserva).mockResolvedValue(chegou({
      consumption: consumo({ items: [{ dishId: null, description: "Prato de teste", quantity: 1, unitPrice: 40, subtotal: 40 }], total: 40, difference: 40 }),
    }));
    await abrirLeitura();
    expect(within(area()).getByRole("table", { name: "Itens consumidos" })).toHaveTextContent("Prato de teste");
  });

  test("quem só vê enxerga o consumo, sem campos", async () => {
    sessao.user.modulePermissions = { reservations: { ...tudo, edit: false } };
    vi.mocked(getReserva).mockResolvedValue(chegou({
      consumption: consumo({
        items: [{ dishId: null, description: "Prato de teste", quantity: 2, unitPrice: 40, subtotal: 80 }],
        payments: [{ paymentMethodId: "f1", methodLabel: "PIX", amount: 30 }], total: 80, deposit: 50, paidTotal: 30, difference: 0, perPerson: 20, pdvSaleRef: "PDV-7",
      }),
    }));
    await abrirLeitura();
    expect(within(area()).getByRole("table", { name: "Itens consumidos" })).toHaveTextContent("Prato de teste");
    expect(area()).toHaveTextContent("PIX");
    expect(area()).toHaveTextContent("PDV-7");
    expect(totais()).toHaveTextContent(/Falta receber\s*R\$\s*0,00/);
    expect(within(area()).queryByRole("textbox")).not.toBeInTheDocument();
  });
});
