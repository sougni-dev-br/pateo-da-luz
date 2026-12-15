import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LinhaExperiencia } from "../../../api/experiencia";

vi.mock("../../../api/experiencia", () => ({
  getExperiencias: vi.fn(), getIndicadoresExperiencia: vi.fn(), salvarAvaliacaoExperiencia: vi.fn(), salvarPrazosExperiencia: vi.fn(),
}));
vi.mock("../../../context/SessionContext", () => ({ useSession: () => ({ user: { id: "u1", role: "ADMIN" } }) }));
const permissoes = vi.hoisted(() => ({ editar: true }));
vi.mock("../../../lib/permissions", () => ({ hasPermission: (_u: unknown, _m: string, acao: string) => acao !== "edit" || permissoes.editar }));

import { getExperiencias, getIndicadoresExperiencia, salvarAvaliacaoExperiencia } from "../../../api/experiencia";
import { HideValuesProvider } from "../../../design-system/context/HideValuesContext";
import { Experiencia } from "../Experiencia";

// Pessoa fictícia na prorrogação, a 10 dias do fim.
const linha: LinhaExperiencia = {
  employeeId: "p1", nome: "Maria Exemplo", apelido: null, cargo: "Cozinheira", setor: null, 
  inicio: "2026-09-17", dias1: 45, dias2: 45, dispensado: false, observacao: null, ajustado: false,
  situacao: "DECIDIR", etapa: 2, decisao: null, fim: "2026-12-15", fim1: "2026-10-31", fim2: "2026-12-15", decidirAte: "2026-12-15",
  saidaAnterior: null, diasRestantes: 10, diasAntesDoRegistro: 30, indenizacaoSeDesligarHoje: 433.33, desligamento: null, avaliacoes: [], desfecho: null, seguiuSemDecisao: false,
  proximo: { data: "2026-12-15", etapa: 2, decidirAte: "2026-12-15", faltam: 10, ultimo: true, depois: null, assinarAte: null },
};

beforeEach(() => {
  vi.clearAllMocks();
  permissoes.editar = true;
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
    expect(screen.getByText("faltam 10 dias")).toBeTruthy();
    expect(screen.getByText("Efetivar ou encerrar")).toBeTruthy();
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

  it("junta os prazos por data, do mais próximo ao mais distante, e deixa o que passou para consulta", async () => {
    const amanha = { ...linha, employeeId: "p2", nome: "Joao Exemplo", proximo: { data: "2026-12-06", etapa: 1 as const, decidirAte: "2026-12-06", faltam: 1, ultimo: false, depois: "2027-01-20", assinarAte: null } };
    const passada = { ...linha, employeeId: "p3", nome: "Ana Exemplo", situacao: "VENCIDO" as const, diasRestantes: -3, fim: "2026-12-02", proximo: null, desfecho: { texto: "Saiu em 02/12/2026, durante a prorrogação, antes do fim.", rescisao: "PENDENTE" as const } };
    vi.mocked(getExperiencias).mockResolvedValue({ hoje: "2026-12-05", linhas: [passada, linha, amanha], fora: [] });
    render(<HideValuesProvider><MemoryRouter><Experiencia /></MemoryRouter></HideValuesProvider>);
    await screen.findByText("Prazos que não podemos perder");
    expect(screen.getAllByRole("region", { name: /Prazo de/ }).map((r) => r.getAttribute("aria-label")))
      .toEqual(["Prazo de 06/12/2026", "Prazo de 15/12/2026"]);
    expect(screen.getByText("é amanhã")).toBeTruthy();
    expect(screen.getByText("Prorrogar ou encerrar")).toBeTruthy();
    expect(screen.getByText(/Depois: 20\/01\/2027/)).toBeTruthy();
    expect(screen.getByText("Último prazo")).toBeTruthy();
    expect(screen.getByText(/Depois: 20\/01\/2027 \(último prazo\)/)).toBeTruthy();
    const consulta = screen.getByRole("button", { name: /Ana Exemplo/ }).closest("details");
    expect(consulta?.textContent).toContain("Consulta");
    expect(consulta?.textContent).toContain("Saiu em 02/12/2026");
    expect(consulta?.textContent).toContain("Rescisão ainda não lançada.");
  });

  it("prorrogação já decidida aparece no último prazo, com o lembrete da assinatura", async () => {
    const decidida = { ...linha, decisao: "PRORROGAR" as const, proximo: { data: "2027-01-29", etapa: 2 as const, decidirAte: "2027-01-29", faltam: 45, ultimo: true, depois: null, assinarAte: "2026-12-15" } };
    vi.mocked(getExperiencias).mockResolvedValue({ hoje: "2026-12-15", linhas: [decidida], fora: [] });
    render(<HideValuesProvider><MemoryRouter><Experiencia /></MemoryRouter></HideValuesProvider>);
    expect(await screen.findByText("29/01/2027")).toBeTruthy();
    expect(screen.getByText("Efetivar ou encerrar")).toBeTruthy();
    expect(screen.getByText(/documento precisa estar assinado até 15\/12\/2026/)).toBeTruthy();
  });

  it("quem só pode ver não tem botões de gravar e vê 'sem acesso' no que é de outro módulo", async () => {
    permissoes.editar = false;
    vi.mocked(getIndicadoresExperiencia).mockResolvedValue({ de: "2026-09-17", ate: "2026-12-05", faltas: [], atestados: null, atrasos: null, ocorrencias: null });
    await abrir();
    expect(await screen.findAllByText("sem acesso")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Salvar avaliação" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Ajustar prazos" })).toBeNull();
  });

  it("falha ao abrir mostra o erro e deixa tentar de novo", async () => {
    vi.mocked(getExperiencias).mockRejectedValueOnce(new Error("Sem conexão"));
    render(<HideValuesProvider><MemoryRouter><Experiencia /></MemoryRouter></HideValuesProvider>);
    expect(await screen.findByText("Sem conexão")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByText("Prazos que não podemos perder")).toBeTruthy();
  });
});
