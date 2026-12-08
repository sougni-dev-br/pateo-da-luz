import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { pdv, type CupomDoDia, type CuponsDoDia as Dados } from "../../../api/pdv";
import { CuponsDoDia, ondeFoi } from "../CuponsDoDia";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: { cuponsDoDia: vi.fn(), danfeDoCupom: vi.fn() },
}));

const cupom = (p: Partial<CupomDoDia>): CupomDoDia => ({
  id: "n1", numero: 10, serie: 1, homologacao: false, estado: "AUTORIZADA", valor: "31.84", emitidaEm: "2026-12-08T22:15:00Z", autorizadaEm: "2026-12-08T22:15:02Z",
  motivo: null, turno: 2, mesa: 12, comanda: 40, parte: null, consumidor: null, ...p,
});
const dados = (cupons: CupomDoDia[], totais: Partial<Dados["totais"]> = {}): Dados => ({
  dia: "2026-12-08", cupons, limiteAtingido: false,
  totais: { autorizadas: 0, valorAutorizado: "0.00", pendentes: 0, recusadas: 0, canceladas: 0, ...totais },
});

afterEach(() => vi.clearAllMocks());

describe("onde foi o cupom", () => {
  test("mesa, parte da conta dividida e balcão", () => {
    expect(ondeFoi({ mesa: 12, comanda: 40, parte: null })).toBe("Mesa 12");
    expect(ondeFoi({ mesa: 12, comanda: 40, parte: 2 })).toBe("Mesa 12 · pessoa 2");
    expect(ondeFoi({ mesa: null, comanda: 7, parte: null })).toBe("Balcão (comanda 7)");
  });
});

describe("Caixa › Cupons", () => {
  test("mostra totais, CPF só com o final e reimprime só o autorizado", async () => {
    vi.mocked(pdv.cuponsDoDia).mockResolvedValue(dados([
      cupom({ id: "a", numero: 12, parte: 1, consumidor: { tipo: "CPF", final: "25" } }),
      cupom({ id: "r", numero: 11, estado: "REJEITADA", motivo: "Rejeição: NCM inexistente", valor: "20.00" }),
    ], { autorizadas: 1, valorAutorizado: "31.84", recusadas: 1 }));
    vi.mocked(pdv.danfeDoCupom).mockRejectedValue(new Error("não é para imprimir no teste"));
    render(<CuponsDoDia />);

    expect(await screen.findByRole("status")).toHaveTextContent("1 cupom autorizado · R$ 31,84");
    expect(screen.getByRole("status")).toHaveTextContent("1 recusado");
    const linhas = screen.getAllByRole("row").slice(1);
    expect(within(linhas[0]).getByText("CPF final 25")).toBeInTheDocument();
    expect(within(linhas[0]).getByText("Mesa 12 · pessoa 1")).toBeInTheDocument();
    expect(within(linhas[1]).getByText(/Recusada/)).toBeInTheDocument();
    expect(within(linhas[1]).queryByRole("button")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Reimprimir o cupom 12" }));
    await waitFor(() => expect(pdv.danfeDoCupom).toHaveBeenCalledWith("a"));
  });

  test("dia sem cupom e troca de dia consulta de novo", async () => {
    vi.mocked(pdv.cuponsDoDia).mockResolvedValue(dados([]));
    render(<CuponsDoDia />);
    expect(await screen.findByText("Nenhum cupom neste dia")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Dia"), { target: { value: "2026-12-01" } });
    await waitFor(() => expect(pdv.cuponsDoDia).toHaveBeenLastCalledWith("2026-12-01"));
  });

  test("abre no dia operacional do turno aberto (depois da meia-noite ainda é o dia anterior)", async () => {
    vi.mocked(pdv.cuponsDoDia).mockResolvedValue(dados([]));
    render(<CuponsDoDia diaDoTurno="2026-12-07" />);
    await waitFor(() => expect(pdv.cuponsDoDia).toHaveBeenCalledWith("2026-12-07"));
    expect(screen.getByLabelText("Dia")).toHaveValue("2026-12-07");
  });

  test("resposta atrasada de outro dia não ocupa a tela", async () => {
    let soltarAntiga: (d: Dados) => void = () => {};
    vi.mocked(pdv.cuponsDoDia).mockImplementation((dia) => dia === "0202-12-01"
      ? new Promise<Dados>((ok) => { soltarAntiga = ok; })
      : Promise.resolve(dados([])));
    render(<CuponsDoDia />);
    fireEvent.change(screen.getByLabelText("Dia"), { target: { value: "0202-12-01" } });
    fireEvent.change(screen.getByLabelText("Dia"), { target: { value: "2026-12-01" } });
    expect(await screen.findByText("Nenhum cupom neste dia")).toBeInTheDocument();
    soltarAntiga(dados([cupom({ id: "velho", numero: 99 })], { autorizadas: 1, valorAutorizado: "31.84" }));
    await waitFor(() => expect(pdv.cuponsDoDia).toHaveBeenCalledTimes(3));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText("99")).not.toBeInTheDocument();
    expect(screen.getByText("Nenhum cupom neste dia")).toBeInTheDocument();
  });

  test("avisa quando há cupom de homologação", async () => {
    vi.mocked(pdv.cuponsDoDia).mockResolvedValue(dados([cupom({ homologacao: true })], { autorizadas: 1, valorAutorizado: "31.84" }));
    render(<CuponsDoDia />);
    expect(await screen.findByText(/são de teste, não têm valor fiscal/)).toBeInTheDocument();
  });
});
