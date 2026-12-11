// Atualização do PDV na tela (plano U3): o aviso discreto, o painel do gestor e o prazo.
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";

import type { PainelDeAtualizacao } from "../../../api/pdv";
import { AtualizacaoDoPdv, AvisoDoPrazo } from "../AtualizacaoDoPdv";
import { dataEmPortugues, situacaoDoPrazo, useAvisoDeAtualizacao } from "../avisoDeAtualizacao";

const api = vi.hoisted(() => ({ aviso: vi.fn(), painel: vi.fn(), procurar: vi.fn(), aplicar: vi.fn(), dispensarResultado: vi.fn() }));
vi.mock("../../../api/pdv", async (original) => ({ ...(await original<typeof import("../../../api/pdv")>()), atualizacaoDoPdv: api }));

const emDia: PainelDeAtualizacao = {
  aplicacaoLigada: true, emAndamento: false, resultado: null, ativa: true, problema: null, versaoInstalada: "1.0.0", canal: "estavel", ultimaProcura: "2027-01-11T09:00:00.000Z", ultimoErro: null, disponivel: null, condicoes: null,
};
const comNova: PainelDeAtualizacao = {
  ...emDia,
  disponivel: { versao: "1.2.0", canal: "estavel", publicadaEm: "2027-01-10T12:00:00.000Z", mudancas: ["Relatório novo", "Conserto da impressora"], tamanho: 1024 },
  condicoes: { pode: false, itens: [
    { id: "turno", ok: false, texto: "O turno de caixa precisa estar fechado." },
    { id: "notas", ok: true, texto: "Nenhuma nota fiscal pendente." },
  ] },
};

beforeEach(() => { vi.clearAllMocks(); });

describe("prazo da atualização obrigatória", () => {
  test.each([
    [undefined, "sem-prazo", null],
    ["2027-03-20", "no-prazo", 19],
    ["2027-03-08", "ultimos-dias", 7],
    ["2027-03-01", "ultimos-dias", 0],
    ["2027-02-28", "vencido", -1],
  ])("limite %s vira %s", (limite, situacao, dias) => {
    expect(situacaoDoPrazo(limite, "2027-03-01")).toEqual({ situacao, diasRestantes: dias });
  });

  test("o aviso é discreto longe do prazo, forte nos últimos dias e diz o que acontece depois", () => {
    const { rerender } = render(<AvisoDoPrazo limite="2027-03-20" hoje="2027-03-01" />);
    expect(screen.getByText("Atualização obrigatória até 20/03/2027: faltam 19 dias")).toBeInTheDocument();
    rerender(<AvisoDoPrazo limite="2027-03-02" hoje="2027-03-01" />);
    expect(screen.getByText("Atualização obrigatória até 02/03/2027: falta 1 dia")).toBeInTheDocument();
    rerender(<AvisoDoPrazo limite="2027-02-20" hoje="2027-03-01" />);
    expect(screen.getByText("O prazo desta atualização venceu em 20/02/2027")).toBeInTheDocument();
    expect(screen.getByText(/emissão de notas pode ser recusada/)).toBeInTheDocument();
  });

  test("sem prazo, nada aparece", () => {
    const { container } = render(<AvisoDoPrazo limite={undefined} />);
    expect(container).toBeEmptyDOMElement();
  });

  test("a data sai em português", () => expect(dataEmPortugues("2027-01-10T12:00:00.000Z")).toBe("10/01/2027"));
});

describe("aviso para quem opera", () => {
  test("lê o aviso do servidor", async () => {
    api.aviso.mockResolvedValue({ disponivel: true, versao: "1.2.0", obrigatoriaAte: null });
    const { result } = renderHook(() => useAvisoDeAtualizacao());
    await waitFor(() => expect(result.current).toEqual({ disponivel: true, versao: "1.2.0", obrigatoriaAte: null }));
  });

  test("se o servidor não responde, fica sem aviso", async () => {
    api.aviso.mockRejectedValue(new Error("fora"));
    const { result } = renderHook(() => useAvisoDeAtualizacao());
    await act(async () => { await Promise.resolve(); });
    expect(result.current).toBeNull();
  });
});

