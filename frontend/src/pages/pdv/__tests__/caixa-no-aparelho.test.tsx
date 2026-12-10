import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { aparelhoPdv, pdv, type CupomDoDia, type EuNoPdv } from "../../../api/pdv";
import { CaixaNoAparelho } from "../CaixaNoAparelho";

vi.mock("../../../api/pdv", async (original) => {
  const real = await original<typeof import("../../../api/pdv")>();
  return {
    ...real,
    aparelhoPdv: { ...real.aparelhoPdv, pessoa: vi.fn() },
    pdv: { caixas: vi.fn(), cuponsDoDia: vi.fn(), pendenciasFiscais: vi.fn(), supervisores: vi.fn() },
  };
});

const NADA = { view: false, create: false, edit: false, delete: false, approve: false, admin: false };
const eu = (permissoes: Record<string, object>): EuNoPdv => ({
  pessoa: { id: "p1", nome: "Atendente de Teste" }, papel: null, contaDoErpId: null,
  permissoes: Object.fromEntries(Object.entries(permissoes).map(([chave, p]) => [chave, { ...NADA, ...p }])) as EuNoPdv["permissoes"],
});

const cupom: CupomDoDia = {
  id: "n1", chave: "35261200000000000000650010000000101000000107", numero: 10, serie: 1, homologacao: true, estado: "AUTORIZADA",
  valor: "31.84", emitidaEm: "2026-12-08T22:15:00Z", autorizadaEm: "2026-12-08T22:15:02Z", motivo: null, turno: 2, mesa: 12, comanda: 40,
  parte: null, consumidor: null, cancelavelAte: new Date(Date.now() + 600_000).toISOString(), ocorrenciaRegistrada: false, transmitirAte: null,
};

beforeEach(() => {
  vi.mocked(pdv.caixas).mockResolvedValue({ turno: { id: "t1", status: "ABERTO" }, caixas: [] } as never);
  vi.mocked(pdv.pendenciasFiscais).mockResolvedValue({ pendentes: [], lacunas: [], semExplicacao: [], contingencias: [], substituicoes: [], limiteAtingido: false });
  vi.mocked(pdv.cuponsDoDia).mockResolvedValue({
    dia: "2026-12-08", cupons: [cupom], limiteAtingido: false,
    totais: { autorizadas: 1, valorAutorizado: "31.84", pendentes: 0, recusadas: 0, canceladas: 0 },
  });
});
afterEach(() => vi.clearAllMocks());

const abrir = () => render(<CaixaNoAparelho turnoId="t1" euId="p1" diaDoTurno="2026-12-08" />);

describe("Caixa no aparelho › Cupons", () => {
  test("quem aprova o fiscal vê os cupons do dia do turno e o botão de cancelar", async () => {
    vi.mocked(aparelhoPdv.pessoa).mockResolvedValue(eu({ "pdv-turno": { view: true, create: true }, "pdv-fiscal": { view: true, approve: true } }));
    abrir();
    fireEvent.click(await screen.findByRole("tab", { name: "Cupons" }));
    expect(await screen.findByRole("button", { name: "Cancelar o cupom 10" })).toBeInTheDocument();
    expect(pdv.cuponsDoDia).toHaveBeenCalledWith("2026-12-08");
  });

  test("sem o fiscal, lista e reimprime, sem cancelar", async () => {
    vi.mocked(aparelhoPdv.pessoa).mockResolvedValue(eu({ "pdv-turno": { view: true } }));
    abrir();
    fireEvent.click(await screen.findByRole("tab", { name: "Cupons" }));
    expect(await screen.findByRole("button", { name: "Reimprimir o cupom 10" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancelar o cupom 10" })).not.toBeInTheDocument();
  });

  test("sem ver o turno do caixa não há aba de cupons", async () => {
    vi.mocked(aparelhoPdv.pessoa).mockResolvedValue(eu({ pdv: { view: true } }));
    abrir();
    await waitFor(() => expect(aparelhoPdv.pessoa).toHaveBeenCalled());
    await waitFor(() => expect(pdv.caixas).toHaveBeenCalled());
    expect(screen.queryByRole("tab", { name: "Cupons" })).not.toBeInTheDocument();
  });
});
