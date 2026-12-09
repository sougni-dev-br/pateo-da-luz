import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { pdv, type Mapa, type Pedido } from "../../../api/pdv";
import { MapaDeMesas } from "../MapaDeMesas";
import { TecladoNumerico, teclarNoTexto } from "../TecladoNumerico";

const aoVivo = vi.hoisted(() => ({ avisar: () => {} }));
vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: { mapa: vi.fn(), abrirComanda: vi.fn() },
  // O aviso ao vivo do servidor, na mão do teste.
  ouvirMudancas: (aoMudar: () => void) => { aoVivo.avisar = aoMudar; return () => {}; },
}));

afterEach(() => vi.clearAllMocks());

describe("teclarNoTexto", () => {
  test("número inteiro: só dígitos e até o máximo", () => {
    expect(teclarNoTexto("1", "2", { maximo: 3 })).toBe("12");
    expect(teclarNoTexto("100", "1", { maximo: 3 })).toBe("100");
    expect(teclarNoTexto("12", ",", { maximo: 3 })).toBe("12");
    expect(teclarNoTexto("0", "7")).toBe("7");
  });

  test("valor em reais: uma vírgula e no máximo 2 casas", () => {
    expect(teclarNoTexto("", ",", { decimal: true })).toBe("0,");
    expect(teclarNoTexto("50", ",", { decimal: true })).toBe("50,");
    expect(teclarNoTexto("50,", ",", { decimal: true })).toBe("50,");
    expect(teclarNoTexto("50,2", "5", { decimal: true })).toBe("50,25");
    expect(teclarNoTexto("50,25", "9", { decimal: true })).toBe("50,25");
  });

  test("ponto do teclado físico como decimal vira vírgula antes de acrescentar", () => {
    expect(teclarNoTexto("50.5", "0", { decimal: true })).toBe("50,50");
    expect(teclarNoTexto("50.5", ",", { decimal: true })).toBe("50,5");
    expect(teclarNoTexto("50.", "5", { decimal: true })).toBe("50,5");
    // Ponto com 3 casas é milhar ("1.234"): fica como está.
    expect(teclarNoTexto("1.234", ",", { decimal: true })).toBe("1.234,");
  });
});

describe("TecladoNumerico", () => {
  test("cada tecla chama a ação certa; sem OK quando não há confirmação", () => {
    const aoTeclar = vi.fn(), aoApagar = vi.fn(), aoLimpar = vi.fn();
    render(<TecladoNumerico rotulo="valor do pagamento" comVirgula aoTeclar={aoTeclar} aoApagar={aoApagar} aoLimpar={aoLimpar} />);
    const teclado = screen.getByRole("group", { name: "Teclado: valor do pagamento" });
    fireEvent.click(within(teclado).getByRole("button", { name: "7" }));
    fireEvent.click(within(teclado).getByRole("button", { name: "," }));
    fireEvent.click(within(teclado).getByRole("button", { name: "Apagar o último" }));
    fireEvent.click(within(teclado).getByRole("button", { name: "Limpar" }));
    expect(aoTeclar.mock.calls).toEqual([["7"], [","]]);
    expect(aoApagar).toHaveBeenCalledTimes(1);
    expect(aoLimpar).toHaveBeenCalledTimes(1);
    expect(within(teclado).queryByRole("button", { name: /OK/ })).toBeNull();
  });
});

const mapa = (): Mapa => ({
  mesas: [
    { id: "m1", numero: 1, nome: null, capacidade: null, status: "LIVRE", comandas: [] },
    { id: "m12", numero: 12, nome: null, capacidade: null, status: "OCUPADA", comandas: [
      { id: "c1", numero: 40, pedidoId: "p12", status: "OCUPADA", total: "31.84", itens: 2, pessoas: 2, abertaEm: new Date().toISOString(), divisao: null, aguardandoNota: false },
    ] },
  ],
  avulsas: [],
} as unknown as Mapa);

