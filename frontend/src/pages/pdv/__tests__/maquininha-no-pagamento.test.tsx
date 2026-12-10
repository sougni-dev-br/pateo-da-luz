// PR 3 dos relatórios: no cartão e no vale o caixa diz em qual aparelho passou e, se quiser, NSU e autorização.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { pdv, type Pedido } from "../../../api/pdv";
import { pdvFiscal } from "../../../api/pdvFiscal";
import { Fechamento } from "../Fechamento";
import { Maquininhas } from "../fiscal/Maquininhas";

vi.mock("../../../api/pdvFiscal", async (original) => ({
  ...(await original<typeof import("../../../api/pdvFiscal")>()),
  pdvFiscal: { salvarMaquininha: vi.fn(async () => ({})) },
}));
vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: { pagar: vi.fn() },
}));

const conta = {
  id: "p1", status: "ABERTO", nota: null, comanda: { pessoas: 1 }, itens: [], pagamentos: [],
  totais: { subtotal: "25.00", taxaServico: "0.00", desconto: "0.00", acrescimo: "0.00", total: "25.00" },
  situacao: { pago: "0.00", restante: "25.00", troco: "0.00" },
} as unknown as Pedido;

const SALAO = { id: "m1", nome: "Salão" };
const BALCAO = { id: "m2", nome: "Balcão" };

const abrir = (maquininhas = [SALAO, BALCAO]) =>
  render(<Fechamento pedido={conta} maquininhas={maquininhas} aoAtualizar={vi.fn()} aoFechar={vi.fn()} pedirAutorizacao={vi.fn()} />);
const botao = (name: string | RegExp) => screen.getByRole("button", { name });
const aparelhos = () => screen.queryByRole("group", { name: "Em qual maquininha?" });
const escolher = (nome: string) => fireEvent.click(within(aparelhos()!).getByRole("button", { name: nome }));
const registrar = () => fireEvent.click(botao(/^Registrar/));
const enviado = () => vi.mocked(pdv.pagar).mock.calls[0][1];

beforeEach(() => {
  vi.mocked(pdv.pagar).mockReset().mockResolvedValue(conta);
});

describe("maquininha no pagamento", () => {
  test("em dinheiro não há aparelho, NSU nem autorização", async () => {
    abrir();
    expect(aparelhos()).toBeNull();
    expect(screen.queryByLabelText("NSU (opcional)")).toBeNull();
    registrar();
    await waitFor(() => expect(pdv.pagar).toHaveBeenCalled());
    expect(enviado()).not.toHaveProperty("maquininhaId");
  });

  test("com dois aparelhos, o cartão não registra sem dizer em qual passou", async () => {
    abrir();
    fireEvent.click(botao("Crédito"));
    registrar();
    expect(await screen.findByText(/Escolha em qual maquininha/)).toBeTruthy();
    expect(pdv.pagar).not.toHaveBeenCalled();
  });

  test("manda o aparelho escolhido, o NSU e a autorização", async () => {
    abrir();
    fireEvent.click(botao("Débito"));
    escolher("Balcão");
    fireEvent.change(screen.getByLabelText("NSU (opcional)"), { target: { value: " 000123 " } });
    fireEvent.change(screen.getByLabelText("Autorização (opcional)"), { target: { value: "A9F3" } });
    registrar();
    await waitFor(() => expect(pdv.pagar).toHaveBeenCalled());
    expect(enviado()).toMatchObject({ forma: "DEBITO", maquininhaId: "m2", nsu: "000123", autorizacao: "A9F3" });
  });

  test("o vale também passa no aparelho", async () => {
    abrir();
    fireEvent.click(botao(/refeição/i));
    escolher("Salão");
    registrar();
    await waitFor(() => expect(pdv.pagar).toHaveBeenCalled());
    expect(enviado()).toMatchObject({ forma: "VALE_REFEICAO", maquininhaId: "m1" });
  });

  test("depois de registrar, o próximo pagamento pergunta de novo", async () => {
    abrir();
    fireEvent.click(botao("Crédito"));
    escolher("Salão");
    fireEvent.change(screen.getByLabelText("NSU (opcional)"), { target: { value: "1" } });
    registrar();
    await waitFor(() => expect((screen.getByLabelText("NSU (opcional)") as HTMLInputElement).value).toBe(""));
    expect(within(aparelhos()!).getByRole("button", { name: "Salão" }).getAttribute("aria-pressed")).toBe("false");
  });

  test("com um aparelho só não pergunta: o servidor assume", async () => {
    abrir([SALAO]);
    fireEvent.click(botao("Crédito"));
    expect(aparelhos()).toBeNull();
    registrar();
    await waitFor(() => expect(pdv.pagar).toHaveBeenCalled());
    expect(enviado().maquininhaId).toBeUndefined();
  });
});

describe("cadastro das maquininhas", () => {
  const credenciadoras = [{ id: "cr1", nome: "Adquirente Alfa", cnpj: "11222333000181", padrao: true, ativo: true }];

  test("sem credenciadora, pede para cadastrá-la antes", () => {
    render(<Maquininhas lista={[]} credenciadoras={[]} podeAdministrar aoSalvar={vi.fn()} />);
    expect(screen.getByText("Cadastre antes a credenciadora.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Nova maquininha" })).toBeNull();
  });

  test("avisa quando o aparelho está fora por causa da credenciadora desativada", () => {
    const lista = [{ id: "m1", nome: "Balcão", credenciadoraId: "cr1", ativo: true }];
    render(<Maquininhas lista={lista} credenciadoras={[{ ...credenciadoras[0], ativo: false }]} podeAdministrar aoSalvar={vi.fn()} />);
    expect(screen.getByText(/credenciadora inativa/)).toBeTruthy();
  });

  test("cadastra o aparelho com a credenciadora dele", async () => {
    const aoSalvar = vi.fn();
    render(<Maquininhas lista={[]} credenciadoras={credenciadoras} podeAdministrar aoSalvar={aoSalvar} />);
    fireEvent.click(botao("Nova maquininha"));
    fireEvent.change(screen.getByLabelText("Nome do aparelho"), { target: { value: "Salão" } });
    fireEvent.click(botao("Salvar"));
    await waitFor(() => expect(aoSalvar).toHaveBeenCalled());
    expect(pdvFiscal.salvarMaquininha).toHaveBeenCalledWith(null, { nome: "Salão", credenciadoraId: "cr1", ativo: true });
  });
});