describe("painel do gestor", () => {
  test("em dia: diz a versão e que não há nada novo", async () => {
    api.painel.mockResolvedValue(emDia);
    render(<AtualizacaoDoPdv />);
    expect(await screen.findByText(/mais recente que a loja conhece/)).toBeInTheDocument();
    expect(screen.getByText("1.0.0")).toBeInTheDocument();
    expect(screen.queryByText(/Atualização disponível/)).toBeNull();
  });

  test("versão nova: mostra o que mudou e qual condição não está atendida", async () => {
    api.painel.mockResolvedValue(comNova);
    render(<AtualizacaoDoPdv />);
    expect(await screen.findByText("Atualização disponível: 1.2.0")).toBeInTheDocument();
    expect(screen.getByText("Relatório novo")).toBeInTheDocument();
    expect(screen.getByText("Conserto da impressora")).toBeInTheDocument();
    expect(screen.getByLabelText("pendente").closest("li")).toHaveTextContent("O turno de caixa precisa estar fechado.");
    expect(screen.getByLabelText("em ordem").closest("li")).toHaveTextContent("Nenhuma nota fiscal pendente.");
    // Com uma condição pendente, o botão existe mas não deixa tocar.
    expect(screen.getByRole("button", { name: "Atualizar agora" })).toBeDisabled();
  });

  const pronta: PainelDeAtualizacao = { ...comNova, condicoes: { pode: true, itens: [{ id: "turno", ok: true, texto: "Turno de caixa fechado." }] } };

  test("Atualizar agora pede confirmação, avisa o que acontece e pede a troca da versão vista", async () => {
    api.painel.mockResolvedValueOnce(pronta).mockResolvedValue({ ...pronta, emAndamento: true });
    api.aplicar.mockResolvedValue({ ok: true });
    render(<AtualizacaoDoPdv />);
    fireEvent.click(await screen.findByRole("button", { name: "Atualizar agora" }));
    expect(screen.getByText(/fora do ar/)).toBeInTheDocument();
    expect(screen.getByText(/volta sozinho para a versão 1\.0\.0/)).toBeInTheDocument();
    expect(api.aplicar).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Sim, atualizar" }));

    await waitFor(() => expect(api.aplicar).toHaveBeenCalledWith("1.2.0"));
    expect(await screen.findByText("Atualizando, aguarde")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Atualizar agora" })).toBeNull();
  });

  test("Agora não fecha a confirmação sem pedir nada", async () => {
    api.painel.mockResolvedValue(pronta);
    render(<AtualizacaoDoPdv />);
    fireEvent.click(await screen.findByRole("button", { name: "Atualizar agora" }));
    fireEvent.click(screen.getByRole("button", { name: "Agora não" }));
    expect(screen.getByRole("button", { name: "Atualizar agora" })).toBeInTheDocument();
    expect(api.aplicar).not.toHaveBeenCalled();
  });

  test("se o servidor recusa, mostra o motivo e a confirmação continua", async () => {
    api.painel.mockResolvedValue(pronta);
    api.aplicar.mockRejectedValue(new Error("O turno de caixa precisa estar fechado."));
    render(<AtualizacaoDoPdv />);
    fireEvent.click(await screen.findByRole("button", { name: "Atualizar agora" }));
    fireEvent.click(screen.getByRole("button", { name: "Sim, atualizar" }));
    expect(await screen.findByText(/turno de caixa precisa estar fechado/)).toBeInTheDocument();
  });

  test("sem atualizador instalado, não oferece o botão e diz por quê", async () => {
    api.painel.mockResolvedValue({ ...pronta, aplicacaoLigada: false });
    render(<AtualizacaoDoPdv />);
    expect(await screen.findByText(/ainda não tem o atualizador instalado/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Atualizar agora" })).toBeNull();
  });

  test("mostra como terminou a última atualização e deixa dispensar", async () => {
    const voltou = { versao: "1.2.0", resultado: "voltou" as const, motivo: "A versão nova não ficou saudável depois de ligada. A loja voltou para a versão 1.0.0.", em: "2027-01-11T09:00:00.000Z" };
    api.painel.mockResolvedValue({ ...emDia, resultado: voltou });
    api.dispensarResultado.mockResolvedValue({ ok: true });
    render(<AtualizacaoDoPdv />);
    expect(await screen.findByText("A atualização para 1.2.0 não deu certo")).toBeInTheDocument();
    expect(screen.getByText(/A loja voltou para a versão 1\.0\.0/)).toBeInTheDocument();
    api.painel.mockResolvedValue(emDia);
    fireEvent.click(screen.getByRole("button", { name: "Entendi" }));
    await waitFor(() => expect(screen.queryByText("A atualização para 1.2.0 não deu certo")).toBeNull());
    expect(api.dispensarResultado).toHaveBeenCalledTimes(1);
  });

  test("durante a troca, acompanha em silêncio mesmo se o servidor sumir por uns instantes", async () => {
    vi.useFakeTimers();
    try {
      api.painel.mockResolvedValueOnce({ ...pronta, emAndamento: true }).mockRejectedValueOnce(new Error("sem conexão")).mockResolvedValue({ ...emDia, resultado: { versao: "1.2.0", resultado: "atualizada", motivo: "A loja está na versão 1.2.0.", em: "2027-01-11T09:05:00.000Z" } });
      render(<AtualizacaoDoPdv />);
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(screen.getByText("Atualizando, aguarde")).toBeInTheDocument();
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      expect(screen.getByText("Atualizando, aguarde")).toBeInTheDocument();
      expect(screen.queryByText(/sem conexão/)).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      expect(screen.getByText("Atualizada para a versão 1.2.0")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  test("sem endereço configurado, explica e não oferece procurar", async () => {
    api.painel.mockResolvedValue({ ...emDia, ativa: false, problema: "PDV_ATUALIZACAO_URL precisa ser um endereço https, sem usuário e senha." });
    render(<AtualizacaoDoPdv />);
    expect(await screen.findByText("A atualização pela internet não está ligada nesta loja")).toBeInTheDocument();
    expect(screen.getByText(/precisa ser um endereço https/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /procurar agora/i })).toBeNull();
  });

  test("Procurar agora atualiza a tela e mostra o erro da última procura", async () => {
    api.painel.mockResolvedValue(emDia);
    api.procurar.mockResolvedValue({ ...comNova, ultimoErro: "Não foi possível falar com o servidor de versões. Confira a internet da loja." });
    render(<AtualizacaoDoPdv />);
    fireEvent.click(await screen.findByRole("button", { name: "Procurar agora" }));
    expect(await screen.findByText("Atualização disponível: 1.2.0")).toBeInTheDocument();
    expect(screen.getByText("Na última procura não deu certo")).toBeInTheDocument();
    expect(screen.getByText(/servidor de versões/)).toBeInTheDocument();
    expect(api.procurar).toHaveBeenCalledTimes(1);
  });

  test("falha ao carregar: mostra o erro e deixa tentar de novo", async () => {
    api.painel.mockRejectedValueOnce(new Error("O servidor não respondeu.")).mockResolvedValueOnce(emDia);
    render(<AtualizacaoDoPdv />);
    expect(await screen.findByText(/O servidor não respondeu/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByText(/mais recente/)).toBeInTheDocument();
  });
});
