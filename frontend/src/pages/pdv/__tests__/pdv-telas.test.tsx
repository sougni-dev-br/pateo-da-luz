import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { pdv, type ModificadorDoCatalogo, type Pedido, type ProdutoDoCatalogo } from "../../../api/pdv";
import { ObservacaoExpansivel } from "../../../design-system";
import { valorParaEnvio } from "../CadastrosDoPdv";
import { buscarProdutos, Catalogo } from "../Catalogo";
import { descontoPrevisto, somenteDigitos } from "../DialogosDaConta";
import { pagamentoDaParte, partesPorItem, previaDoPagamento } from "../Fechamento";
import { acaoDaTecla, teclaDeDialogo } from "../Lancamento";
import { PinDeSupervisor, type PedidoDeAutorizacao } from "../PinDeSupervisor";
import { valorDaLinha } from "../Rascunho";
import { diferencaDaContagem } from "../TurnoDoCaixa";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: { supervisores: vi.fn(async () => [{ id: "sup-1", nome: "Supervisor de teste" }]) },
}));

const produto = (p: Partial<ProdutoDoCatalogo>): ProdutoDoCatalogo => ({
  id: "p", codigo: "000", nome: "Produto", tipo: "UNITARIO", atalho: null, categoriaId: "c1", categoria: "Pratos", preco: "10.00", tabela: null, ...p,
});

describe("busca do catálogo", () => {
  const lista = [
    produto({ id: "1", codigo: "101", nome: "Filé à parmegiana", atalho: "fp" }),
    produto({ id: "2", codigo: "102", nome: "Parmegiana de berinjela" }),
    produto({ id: "3", codigo: "fp9", nome: "Suco de laranja" }),
  ];
  test("atalho exato vem primeiro, sem acento", () => {
    expect(buscarProdutos(lista, "FP").map((p) => p.id)[0]).toBe("1");
    expect(buscarProdutos(lista, "file").map((p) => p.id)).toEqual(["1"]);
  });
  test("começa com antes de contém", () => {
    expect(buscarProdutos(lista, "parm").map((p) => p.id)).toEqual(["2", "1"]);
  });
  test("termo vazio devolve tudo", () => {
    expect(buscarProdutos(lista, "  ")).toHaveLength(3);
  });
});

describe("prévia do rascunho", () => {
  const mods: ModificadorDoCatalogo[] = [{ id: "m1", produtoId: "1", categoriaId: null, descricao: "Borda", precoAdicional: "2.50" }];
  test("unidade × (preço + adicionais)", () => {
    expect(valorDaLinha({ chave: "a", clientId: "a", produto: produto({ id: "1", preco: "39.90" }), quantidade: 2, modificadorIds: ["m1"], observacao: "" }, mods)).toBe(8480);
  });
  test("por quilo arredonda meio para cima", () => {
    // 0,333 kg × R$ 59,90 = 19,9467 → 19,95
    expect(valorDaLinha({ chave: "a", clientId: "a", produto: produto({ tipo: "PESO", preco: "59.90" }), quantidade: 0.333, modificadorIds: [], observacao: "" }, [])).toBe(1995);
  });
});

describe("pagamento", () => {
  test("dividido, dinheiro acima da parte registra só a parte e devolve o troco dela", () => {
    // conta de 94,80 por 4: parte 23,70; cliente entrega 50,00
    expect(pagamentoDaParte("pessoas", "DINHEIRO", 5000, 2370)).toEqual({ registrar: 2370, trocoDaParte: 2630 });
    expect(pagamentoDaParte("itens", "DINHEIRO", 2000, 2370)).toEqual({ registrar: 2000, trocoDaParte: 0 });
    // valor livre e outras formas: sem troco por parte (o troco da conta segue a regra geral)
    expect(pagamentoDaParte("valor", "DINHEIRO", 5000, 9480)).toEqual({ registrar: 5000, trocoDaParte: 0 });
    expect(pagamentoDaParte("pessoas", "PIX_ESTATICO", 5000, 2370)).toEqual({ registrar: 5000, trocoDaParte: 0 });
  });

  test("troco só em dinheiro", () => {
    expect(previaDoPagamento(4250, "DINHEIRO", 5000)).toMatchObject({ troco: 750, restante: 0, erro: null });
    expect(previaDoPagamento(4250, "CREDITO", 5000).erro).toMatch(/Só dinheiro gera troco/);
    expect(previaDoPagamento(4250, "PIX_ESTATICO", 2000)).toMatchObject({ restante: 2250, troco: 0 });
  });
  test("divisão por item soma o total exato (rateio da taxa e do desconto)", () => {
    const pedido = {
      totais: { total: "110.01" },
      itens: [
        { id: "a", status: "ATIVO", valorBruto: "33.33" },
        { id: "b", status: "ATIVO", valorBruto: "66.67" },
        { id: "c", status: "CANCELADO", valorBruto: "10.00" },
      ],
    } as unknown as Pedido;
    const partes = partesPorItem(pedido);
    expect([...partes.keys()]).toEqual(["a", "b"]);
    expect([...partes.values()].reduce((s, v) => s + v, 0)).toBe(11001);
  });
});

