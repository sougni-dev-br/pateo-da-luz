import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LinhaExperiencia } from "../../../api/experiencia";

vi.mock("../../../api/experiencia", () => ({
  getExperiencias: vi.fn(), getIndicadoresExperiencia: vi.fn(), salvarAvaliacaoExperiencia: vi.fn(), salvarPrazosExperiencia: vi.fn(),
}));
vi.mock("../../../context/SessionContext", () => ({ useSession: () => ({ user: { id: "u1", role: "ADMIN" } }) }));
vi.mock("../../../lib/permissions", () => ({ hasPermission: () => true }));

import { getExperiencias, getIndicadoresExperiencia, salvarAvaliacaoExperiencia } from "../../../api/experiencia";
import { HideValuesProvider } from "../../../design-system/context/HideValuesContext";
import { Experiencia } from "../Experiencia";
import { marcasDaBarra } from "../experiencia/experienciaTela";

// Pessoa fictícia na prorrogação, a 10 dias do fim.
const linha: LinhaExperiencia = {
  employeeId: "p1", nome: "Maria Exemplo", apelido: null, cargo: "Cozinheira", setor: null, tipo: "REGISTRADO",
  inicio: "2026-09-17", dias1: 45, dias2: 45, dispensado: false, observacao: null, ajustado: false,
  situacao: "DECIDIR", etapa: 2, decisao: null, fim: "2026-12-15", fim1: "2026-10-31", fim2: "2026-12-15", decidirAte: "2026-12-15",
  saidaAnterior: null, diasRestantes: 10, diasAntesDoRegistro: 30, indenizacaoSeDesligarHoje: 433.33, desligamento: null, avaliacoes: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getExperiencias).mockResolvedValue({ hoje: "2026-12-05", linhas: [linha], fora: [] });
  vi.mocked(getIndicadoresExperiencia).mockResolvedValue({ de: "2026-09-17", ate: "2026-12-05", faltas: ["2026-10-20"], atestados: [], atrasos: null, ocorrencias: [] });
  vi.mocked(salvarAvaliacaoExperiencia).mockResolvedValue(linha);
});

const abrir = async () => {
  render(<HideValuesProvider><MemoryRouter><Experiencia /></MemoryRouter></HideValuesProvider>);
  fireEvent.click(await screen.findByRole("button", { name: /Maria Exemplo/ }));
};
afterEach(cleanup);

describe("Experiência", () => {
  it("mostra o prazo, o trabalho anterior ao registro e que não há ponto para afirmar zero atrasos", async () => {
    await abrir();
    expect(screen.getByText("10 dias · termina em 15/12/2026")).toBeTruthy();
    expect(screen.getByText(/30 dias de trabalho antes de 17\/09\/2026/)).toBeTruthy();
    expect(await screen.findByText("sem ponto")).toBeTruthy();
  });

  it("não continuar exige motivo antes de gravar", async () => {
    await abrir();
    fireEvent.click(screen.getByRole("radio", { name: "Não continuar" }));
    const salvar = screen.getByRole("button", { name: "Salvar avaliação" }) as HTMLButtonElement;
    expect(salvar.disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: "Motivo (obrigatório)" }), { target: { value: "Faltas repetidas" } });
    fireEvent.click(salvar);
    expect(salvarAvaliacaoExperiencia).toHaveBeenCalledWith("p1", 2, expect.objectContaining({ decisao: "ENCERRAR", comentario: "Faltas repetidas" }));
  });

  it("o que foi digitado continua lá depois de fechar e reabrir a pessoa", async () => {
    await abrir();
    fireEvent.change(screen.getByRole("textbox", { name: "Observações" }), { target: { value: "Chega cedo" } });
    fireEvent.click(screen.getByRole("button", { name: /Maria Exemplo/ }));
    fireEvent.click(screen.getByRole("button", { name: /Maria Exemplo/ }));
    expect((screen.getByRole("textbox", { name: "Observações" }) as HTMLTextAreaElement).value).toBe("Chega cedo");
  });

  it("o erro ao gravar aparece dentro do cartão da pessoa", async () => {
    vi.mocked(salvarAvaliacaoExperiencia).mockRejectedValue(new Error("Falha de rede"));
    await abrir();
    fireEvent.click(screen.getByRole("button", { name: "Salvar avaliação" }));
    const alerta = await screen.findByText("Falha de rede");
    expect(alerta.closest("li")?.textContent).toContain("Maria Exemplo");
  });

  it("decisão que o contrato não oferece mais não trava a gravação", async () => {
    const velha = { etapa: 2 as const, pontualidade: null, qualidade: null, equipe: null, postura: null, comentario: null, decisao: "PRORROGAR" as const, autor: null, em: "2026-12-01T12:00:00.000Z" };
    vi.mocked(getExperiencias).mockResolvedValue({ hoje: "2026-12-05", linhas: [{ ...linha, avaliacoes: [velha] }], fora: [] });
    await abrir();
    fireEvent.click(screen.getByRole("button", { name: "Salvar avaliação" }));
    expect(salvarAvaliacaoExperiencia).toHaveBeenCalledWith("p1", 2, expect.objectContaining({ decisao: null }));
  });

  it("a barra mostra o que já passou dos 90 dias e a divisa dos 45", () => {
    expect(marcasDaBarra(linha)).toEqual({ andado: (80 / 90) * 100, divisa: 50 });
  });
});
