import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, test, vi } from "vitest";

import { pdv, type CadastrosDoPdv as Dados, type Pedido } from "../../../api/pdv";
import { AvisoDaProducao, CONFERENCIAS_MAXIMAS, ESPERA_PARA_CONFERIR_MS } from "../AvisoDaProducao";
import { CadastrosDoPdv } from "../CadastrosDoPdv";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: {
    cadastros: vi.fn(), salvar: vi.fn(), testarAmbiente: vi.fn(), reimprimirComanda: vi.fn(), pedido: vi.fn(),
    eu: vi.fn(async () => {
      const acoes = { view: true, create: true, edit: true, delete: false, approve: false, admin: false };
      const nada = { ...acoes, view: false, create: false, edit: false };
      return { pessoa: { id: "p1", nome: "Pessoa de teste" }, papel: null, contaDoErpId: "u1", permissoes: { pdv: nada, "pdv-turno": nada, "pdv-supervisao": nada, "pdv-cadastros": acoes, "pdv-fiscal": nada, "pdv-relatorios": nada } };
    }),
  },
}));

const cozinha = { id: "a1", nome: "Cozinha", impressoraHost: "192.168.0.50", impressoraPorta: 9100, ativo: true };
const bar = { id: "a2", nome: "Bar", impressoraHost: null, impressoraPorta: 9100, ativo: true };
const risoto = {
  id: "p1", codigo: "12", nome: "Risoto", categoriaId: "c1", categoria: "Pratos", tipo: "UNITARIO", precoBase: "48.00", ativo: true, atalho: null,
  dishId: null, productId: null, producaoAtiva: false, ambienteProducaoId: null,
};
const dados = () => ({
  produtos: [risoto], mesas: [], modificadores: [], tabelas: [], terminais: [], categorias: [{ id: "c1", name: "Pratos" }], categoriasDoPdv: [],
  pontosCaixa: [], ambientes: [cozinha, bar], configuracao: {},
}) as unknown as Dados;

function abrir(aba: string) {
  vi.mocked(pdv.cadastros).mockResolvedValue(dados());
  render(<MemoryRouter initialEntries={[`/pdv/cadastros?aba=${aba}`]}><CadastrosDoPdv /></MemoryRouter>);
}

afterEach(() => { vi.clearAllMocks(); vi.useRealTimers(); });

