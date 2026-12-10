import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { ApiError } from "../../../api/client";
import { pdv, type Mapa, type Preferencias } from "../../../api/pdv";
import { MapaDeMesas } from "../MapaDeMesas";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: { mapa: vi.fn(), abrirComanda: vi.fn(), preferencias: vi.fn(), salvarPreferencias: vi.fn() },
}));

afterEach(() => vi.clearAllMocks());

const comanda = (id: string) => ({
  id: `c-${id}`, numero: 40, pedidoId: `p-${id}`, status: "OCUPADA", total: "31.84", itens: 2, pessoas: 2,
  abertaEm: new Date().toISOString(), divisao: null, aguardandoNota: false,
});

/** Salão grande: 350 mesas, só a 12 e a 310 ocupadas. */
const salaoGrande = (): Mapa => ({
  mesas: Array.from({ length: 350 }, (_, i) => {
    const numero = i + 1;
    const ocupada = numero === 12 || numero === 310;
    return { id: `m${numero}`, numero, nome: null, capacidade: null, status: ocupada ? "OCUPADA" : "LIVRE", comandas: ocupada ? [comanda(String(numero))] : [] };
  }),
  avulsas: [],
} as unknown as Mapa);

const todasLivres = (): Mapa => ({
  mesas: [1, 2, 3].map((numero) => ({ id: `m${numero}`, numero, nome: null, capacidade: null, status: "LIVRE", comandas: [] })),
  avulsas: [],
} as unknown as Mapa);

const botoesDeMesa = () => screen.queryAllByRole("button", { name: /^Mesa \d+/, hidden: true });

