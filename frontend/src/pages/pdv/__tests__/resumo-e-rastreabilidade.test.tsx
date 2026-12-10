import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { pdv, type ConfiguracaoDoResumo, type EventoDaTrilha, type OpcoesDaTrilha } from "../../../api/pdv";
import { HistoricoDaConta, linhaDoEvento } from "../HistoricoDaConta";
import { Rastreabilidade } from "../Rastreabilidade";
import { ResumoDoPdv, telefoneLegivel } from "../ResumoDoPdv";
import { ResumosEnviados } from "../ResumosEnviados";

const config: ConfiguracaoDoResumo = {
  limiteAlertaDiferenca: "5.00", whatsappReal: false,
  pessoas: [{ id: "u1", nome: "Pessoa A" }],
  destinatarios: [{ id: "d1", nome: "Gerência", canal: "WHATSAPP", destino: "5511988887777", recebeTurno: true, recebeDia: false, ativo: true }],
};
const evento = (e: Partial<EventoDaTrilha>): EventoDaTrilha => ({
  id: "e1", em: "2026-12-07T22:42:00.000Z", hora: "19:42", tipo: "ITEM_LANCADO", acao: "lançou", detalhe: "2× Prato executivo",
  operador: "Atendente B", supervisor: null, terminal: "PC do salão", forma: "SENHA_PDV", turnoId: "t1", caixaId: null, pedidoId: "p1", ...e,
});
const opcoes: OpcoesDaTrilha = {
  turnos: [{ id: "t1", numero: 1, status: "FECHADO" }],
  caixas: [{ id: "c1", turnoId: "t1", nome: "Caixa principal" }],
  pessoas: [{ id: "u1", nome: "Atendente B" }], terminais: [{ id: "tm1", nome: "PC do salão" }],
  tipos: [{ tipo: "ITEM_LANCADO", acao: "lançou" }, { tipo: "SANGRIA", acao: "fez sangria" }],
};

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: {
    configuracaoDoResumo: vi.fn(async () => config),
    salvarDestinatario: vi.fn(async () => config),
    testarDestinatario: vi.fn(async () => ({ status: "SIMULADO", erro: null })),
    salvarLimiteDeAlerta: vi.fn(async () => config),
    historicoDaConta: vi.fn(async () => [evento({}), evento({ id: "e2", tipo: "DESCONTO", acao: "deu desconto", detalhe: "R$ 5,00 · cortesia", supervisor: "Gerente C" })]),
    trilha: vi.fn(async () => ({ eventos: [evento({})], proximo: "e1" })),
    opcoesDaTrilha: vi.fn(async () => opcoes),
    baixarTrilha: vi.fn(async () => undefined),
    enviosDoTurno: vi.fn(async () => ({
      turnoFechado: true, dia: "2026-12-07", diaFechado: true,
      turno: [{ id: "x1", tipo: "TURNO", canal: "WHATSAPP", destinatario: "Gerência", status: "FALHOU", tentativas: 2, erro: "sem conexão", enviadoEm: null, atualizadoEm: "2026-12-07T23:00:00.000Z" }],
      doDia: [],
    })),
    reenviarResumo: vi.fn(async () => ({ turnoFechado: true, dia: "2026-12-07", diaFechado: true, turno: [], doDia: [] })),
    enviarResumoDoDia: vi.fn(async () => []),
  },
}));

afterEach(() => vi.clearAllMocks());