describe("mapa: mesa pelo número", () => {
  const teclado = () => screen.getByRole("group", { name: "Teclado: número da mesa" });
  const teclar = (...teclas: string[]) => teclas.forEach((t) => fireEvent.click(within(teclado()).getByRole("button", { name: t })));

  test("digitar 1, 2 e OK abre a conta da mesa 12", async () => {
    vi.mocked(pdv.mapa).mockResolvedValue(mapa());
    const aoAbrirConta = vi.fn();
    render(<MapaDeMesas sessaoId="s1" podeVender aoAbrirConta={aoAbrirConta} />);
    await screen.findByRole("group", { name: "Teclado: número da mesa" });
    teclar("1", "2");
    expect(screen.getByLabelText("Mesa nº")).toHaveValue("12");
    teclar("OK");
    expect(aoAbrirConta).toHaveBeenCalledWith("p12");
    expect(screen.getByLabelText("Mesa nº")).toHaveValue("");
  });

  test("a tela de venda é só o digitador: sem grade nem Atualizar; a grade abre em Ver mesas e volta ao teclado", async () => {
    vi.mocked(pdv.mapa).mockResolvedValue(mapa());
    render(<MapaDeMesas sessaoId="s1" podeVender aoAbrirConta={vi.fn()} />);
    await screen.findByRole("group", { name: "Teclado: número da mesa" });
    expect(screen.queryByRole("button", { name: "Atualizar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Mesas" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Balcão" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Ver mesas \(1 aberta\)/ }));
    expect(screen.getByRole("heading", { name: "Mesas" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Teclado: número da mesa" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Teclado" }));
    expect(screen.getByLabelText("Mesa nº")).toHaveFocus();
  });

  test("aviso ao vivo relê o mapa na hora", async () => {
    vi.mocked(pdv.mapa).mockResolvedValue(mapa());
    render(<MapaDeMesas sessaoId="s1" podeVender aoAbrirConta={vi.fn()} />);
    await screen.findByRole("group", { name: "Teclado: número da mesa" });
    expect(pdv.mapa).toHaveBeenCalledTimes(1);
    act(() => aoVivo.avisar());
    await waitFor(() => expect(pdv.mapa).toHaveBeenCalledTimes(2));
  });

  test("toques seguidos sem esperar a tela: 9, 9 e OK vão para a mesa 99, não para a 9", async () => {
    vi.mocked(pdv.mapa).mockResolvedValue(mapa());
    render(<MapaDeMesas sessaoId="s1" podeVender aoAbrirConta={vi.fn()} />);
    const grupo = await screen.findByRole("group", { name: "Teclado: número da mesa" });
    const nove = within(grupo).getByRole("button", { name: "9" });
    const ok = within(grupo).getByRole("button", { name: /OK/ });
    act(() => { nove.click(); nove.click(); ok.click(); });
    expect(screen.getByText("A mesa 99 não está cadastrada.")).toBeInTheDocument();
  });

  test("a atualização ao vivo do mapa não trava os dígitos", async () => {
    let soltar: (m: Mapa) => void = () => {};
    vi.mocked(pdv.mapa).mockResolvedValueOnce(mapa()).mockImplementation(() => new Promise<Mapa>((ok) => { soltar = ok; }));
    const aoAbrirConta = vi.fn();
    render(<MapaDeMesas sessaoId="s1" podeVender aoAbrirConta={aoAbrirConta} />);
    await screen.findByRole("group", { name: "Teclado: número da mesa" });
    teclar("1");
    act(() => aoVivo.avisar());
    await waitFor(() => expect(pdv.mapa).toHaveBeenCalledTimes(2));
    teclar("2");
    expect(within(teclado()).getByRole("button", { name: "2" })).toBeEnabled();
    expect(screen.getByLabelText("Mesa nº")).toHaveValue("12");
    teclar("OK");
    expect(aoAbrirConta).toHaveBeenCalledWith("p12");
    await act(async () => soltar(mapa()));
  });

  test("OK duas vezes numa mesa livre abre uma comanda só", async () => {
    vi.mocked(pdv.mapa).mockResolvedValue(mapa());
    let soltar: (p: Pedido) => void = () => {};
    vi.mocked(pdv.abrirComanda).mockImplementation(() => new Promise<Pedido>((ok) => { soltar = ok; }));
    const aoAbrirConta = vi.fn();
    render(<MapaDeMesas sessaoId="s1" podeVender aoAbrirConta={aoAbrirConta} />);
    await screen.findByRole("group", { name: "Teclado: número da mesa" });
    teclar("1", "OK", "1");
    const ok = within(teclado()).getByRole("button", { name: /OK/ });
    expect(ok).toBeDisabled();
    fireEvent.click(ok);
    expect(screen.getByLabelText("Mesa nº")).toHaveValue("1");
    await act(async () => soltar({ id: "p1" } as unknown as Pedido));
    expect(pdv.abrirComanda).toHaveBeenCalledTimes(1);
    expect(aoAbrirConta).toHaveBeenCalledWith("p1");
  });

  test("mesa livre pelo número abre a mesa; Enter no campo também vale", async () => {
    vi.mocked(pdv.mapa).mockResolvedValue(mapa());
    vi.mocked(pdv.abrirComanda).mockResolvedValue({ id: "p1" } as unknown as Pedido);
    const aoAbrirConta = vi.fn();
    render(<MapaDeMesas sessaoId="s1" podeVender aoAbrirConta={aoAbrirConta} />);
    const campo = await screen.findByLabelText("Mesa nº");
    fireEvent.change(campo, { target: { value: "1a" } });
    expect(campo).toHaveValue("1");
    fireEvent.submit(campo.closest("form")!);
    await waitFor(() => expect(aoAbrirConta).toHaveBeenCalledWith("p1"));
    expect(vi.mocked(pdv.abrirComanda).mock.calls[0][0]).toMatchObject({ mesaId: "m1", sessaoId: "s1" });
  });

  test("mesa que não existe avisa; sem permissão de vender, mesa livre avisa", async () => {
    vi.mocked(pdv.mapa).mockResolvedValue(mapa());
    const aoAbrirConta = vi.fn();
    render(<MapaDeMesas sessaoId="s1" podeVender={false} aoAbrirConta={aoAbrirConta} />);
    await screen.findByRole("group", { name: "Teclado: número da mesa" });
    teclar("9", "9", "OK");
    expect(screen.getByText("A mesa 99 não está cadastrada.")).toBeInTheDocument();
    teclar("1", "OK");
    expect(screen.getByText("A mesa 1 está livre e você não tem permissão para abrir mesa.")).toBeInTheDocument();
    expect(pdv.abrirComanda).not.toHaveBeenCalled();
    expect(aoAbrirConta).not.toHaveBeenCalled();
  });
});