describe("ambientes de produção", () => {
  test("lista a impressora de cada ambiente; IP fora da rede local não vai ao servidor", async () => {
    abrir("ambientes");
    expect(await screen.findByText(/impressora 192\.168\.0\.50:9100/)).toBeInTheDocument();
    expect(screen.getByText(/sem impressora/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Novo" }));
    fireEvent.change(screen.getByLabelText("Nome"), { target: { value: "Pizzaria" } });
    fireEvent.change(screen.getByLabelText(/^IP da impressora/), { target: { value: "8.8.8.8" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(await screen.findByText(/rede do restaurante/)).toBeInTheDocument();
    expect(pdv.salvar).not.toHaveBeenCalled();

    vi.mocked(pdv.salvar).mockResolvedValue({});
    fireEvent.change(screen.getByLabelText(/^IP da impressora/), { target: { value: "192.168.0.52" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(pdv.salvar).toHaveBeenCalledWith("ambientes", null, { nome: "Pizzaria", impressoraHost: "192.168.0.52", impressoraPorta: 9100, ativo: true }));
  });

  test("testar impressão diz se a térmica respondeu", async () => {
    vi.mocked(pdv.testarAmbiente).mockResolvedValue({ ok: false, erro: "a impressora não respondeu" });
    abrir("ambientes");
    // Só o ambiente com impressora tem o botão.
    const botoes = await screen.findAllByRole("button", { name: "Testar impressão" });
    expect(botoes).toHaveLength(1);
    fireEvent.click(botoes[0]);
    expect(await screen.findByText("A impressora do Cozinha não imprimiu: a impressora não respondeu.")).toBeInTheDocument();
    expect(pdv.testarAmbiente).toHaveBeenCalledWith("a1");
  });

  test("produto com produção exige o ambiente e manda os dois", async () => {
    vi.mocked(pdv.salvar).mockResolvedValue({});
    abrir("produtos");
    fireEvent.click(await screen.findByRole("button", { name: "Editar Risoto" }));
    fireEvent.click(screen.getByRole("switch", { name: "Produção" }));
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(await screen.findByText("Escolha o ambiente de produção (ex.: Cozinha).")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Bar (sem impressora)" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Ambiente de produção"), { target: { value: "a1" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(pdv.salvar).toHaveBeenCalledWith("produtos", "p1", expect.objectContaining({ producaoAtiva: true, ambienteProducaoId: "a1" })));
  });
});

describe("aviso da comanda que não saiu", () => {
  const pedido = (impressoesPendentes: Pedido["impressoesPendentes"]) => ({ id: "ped1", impressoesPendentes }) as Pedido;
  const falhou = { id: "i1", tipo: "PRODUCAO" as const, status: "FALHOU" as const, ultimoErro: "a impressora não respondeu", tentativas: 1, criadaEm: "", ambiente: "Cozinha" };

  test("mostra o ambiente e o motivo; Reimprimir manda de novo e atualiza a conta", async () => {
    const aoAtualizar = vi.fn();
    vi.mocked(pdv.reimprimirComanda).mockResolvedValue({ resultado: "IMPRESSA", status: "IMPRESSA", ultimoErro: null });
    vi.mocked(pdv.pedido).mockResolvedValue(pedido([]));
    render(<AvisoDaProducao pedido={pedido([falhou, { ...falhou, id: "i2", tipo: "CANCELAMENTO", status: "SEM_IMPRESSORA", ultimoErro: null, ambiente: "Bar" }])} aoAtualizar={aoAtualizar} />);
    expect(screen.getByText("Cozinha: a comanda não saiu — a impressora não respondeu.")).toBeInTheDocument();
    expect(screen.getByText("Bar: o cancelamento não saiu — ambiente sem impressora cadastrada.")).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Reimprimir" })[0]);
    await waitFor(() => expect(aoAtualizar).toHaveBeenCalledWith(pedido([])));
    expect(pdv.reimprimirComanda).toHaveBeenCalledWith("i1");
  });

  test("comanda ainda na fila não aparece; a conta é relida uma vez para conferir", async () => {
    vi.useFakeTimers();
    const aoAtualizar = vi.fn();
    vi.mocked(pdv.pedido).mockResolvedValue(pedido([]));
    const { container } = render(<AvisoDaProducao pedido={pedido([{ ...falhou, status: "PENDENTE", ultimoErro: null }])} aoAtualizar={aoAtualizar} />);
    expect(container).toBeEmptyDOMElement();
    await act(async () => { await vi.advanceTimersByTimeAsync(ESPERA_PARA_CONFERIR_MS); });
    expect(pdv.pedido).toHaveBeenCalledWith("ped1");
    expect(aoAtualizar).toHaveBeenCalledTimes(1);
  });

  test("térmica lenta: continua saindo na 1ª releitura, confere de novo até o limite", async () => {
    vi.useFakeTimers();
    const saindo = pedido([{ ...falhou, status: "PENDENTE", ultimoErro: null }]);
    vi.mocked(pdv.pedido).mockResolvedValue(saindo);
    // A tela repassa a conta relida ao aviso, como a Lançamento faz.
    const Tela = () => {
      const [atual, setAtual] = useState(saindo);
      return <AvisoDaProducao pedido={atual} aoAtualizar={setAtual} />;
    };
    render(<Tela />);
    for (let i = 0; i < CONFERENCIAS_MAXIMAS + 2; i++) await act(async () => { await vi.advanceTimersByTimeAsync(ESPERA_PARA_CONFERIR_MS); });
    expect(pdv.pedido).toHaveBeenCalledTimes(CONFERENCIAS_MAXIMAS);
  });

  test("a que falhou depois da releitura aparece com Reimprimir", async () => {
    vi.useFakeTimers();
    vi.mocked(pdv.pedido).mockResolvedValue(pedido([falhou]));
    const Tela = () => {
      const [atual, setAtual] = useState(pedido([{ ...falhou, status: "IMPRIMINDO", ultimoErro: null }]));
      return <AvisoDaProducao pedido={atual} aoAtualizar={setAtual} />;
    };
    render(<Tela />);
    await act(async () => { await vi.advanceTimersByTimeAsync(ESPERA_PARA_CONFERIR_MS); });
    expect(screen.getByText("Cozinha: a comanda não saiu — a impressora não respondeu.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reimprimir" })).toBeInTheDocument();
  });
});