describe("Cadastros › Resumo", () => {
  test("sem administrar os cadastros, não carrega nada e explica", () => {
    render(<ResumoDoPdv podeGerir={false} />);
    expect(screen.getByText(/Só quem administra os cadastros/)).toBeTruthy();
    expect(pdv.configuracaoDoResumo).not.toHaveBeenCalled();
  });

  test("lista o telefone legível, avisa do modo simulado e envia teste", async () => {
    render(<ResumoDoPdv podeGerir />);
    expect(await screen.findByText(/\(11\) 98888-7777/)).toBeTruthy();
    expect(screen.getByText(/modo simulado/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Enviar teste para Gerência" }));
    expect(await screen.findByText(/Teste para Gerência: simulado/)).toBeTruthy();
  });

  test("novo destinatário: exige ao menos um resumo e manda o canal escolhido", async () => {
    render(<ResumoDoPdv podeGerir />);
    fireEvent.click(await screen.findByRole("button", { name: "Novo" }));
    fireEvent.change(screen.getByLabelText(/^Nome/), { target: { value: "Dono" } });
    fireEvent.click(screen.getByLabelText("WhatsApp"));
    fireEvent.change(screen.getByLabelText("Telefone (WhatsApp)"), { target: { value: "(11) 97777-6666" } });
    fireEvent.click(screen.getByRole("switch", { name: "Resumo de cada turno" }));
    fireEvent.click(screen.getByRole("switch", { name: "Resumo do dia" }));
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(await screen.findByText(/ao menos um resumo/)).toBeTruthy();
    fireEvent.click(screen.getByRole("switch", { name: "Resumo do dia" }));
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(pdv.salvarDestinatario).toHaveBeenCalledWith(null, {
      nome: "Dono", canal: "WHATSAPP", destino: "(11) 97777-6666", recebeTurno: false, recebeDia: true, ativo: true,
    }));
  });

  test("limite de alerta vai em texto com 2 casas", async () => {
    render(<ResumoDoPdv podeGerir />);
    fireEvent.change(await screen.findByLabelText(/^Diferença acima de/), { target: { value: "7,5" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar limite" }));
    await waitFor(() => expect(pdv.salvarLimiteDeAlerta).toHaveBeenCalledWith("7.50"));
  });

  test("telefoneLegivel formata celular e fixo", () => {
    expect(telefoneLegivel("5511988887777")).toBe("(11) 98888-7777");
    expect(telefoneLegivel("551133334444")).toBe("(11) 3333-4444");
  });
});

describe("histórico da conta e rastreabilidade", () => {
  test("histórico só carrega quando abre, com quem fez, terminal e quem autorizou", async () => {
    render(<HistoricoDaConta pedidoId="p1" />);
    expect(pdv.historicoDaConta).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Ver o histórico/ }));
    expect(await screen.findByText("Atendente B lançou 2× Prato executivo")).toBeTruthy();
    expect(screen.getByText("Atendente B deu desconto R$ 5,00 · cortesia (autorizado por Gerente C)")).toBeTruthy();
    expect(screen.getAllByText("PC do salão")).toHaveLength(2);
  });

  test("linhaDoEvento sem operador usa 'Sistema'", () => {
    expect(linhaDoEvento(evento({ operador: null, acao: "resumo enviado", detalhe: "" }))).toBe("Sistema resumo enviado");
  });

  test("rastreabilidade busca o dia, filtra, carrega mais e baixa o CSV com os mesmos filtros", async () => {
    render(<Rastreabilidade />);
    expect(await screen.findByText("2× Prato executivo")).toBeTruthy();
    const dia = (vi.mocked(pdv.trilha).mock.calls[0][0]).dia;
    expect(dia).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await screen.findByRole("option", { name: "fez sangria" });
    fireEvent.change(screen.getByLabelText("Ação"), { target: { value: "SANGRIA" } });
    await waitFor(() => expect(pdv.trilha).toHaveBeenLastCalledWith({ dia, tipo: "SANGRIA" }));
    fireEvent.click(screen.getByRole("button", { name: "Carregar mais" }));
    await waitFor(() => expect(pdv.trilha).toHaveBeenLastCalledWith({ dia, tipo: "SANGRIA" }, "e1"));
    fireEvent.click(screen.getByRole("button", { name: "Baixar CSV" }));
    await waitFor(() => expect(pdv.baixarTrilha).toHaveBeenCalledWith({ dia, tipo: "SANGRIA" }));
  });

  test("no aparelho a rastreabilidade não oferece CSV (o download é do ERP)", async () => {
    render(<Rastreabilidade semCsv />);
    expect(await screen.findByText("2× Prato executivo")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Baixar CSV" })).toBeNull();
  });

  test("resumos e rastreabilidade abrem no dia operacional do turno aberto", async () => {
    const { unmount } = render(<ResumosEnviados podeReenviar={false} diaDoTurno="2026-12-07" />);
    await waitFor(() => expect(pdv.opcoesDaTrilha).toHaveBeenCalledWith("2026-12-07"));
    expect(screen.getByLabelText("Dia")).toHaveValue("2026-12-07");
    unmount();
    render(<Rastreabilidade diaDoTurno="2026-12-07" />);
    await waitFor(() => expect(pdv.trilha).toHaveBeenLastCalledWith({ dia: "2026-12-07" }));
    expect(screen.getByLabelText("Dia")).toHaveValue("2026-12-07");
  });

  test("resumos enviados: mostra a falha e reenvia só para quem confere", async () => {
    const { unmount } = render(<ResumosEnviados podeReenviar={false} />);
    expect(await screen.findByText(/falhou \(2 tentativas\)/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reenviar resumo" })).toBeNull();
    unmount();
    render(<ResumosEnviados podeReenviar />);
    fireEvent.click(await screen.findByRole("button", { name: "Reenviar resumo" }));
    await waitFor(() => expect(pdv.reenviarResumo).toHaveBeenCalledWith("t1"));
    fireEvent.click(screen.getByRole("button", { name: "Enviar resumo do dia" }));
    await waitFor(() => expect(pdv.enviarResumoDoDia).toHaveBeenCalled());
  });
});
