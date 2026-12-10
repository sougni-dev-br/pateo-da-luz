// O caixa conferido sai impresso com abertura, vendas, sangrias, suprimentos e a conferência.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, test, vi } from "vitest";

import { pdv, type CaixaDoTurno, type CaixasDoTurno as Lista } from "../../../api/pdv";
import { CaixasDoTurno } from "../CaixasDoTurno";
import { TurnoDoCaixa } from "../TurnoDoCaixa";

vi.mock("../useEuNoPdv", async (original) => ({
  ...(await original<typeof import("../useEuNoPdv")>()),
  useEuNoPdv: () => ({ eu: { pessoa: { id: "u2" } }, pode: () => true, erro: null, carregando: false, recarregar: () => undefined }),
}));

const caixa = {
  id: "c1", turnoId: "t1", modo: "FIXO", nome: "Caixa principal", pontoCaixaId: "p1", responsavelId: "u1", responsavel: "Pessoa A",
  fundoTroco: "100.00", status: "CONFERIDO", abertoEm: "2026-01-05T13:00:00Z", entregueEm: "2026-01-05T19:00:00Z", entreguePorId: "u1",
  entreguePor: "Pessoa A", conferidoEm: "2026-01-05T19:10:00Z", conferidoPorId: "u2", conferidoPor: "Pessoa B",
  justificativaDiferenca: "faltou troco", observacao: null, legado: false, meu: false,
  conferencia: {
    recebido: { DINHEIRO: "250.00", CREDITO: "80.00" },
    contagens: [{ forma: "DINHEIRO", esperado: "300.00", contado: "298.00", contadoConferencia: null, diferenca: "-2.00" }],
    movimentos: [{ id: "m1", caixaId: "c1", tipo: "SANGRIA", valor: "50.00", motivo: "cofre", em: "2026-01-05T16:00:00Z", acimaDoEsperado: false }],
  },
} as CaixaDoTurno;
const lista = (c: CaixaDoTurno): Lista => ({ turno: { id: "t1", modoCaixa: "FIXO", status: "FECHADO", numero: 2, dataOperacional: "2026-01-05" }, podeConferir: true, caixas: [c] });
const mostrar = (c: CaixaDoTurno) => render(<CaixasDoTurno lista={lista(c)} euId="u2" podeEntregar aoMudar={() => undefined} />);

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("fechamento impresso", () => {
  test("a folha traz abertura, vendas, sangria, diferença e quem conferiu", async () => {
    const imprimir = vi.fn();
    vi.stubGlobal("print", imprimir);
    mostrar(caixa);
    fireEvent.click(screen.getByRole("button", { name: "Imprimir fechamento" }));
    await vi.waitFor(() => expect(imprimir).toHaveBeenCalled());
    const folha = document.querySelector(".pc-folha")!.textContent!.replace(/\s/g, " ");
    for (const trecho of ["2º turno de 05/01/2026", "Fundo de troco (abertura)R$ 100,00", "DinheiroR$ 250,00", "TotalR$ 330,00", "cofreR$ 50,00", "faltou troco", "Pessoa B"]) {
      expect(folha).toContain(trecho);
    }
    vi.unstubAllGlobals();
  });

  test("a conferência fecha o turno e o botão de imprimir continua na tela", async () => {
    const turno = { id: "t1", numero: 2, dataOperacional: "2026-01-05" };
    // A tela consulta mais de uma vez ao abrir: o que muda a resposta é a conferência, não a ordem das chamadas.
    let conferido = false;
    vi.spyOn(pdv, "estado").mockImplementation(async () => ({
      hoje: "2026-01-05", turno: null, turnosEmConferencia: conferido ? [] : [turno], turnosFechados: conferido ? [turno] : [],
    }) as never);
    vi.spyOn(pdv, "resumoDoTurno").mockResolvedValue({
      turno: { ...turno, status: "FECHADO" }, valoresOcultos: false, totalVendido: "0.00", pedidosFechados: 0, pedidosAbertos: 0, caixasAbertos: 0, porForma: null, movimentos: [],
    } as never);
    vi.spyOn(pdv, "caixas").mockImplementation(async () => lista(conferido ? caixa : { ...caixa, status: "ENTREGUE", entreguePorId: "u1" }));
    vi.spyOn(pdv, "conferirCaixa").mockImplementation(async () => { conferido = true; return caixa; });
    render(<MemoryRouter><TurnoDoCaixa noAparelho /></MemoryRouter>);
    fireEvent.change(await screen.findByLabelText(/Justificativa/), { target: { value: "faltou troco" } });
    fireEvent.change(screen.getByLabelText(/Sua senha do PDV/), { target: { value: "0".repeat(6) } });
    fireEvent.click(screen.getByRole("button", { name: /Confirmar conferência/ }));
    expect(await screen.findByRole("button", { name: "Imprimir fechamento" })).toBeTruthy();
    expect(conferido).toBe(true);
  });

  test("a recontagem sai no papel junto do valor que foi entregue", async () => {
    vi.stubGlobal("print", vi.fn());
    mostrar({ ...caixa, conferencia: { ...caixa.conferencia!, contagens: [{ forma: "DINHEIRO", esperado: "300.00", contado: "280.00", contadoConferencia: "298.00", diferenca: "-2.00" }] } });
    fireEvent.click(screen.getByRole("button", { name: "Imprimir fechamento" }));
    await vi.waitFor(() => expect(document.querySelector(".pc-folha")!.textContent!.replace(/\s/g, " ")).toContain("recontado; entregue R$ 280,00"));
    vi.unstubAllGlobals();
  });

  test("entre dois turnos fechados, vale o que a pessoa escolher", async () => {
    const fechados = [{ id: "t1", numero: 2, dataOperacional: "2026-01-05" }, { id: "t0", numero: 1, dataOperacional: "2026-01-04" }];
    vi.spyOn(pdv, "estado").mockResolvedValue({ hoje: "2026-01-05", turno: null, turnosEmConferencia: [], turnosFechados: fechados } as never);
    vi.spyOn(pdv, "resumoDoTurno").mockImplementation(async (id) => ({
      turno: { ...fechados.find((t) => t.id === id)!, status: "FECHADO" }, valoresOcultos: false, totalVendido: "0.00", pedidosFechados: 0, pedidosAbertos: 0, caixasAbertos: 0, porForma: null, movimentos: [],
    }) as never);
    vi.spyOn(pdv, "caixas").mockResolvedValue(lista(caixa));
    render(<MemoryRouter><TurnoDoCaixa noAparelho /></MemoryRouter>);
    const outro = await screen.findByRole("radio", { name: /1º turno de 04\/01/ });
    fireEvent.click(outro);
    expect(await screen.findByRole("heading", { name: /1º turno de 04\/01 · fechado/ })).toBeTruthy();
    expect((outro as HTMLInputElement).checked).toBe(true);
  });

  test("sem permissão de conferir não há o que imprimir", () => {
    mostrar({ ...caixa, conferencia: null });
    expect(screen.queryByRole("button", { name: "Imprimir fechamento" })).toBeNull();
  });
});
