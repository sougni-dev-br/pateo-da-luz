import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { MODOS_PADRAO, pdv, type Mapa } from "../../../api/pdv";
import { MapaDeMesas, previaDoNumero } from "../MapaDeMesas";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: { mapa: vi.fn(), abrirComanda: vi.fn(), preferencias: vi.fn() },
  ouvirMudancas: () => () => {},
}));

const conta = (id: string, numero: number, extra: object = {}) =>
  ({ id, numero, pedidoId: `p${id}`, status: "ABERTA", total: "90.00", itens: 3, pessoas: 2, abertaEm: new Date().toISOString(), divisao: null, aguardandoNota: false, ...extra });
const mapa = (extra: Partial<Mapa> = {}) => ({
  mesas: [
    { id: "m1", numero: 1, nome: null, capacidade: null, status: "LIVRE", comandas: [] },
    { id: "m7", numero: 7, nome: null, capacidade: null, status: "OCUPADA", comandas: [conta("c7", 7)] },
    { id: "m9", numero: 9, nome: null, capacidade: null, status: "CONTA_PEDIDA", comandas: [conta("c9", 9, { status: "CONTA_PEDIDA", total: "210.00" })] },
  ],
  avulsas: [conta("b1", 101, { total: "32.50", itens: 2 }), conta("b2", 102, { total: "0.00", itens: 0 })],
  ...extra,
}) as unknown as Mapa;

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("prévia do número digitado", () => {
  const base = { deCartao: false, modos: MODOS_PADRAO, podeVender: true };
  test("mesa livre, ocupada, conta pedida e não cadastrada", () => {
    const m = mapa();
    expect(previaDoNumero({ ...base, numero: "", mapa: m }).texto).toBe("Digite o número da mesa");
    expect(previaDoNumero({ ...base, numero: "1", mapa: m })).toEqual({ texto: "Mesa 1: livre. OK abre a mesa", tom: "ok" });
    expect(previaDoNumero({ ...base, numero: "7", mapa: m }).texto).toMatch(/^Mesa 7: ocupada · R\$\s90,00\. OK abre a conta$/);
    expect(previaDoNumero({ ...base, numero: "9", mapa: m }).texto).toMatch(/^Mesa 9: conta pedida/);
    expect(previaDoNumero({ ...base, numero: "50", mapa: m })).toMatchObject({ texto: "Mesa 50: não cadastrada", tom: "atencao" });
  });

  test("sem permissão de vender, mesa livre avisa e não promete abrir", () => {
    expect(previaDoNumero({ ...base, podeVender: false, numero: "1", mapa: mapa() }).tom).toBe("atencao");
  });

  test("comanda: aberta, livre e fora da faixa", () => {
    const m = mapa({ cartoes: [conta("k5", 5, { cartao: 5 })] } as Partial<Mapa>);
    const modos = { ...MODOS_PADRAO, usaComandas: true, comandaDe: 1, comandaAte: 50 };
    expect(previaDoNumero({ ...base, deCartao: true, modos, numero: "5", mapa: m }).texto).toMatch(/^Comanda 5: aberta/);
    expect(previaDoNumero({ ...base, deCartao: true, modos, numero: "6", mapa: m }).texto).toBe("Comanda 6: livre. OK abre a comanda");
    expect(previaDoNumero({ ...base, deCartao: true, modos, numero: "99", mapa: m }).texto).toBe("As comandas vão de 1 a 50");
  });
});

describe("tela de venda: Balcão e lista", () => {
  const montar = () => {
    vi.mocked(pdv.mapa).mockResolvedValue(mapa());
    vi.mocked(pdv.preferencias).mockResolvedValue({ mostrarMesasLivres: true, permanecerNaMesa: false, exibirPosicaoNaMesa: false });
    return render(<MapaDeMesas sessaoId="s1" podeVender aoAbrirConta={vi.fn()} />);
  };

  test("a prévia acompanha o teclado da tela", async () => {
    montar();
    const teclado = await screen.findByRole("group", { name: "Teclado: número da mesa" });
    expect(screen.getByText("Digite o número da mesa")).toBeInTheDocument();
    fireEvent.click(within(teclado).getByRole("button", { name: "7" }));
    expect(screen.getByText(/^Mesa 7: ocupada/)).toBeInTheDocument();
  });

  test("Balcão é a primeira ação, antes de Ver mesas e Configurações", async () => {
    montar();
    await screen.findByRole("group", { name: "Teclado: número da mesa" });
    const nomes = screen.getAllByRole("button").map((b) => b.textContent ?? "").filter((t) => /Balcão|Ver mesas|Configurações/.test(t));
    expect(nomes[0]).toBe("Balcão");
    expect(nomes.slice(1).map((n) => n.replace(/\s*\(.*$/, ""))).toEqual(["Ver mesas", "Configurações"]);
  });

  test("lista de balcão: cartão de nova venda, hora e conta vazia marcada", async () => {
    montar();
    await screen.findByRole("group", { name: "Teclado: número da mesa" });
    expect(screen.getByRole("button", { name: "Nova venda de balcão" })).toBeInTheDocument();
    expect(screen.getByText("Vazia")).toBeInTheDocument();
  });

  test("carregando mostra o esqueleto sem tirar o texto", () => {
    vi.mocked(pdv.mapa).mockReturnValue(new Promise(() => undefined));
    vi.mocked(pdv.preferencias).mockReturnValue(new Promise(() => undefined));
    const { container } = render(<MapaDeMesas sessaoId="s1" podeVender aoAbrirConta={vi.fn()} />);
    expect(screen.getByText("Carregando mesas…")).toBeInTheDocument();
    expect(container.querySelectorAll(".sh-esqueleto > span").length).toBeGreaterThan(0);
  });
});
