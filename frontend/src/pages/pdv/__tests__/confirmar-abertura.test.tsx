// Turno aberto pelo atendente com "o gestor confirma depois": fica sinalizado até quem confere caixa confirmar.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, test, vi } from "vitest";

import { pdv } from "../../../api/pdv";
import { TurnoDoCaixa } from "../TurnoDoCaixa";

let podeConferir = true;
vi.mock("../useEuNoPdv", async (original) => ({
  ...(await original<typeof import("../useEuNoPdv")>()),
  useEuNoPdv: () => ({ eu: { pessoa: { id: "g1" } }, pode: (_c: string, acao: string) => (acao === "approve" ? podeConferir : true), erro: null, carregando: false, recarregar: () => undefined }),
}));

const turno = { id: "t1", numero: 1, dataOperacional: "2026-01-05" };
const abertura = (extra: object) => ({ regra: "ATENDENTE_CONFIRMA", abertoPor: "Atendente A", confirmadoPor: null, confirmadoEm: null, aguardaConfirmacao: true, ...extra });
const resumo = (a: object) => ({
  turno: { ...turno, status: "ABERTO", modoCaixa: "FIXO", abertoEm: "2026-01-05T13:00:00Z", fechadoEm: null, liberadoComDiaAberto: false, motivoLiberacao: null, abertura: a },
  valoresOcultos: false, totalVendido: "0.00", pedidosFechados: 0, pedidosAbertos: 0, caixasAbertos: 1, porForma: null, movimentos: [],
});

function preparar(a: object) {
  vi.spyOn(pdv, "estado").mockResolvedValue({ hoje: "2026-01-05", turno: { ...turno, modoCaixa: "FIXO", abertoEm: "2026-01-05T13:00:00Z" }, turnosEmConferencia: [], turnosFechados: [] } as never);
  vi.spyOn(pdv, "resumoDoTurno").mockResolvedValue(resumo(a) as never);
  vi.spyOn(pdv, "caixas").mockResolvedValue({ turno: { id: "t1", modoCaixa: "FIXO", status: "ABERTO" }, podeConferir: true, caixas: [] } as never);
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); podeConferir = true; });

describe("turno provisório", () => {
  test("quem confere vê o aviso com quem abriu e confirma com um toque", async () => {
    preparar(abertura({}));
    const confirmar = vi.spyOn(pdv, "confirmarTurno").mockResolvedValue(resumo(abertura({ aguardaConfirmacao: false })) as never);
    render(<MemoryRouter><TurnoDoCaixa noAparelho /></MemoryRouter>);
    expect(await screen.findByText(/Aberto por Atendente A sem o gestor/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Confirmar o turno" }));
    await waitFor(() => expect(confirmar).toHaveBeenCalledWith("t1"));
  });

  test("quem não confere vê o aviso, mas não o botão", async () => {
    podeConferir = false;
    preparar(abertura({}));
    render(<MemoryRouter><TurnoDoCaixa noAparelho /></MemoryRouter>);
    expect(await screen.findByText(/Aberto por Atendente A sem o gestor/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Confirmar o turno" })).toBeNull();
    expect(screen.getByText(/Chame o gestor/)).toBeTruthy();
  });

  test("confirmado, o aviso some e o resumo diz quem abriu e quem confirmou", async () => {
    preparar(abertura({ aguardaConfirmacao: false, confirmadoPor: "Gerente", confirmadoEm: "2026-01-05T14:00:00Z" }));
    render(<MemoryRouter><TurnoDoCaixa noAparelho /></MemoryRouter>);
    expect(await screen.findByText(/Aberto por Atendente A, confirmado por Gerente/)).toBeTruthy();
    expect(screen.queryByText("Turno aguardando confirmação")).toBeNull();
  });
});