describe("desconto e documento", () => {
  test("percentual sobre o subtotal, limitado ao subtotal", () => {
    expect(descontoPrevisto(10000, "PERCENTUAL", "10")).toBe(1000);
    expect(descontoPrevisto(10000, "PERCENTUAL", "12,5")).toBe(1250);
    expect(descontoPrevisto(10000, "VALOR", "150,00")).toBe(10000);
    expect(descontoPrevisto(10000, "VALOR", "abc")).toBeNaN();
  });
  test("CPF/CNPJ vira só dígitos", () => {
    expect(somenteDigitos("123.456.789-09")).toBe("12345678909");
  });
});

describe("turno e cadastros", () => {
  test("diferença da contagem ao vivo", () => {
    expect(diferencaDaContagem("202.50", "200,00")).toBe(-250);
    expect(diferencaDaContagem("202.50", "")).toBeNull();
    expect(diferencaDaContagem("202.50", "x")).toBeNull();
  });
  test("valor para envio em texto com 2 casas", () => {
    expect(valorParaEnvio("39,9")).toBe("39.90");
    expect(valorParaEnvio("-1")).toBeNull();
    expect(valorParaEnvio("abc")).toBeNull();
  });
});

describe("atalhos de teclado", () => {
  test("tecla vinda de diálogo, aberto ou recém-fechado, não aciona atalho da conta", () => {
    const dialogo = document.createElement("div");
    dialogo.setAttribute("role", "dialog");
    const botao = document.createElement("button");
    dialogo.append(botao);
    document.body.append(dialogo);
    expect(teclaDeDialogo(botao)).toBe(true);
    dialogo.remove();
    expect(teclaDeDialogo(botao)).toBe(true);
    const busca = document.createElement("input");
    document.body.append(busca);
    expect(teclaDeDialogo(busca)).toBe(false);
    expect(teclaDeDialogo(window)).toBe(false);
    busca.remove();
  });

  const tecla = (key: string, extra: Partial<KeyboardEvent> = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, ...extra });
  test("F2 e F4 valem até dentro de campo", () => {
    expect(acaoDaTecla(tecla("F2"), true)).toBe("pre-conta");
    expect(acaoDaTecla(tecla("F4"), true)).toBe("pagar");
  });
  test("/ + − Enter Esc só fora de campo", () => {
    expect(acaoDaTecla(tecla("/"), false)).toBe("buscar");
    expect(acaoDaTecla(tecla("+"), false)).toBe("mais");
    expect(acaoDaTecla(tecla("-"), false)).toBe("menos");
    expect(acaoDaTecla(tecla("Enter"), false)).toBe("lancar");
    expect(acaoDaTecla(tecla("Escape"), false)).toBe("voltar");
    expect(acaoDaTecla(tecla("/"), true)).toBeNull();
  });
  test("com Ctrl não faz nada", () => {
    expect(acaoDaTecla(tecla("F2", { ctrlKey: true }), false)).toBeNull();
  });
});

describe("Enter na busca do catálogo", () => {
  const dados = { produtos: [produto({ id: "1", nome: "Prato executivo", atalho: "pe" })], modificadores: [] } as never;
  test("com termo escolhe o primeiro resultado; vazio lança o rascunho", () => {
    const aoEscolher = vi.fn();
    const aoEnterVazio = vi.fn();
    render(<Catalogo catalogo={dados} erro={null} desabilitado={false} aoEscolher={aoEscolher} aoEnterVazio={aoEnterVazio} />);
    const busca = screen.getByRole("textbox", { name: /buscar produto/i });
    fireEvent.change(busca, { target: { value: "pe" } });
    fireEvent.keyDown(busca, { key: "Enter" });
    expect(aoEscolher).toHaveBeenCalledTimes(1);
    expect(aoEnterVazio).not.toHaveBeenCalled();
    fireEvent.keyDown(busca, { key: "Enter" });
    expect(aoEnterVazio).toHaveBeenCalledTimes(1);
  });
});