describe("mapa de mesas: preferência das mesas livres", () => {
  test("padrão: mostra todas as mesas, inclusive acima de 300", async () => {
    vi.mocked(pdv.mapa).mockResolvedValue(salaoGrande());
    vi.mocked(pdv.preferencias).mockResolvedValue({ mostrarMesasLivres: true });
    render(<MapaDeMesas sessaoId="s1" podeVender aoAbrirConta={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Ver mesas/ }));
    expect(await screen.findByText("348 livres de 350")).toBeInTheDocument();
    expect(botoesDeMesa()).toHaveLength(350);
    expect(screen.getByRole("button", { name: "Mesa 350: Livre" })).toBeInTheDocument();
  });

  test("quem escondeu as livres vê só as ocupadas, e a livre ainda abre pelo número", async () => {
    vi.mocked(pdv.mapa).mockResolvedValue(salaoGrande());
    vi.mocked(pdv.preferencias).mockResolvedValue({ mostrarMesasLivres: false });
    vi.mocked(pdv.abrirComanda).mockResolvedValue({ id: "novo" } as never);
    const aoAbrirConta = vi.fn();
    render(<MapaDeMesas sessaoId="s1" podeVender aoAbrirConta={aoAbrirConta} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Ver mesas/ }));
    expect(await screen.findByText("348 livres de 350 · livres escondidas")).toBeInTheDocument();
    expect(botoesDeMesa().map((b) => /^Mesa \d+: \w+/.exec(b.getAttribute("aria-label") ?? "")?.[0])).toEqual(["Mesa 12: Ocupada", "Mesa 310: Ocupada"]);
    fireEvent.click(screen.getByRole("button", { name: "Teclado" }));
    const teclado = screen.getByRole("group", { name: "Teclado: número da mesa" });
    for (const t of ["3", "4", "0", "OK"]) fireEvent.click(within(teclado).getByRole("button", { name: t === "OK" ? /OK/ : t }));
    await waitFor(() => expect(pdv.abrirComanda).toHaveBeenCalledWith(expect.objectContaining({ mesaId: "m340", sessaoId: "s1" })));
    expect(aoAbrirConta).toHaveBeenCalledWith("novo");
  });

  test("escolher o filtro Livres mostra as livres, mesmo para quem as esconde", async () => {
    vi.mocked(pdv.mapa).mockResolvedValue(salaoGrande());
    vi.mocked(pdv.preferencias).mockResolvedValue({ mostrarMesasLivres: false });
    render(<MapaDeMesas sessaoId="s1" podeVender aoAbrirConta={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Ver mesas/ }));
    fireEvent.click(await screen.findByRole("button", { name: /^Livres/ }));
    expect(botoesDeMesa()).toHaveLength(348);
  });

  test("tudo livre e escondido: aviso no lugar da grade, com a volta ao teclado", async () => {
    vi.mocked(pdv.mapa).mockResolvedValue(todasLivres());
    vi.mocked(pdv.preferencias).mockResolvedValue({ mostrarMesasLivres: false });
    render(<MapaDeMesas sessaoId="s1" podeVender aoAbrirConta={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Ver mesas/ }));
    expect(await screen.findByText(/Nenhuma mesa ocupada agora/)).toBeInTheDocument();
    expect(botoesDeMesa()).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Teclado" }));
    expect(screen.getByLabelText("Mesa nº")).toBeInTheDocument();
  });

  test("trocar a preferência salva e muda o mapa na hora", async () => {
    vi.mocked(pdv.mapa).mockResolvedValue(salaoGrande());
    vi.mocked(pdv.preferencias).mockResolvedValue({ mostrarMesasLivres: true });
    vi.mocked(pdv.salvarPreferencias).mockResolvedValue({ mostrarMesasLivres: false });
    render(<MapaDeMesas sessaoId="s1" podeVender aoAbrirConta={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Ver mesas/ }));
    await screen.findByText("348 livres de 350");
    fireEvent.click(screen.getByRole("button", { name: "Preferências" }));
    const chave = await screen.findByRole("switch", { name: "Mostrar as mesas livres no mapa" });
    expect(chave).toHaveAttribute("aria-checked", "true");
    fireEvent.click(chave);
    await waitFor(() => expect(pdv.salvarPreferencias).toHaveBeenCalledWith({ mostrarMesasLivres: false }));
    await waitFor(() => expect(chave).toHaveAttribute("aria-checked", "false"));
    expect(botoesDeMesa()).toHaveLength(2);
  });

  test("se salvar falhar, volta ao que era e mostra o erro", async () => {
    vi.mocked(pdv.mapa).mockResolvedValue(salaoGrande());
    vi.mocked(pdv.preferencias).mockResolvedValue({ mostrarMesasLivres: true });
    vi.mocked(pdv.salvarPreferencias).mockRejectedValue(new ApiError("Sem conexão com o servidor.", 0));
    render(<MapaDeMesas sessaoId="s1" podeVender aoAbrirConta={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Ver mesas/ }));
    await screen.findByText("348 livres de 350");
    fireEvent.click(screen.getByRole("button", { name: "Preferências" }));
    const chave = await screen.findByRole("switch", { name: "Mostrar as mesas livres no mapa" });
    fireEvent.click(chave);
    expect(await screen.findByText("Sem conexão com o servidor.")).toBeInTheDocument();
    expect(chave).toHaveAttribute("aria-checked", "true");
    expect(botoesDeMesa()).toHaveLength(350);
  });

  test("sem conseguir ler a preferência, o mapa abre no padrão; quem só consulta não vê o botão", async () => {
    vi.mocked(pdv.mapa).mockResolvedValue(salaoGrande());
    vi.mocked(pdv.preferencias).mockRejectedValue(new Error("falhou"));
    render(<MapaDeMesas sessaoId="s1" podeVender={false} aoAbrirConta={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Ver mesas/ }));
    expect(await screen.findByText("348 livres de 350")).toBeInTheDocument();
    expect(botoesDeMesa()).toHaveLength(350);
    expect(screen.queryByRole("button", { name: "Preferências" })).not.toBeInTheDocument();
  });
  test("a escolha vale na hora, antes de o servidor responder", async () => {
    let responder: (p: Preferencias) => void = () => {};
    vi.mocked(pdv.mapa).mockResolvedValue(salaoGrande());
    vi.mocked(pdv.preferencias).mockResolvedValue({ mostrarMesasLivres: true });
    vi.mocked(pdv.salvarPreferencias).mockImplementation(() => new Promise<Preferencias>((ok) => { responder = ok; }));
    render(<MapaDeMesas sessaoId="s1" podeVender aoAbrirConta={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Ver mesas/ }));
    await screen.findByText("348 livres de 350");
    fireEvent.click(screen.getByRole("button", { name: "Preferências" }));
    const chave = await screen.findByRole("switch", { name: "Mostrar as mesas livres no mapa" });
    fireEvent.click(chave);
    expect(chave).toHaveAttribute("aria-checked", "false");
    expect(botoesDeMesa()).toHaveLength(2);
    await act(async () => responder({ mostrarMesasLivres: false }));
    expect(botoesDeMesa()).toHaveLength(2);
  });

  test("uma leitura que começou antes do salvamento não desfaz a escolha", async () => {
    let leituraVelha: (p: Preferencias) => void = () => {};
    vi.mocked(pdv.mapa).mockResolvedValue(salaoGrande());
    vi.mocked(pdv.preferencias)
      .mockResolvedValueOnce({ mostrarMesasLivres: true })
      .mockImplementationOnce(() => new Promise<Preferencias>((ok) => { leituraVelha = ok; }));
    vi.mocked(pdv.salvarPreferencias).mockResolvedValue({ mostrarMesasLivres: false });
    render(<MapaDeMesas sessaoId="s1" podeVender aoAbrirConta={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Ver mesas/ }));
    await screen.findByText("348 livres de 350");
    // Voltar à janela relê o mapa e as preferências; a resposta fica presa na rede.
    fireEvent(window, new Event("focus"));
    await waitFor(() => expect(pdv.preferencias).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole("button", { name: "Preferências" }));
    fireEvent.click(await screen.findByRole("switch", { name: "Mostrar as mesas livres no mapa" }));
    await waitFor(() => expect(pdv.salvarPreferencias).toHaveBeenCalled());
    await act(async () => leituraVelha({ mostrarMesasLivres: true }));
    expect(screen.getByRole("switch", { name: "Mostrar as mesas livres no mapa" })).toHaveAttribute("aria-checked", "false");
    expect(botoesDeMesa()).toHaveLength(2);
  });

  test("quem esconde as livres não vê a grade inteira enquanto a preferência não chega", async () => {
    let responder: (p: Preferencias) => void = () => {};
    vi.mocked(pdv.mapa).mockResolvedValue(salaoGrande());
    vi.mocked(pdv.preferencias).mockImplementation(() => new Promise<Preferencias>((ok) => { responder = ok; }));
    render(<MapaDeMesas sessaoId="s1" podeVender aoAbrirConta={vi.fn()} />);
    await waitFor(() => expect(pdv.mapa).toHaveBeenCalled());
    expect(screen.getByText("Carregando mesas…")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Ver mesas/ })).not.toBeInTheDocument();
    await act(async () => responder({ mostrarMesasLivres: false }));
    fireEvent.click(await screen.findByRole("button", { name: /^Ver mesas/ }));
    expect(await screen.findByText("348 livres de 350 · livres escondidas")).toBeInTheDocument();
    expect(botoesDeMesa()).toHaveLength(2);
  });
});