describe("observação pelo +", () => {
  function Campo() {
    const [v, setV] = useState("");
    return <><ObservacaoExpansivel value={v} onChange={setV} /><output data-testid="valor">{v}</output></>;
  }
  test("abre no +, digita e o X limpa", () => {
    render(<Campo />);
    fireEvent.click(screen.getByRole("button", { name: /observação/i }));
    const campo = screen.getByRole("textbox");
    fireEvent.change(campo, { target: { value: "sem sal" } });
    expect(screen.getByTestId("valor").textContent).toBe("sem sal");
    fireEvent.click(screen.getByRole("button", { name: /limpar|remover|fechar/i }));
    expect(screen.getByTestId("valor").textContent).toBe("");
  });
});

describe("PIN do supervisor", () => {
  afterEach(() => vi.clearAllMocks());

  test("só envia com 6 dígitos, apaga o PIN ao errar e mostra o erro", async () => {
    const executar = vi.fn<PedidoDeAutorizacao["executar"]>(async () => "PIN incorreto.");
    render(<PinDeSupervisor pedido={{ titulo: "Cancelar item", resumo: "1x Prato", executar }} aoFechar={() => {}} />);
    await screen.findByRole("combobox");
    const autorizar = screen.getByRole("button", { name: /autorizar/i });
    for (const d of "12345") fireEvent.click(screen.getByRole("button", { name: d }));
    expect(autorizar).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "6" }));
    expect(autorizar).toBeEnabled();
    await act(async () => { fireEvent.click(autorizar); });
    expect(executar).toHaveBeenCalledWith({ supervisorId: "sup-1", pin: "123456" }, "");
    expect(await screen.findByText("PIN incorreto.")).toBeTruthy();
    expect(screen.getByRole("status", { name: /^0 de 6/ })).toBeTruthy();
  });

  test("com um supervisor só, o foco vai ao visor e o teclado físico digita e confirma", async () => {
    const executar = vi.fn<PedidoDeAutorizacao["executar"]>(async () => null);
    render(<PinDeSupervisor pedido={{ titulo: "Desconto", resumo: "10%", executar }} aoFechar={() => {}} />);
    const visor = await screen.findByRole("status", { name: /^0 de 6/ });
    await waitFor(() => expect(document.activeElement).toBe(visor));
    for (const d of "135790") fireEvent.keyDown(document.activeElement!, { key: d });
    await act(async () => { fireEvent.keyDown(document.activeElement!, { key: "Enter" }); });
    expect(executar).toHaveBeenCalledWith({ supervisorId: "sup-1", pin: "135790" }, "");
  });

  test("sem outro supervisor (quem opera não se autoriza), avisa e não oferece autorizar", async () => {
    vi.mocked(pdv.supervisores).mockResolvedValueOnce([]);
    const executar = vi.fn<PedidoDeAutorizacao["executar"]>(async () => null);
    render(<PinDeSupervisor pedido={{ titulo: "Desconto", resumo: "10%", executar }} aoFechar={() => {}} />);
    expect(await screen.findByText(/quem está operando não autoriza a própria ação/i)).toBeTruthy();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("button", { name: /autorizar/i })).toBeNull();
    expect(screen.queryByRole("button", { name: "1" })).toBeNull();
    expect(executar).not.toHaveBeenCalled();
  });

  test("com motivo obrigatório, não autoriza sem motivo", async () => {
    const executar = vi.fn<PedidoDeAutorizacao["executar"]>(async () => null);
    const aoFechar = vi.fn();
    render(<PinDeSupervisor pedido={{ titulo: "Estornar", resumo: "Pix", pedeMotivo: true, executar }} aoFechar={aoFechar} />);
    await screen.findByRole("combobox");
    for (const d of "246810") fireEvent.click(screen.getByRole("button", { name: d }));
    expect(screen.getByRole("button", { name: /autorizar/i })).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText(/cliente desistiu/i), { target: { value: "cobrança em dobro" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /autorizar/i })); });
    await waitFor(() => expect(aoFechar).toHaveBeenCalled());
    expect(executar.mock.calls[0][1]).toBe("cobrança em dobro");
  });
});
