import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { pdv, type CupomDoDia, type CuponsDoDia as Dados, type PendenciasFiscais } from "../../../api/pdv";
import { cancelavelAgora, CuponsDoDia, ondeFoi, prazoDaContingencia } from "../CuponsDoDia";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: {
    cuponsDoDia: vi.fn(), danfeDoCupom: vi.fn(), pendenciasFiscais: vi.fn(), reenviarCupom: vi.fn(), baixarXmlDoCupom: vi.fn(),
    cancelarCupom: vi.fn(), cancelarPorSubstituicao: vi.fn(), ocorrenciaDoCupom: vi.fn(), supervisores: vi.fn(), refazerConta: vi.fn(),
  },
}));

const semPendencias: PendenciasFiscais = { pendentes: [], lacunas: [], semExplicacao: [], contingencias: [], substituicoes: [], limiteAtingido: false };
beforeEach(() => { vi.mocked(pdv.pendenciasFiscais).mockResolvedValue(semPendencias); });

const cupom = (p: Partial<CupomDoDia>): CupomDoDia => ({
  id: "n1", chave: "35261200000000000000650010000000101000000107", numero: 10, serie: 1, homologacao: false, estado: "AUTORIZADA", valor: "31.84", emitidaEm: "2026-12-08T22:15:00Z", autorizadaEm: "2026-12-08T22:15:02Z",
  motivo: null, turno: 2, mesa: 12, comanda: 40, parte: null, consumidor: null, cancelavelAte: null, ocorrenciaRegistrada: false, transmitirAte: null, ...p,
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
    expect(ondeFoi({ mesa: null, comanda: 7, parte: null })).toBe("Balcão · nº 7");
    expect(ondeFoi({ mesa: null, comanda: 27, cartao: 27, parte: null })).toBe("Comanda 27");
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

describe("Caixa › Cupons: reenviar, XML e pendências", () => {
  const doDia = () => dados([
    cupom({ id: "a", numero: 12 }),
    cupom({ id: "r", numero: 11, estado: "REJEITADA", motivo: "Rejeição: NCM inexistente" }),
    cupom({ id: "e", numero: 13, estado: "ENVIADA" }),
    cupom({ id: "d", numero: 9, estado: "DENEGADA" }),
  ], { autorizadas: 1, valorAutorizado: "31.84", recusadas: 2, pendentes: 1 });

  test("sem permissão, nem Reenviar nem XML aparecem", async () => {
    vi.mocked(pdv.cuponsDoDia).mockResolvedValue(doDia());
    render(<CuponsDoDia />);
    await screen.findByRole("button", { name: "Reimprimir o cupom 12" });
    expect(screen.queryByRole("button", { name: /Reenviar/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /XML/ })).not.toBeInTheDocument();
  });

  test("Reenviar só no recusado e no aguardando (denegado é com o contador); mostra o resultado e recarrega", async () => {
    vi.mocked(pdv.cuponsDoDia).mockResolvedValue(doDia());
    vi.mocked(pdv.reenviarCupom).mockResolvedValue({ situacao: "AUTORIZADA" });
    render(<CuponsDoDia podeReenviar />);
    await screen.findByRole("button", { name: "Reenviar o cupom 11 à SEFAZ" });
    expect(screen.getByRole("button", { name: "Reenviar o cupom 13 à SEFAZ" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reenviar o cupom 12 à SEFAZ" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reenviar o cupom 9 à SEFAZ" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Reenviar o cupom 11 à SEFAZ" }));
    expect(await screen.findByText("Cupom autorizado pela SEFAZ.")).toBeInTheDocument();
    expect(pdv.reenviarCupom).toHaveBeenCalledWith("r");
    await waitFor(() => expect(pdv.cuponsDoDia).toHaveBeenCalledTimes(2));
  });

  test("contingência: mostra o prazo, reimprime e oferece Transmitir; com a ocorrência registrada, não", async () => {
    vi.mocked(pdv.cuponsDoDia).mockResolvedValue(dados([
      cupom({ id: "c", numero: 14, estado: "CONTINGENCIA_PENDENTE", autorizadaEm: null, transmitirAte: "2099-12-10T02:59:59.999Z" }),
      cupom({ id: "x", numero: 15, estado: "CONTINGENCIA_PENDENTE", autorizadaEm: null, transmitirAte: "2099-12-10T02:59:59.999Z", ocorrenciaRegistrada: true }),
    ]));
    vi.mocked(pdv.reenviarCupom).mockResolvedValue({ situacao: "CONTINGENCIA" });
    render(<CuponsDoDia podeReenviar />);
    const transmitir = await screen.findByRole("button", { name: "Transmitir o cupom 14 à SEFAZ" });
    expect(screen.getByRole("button", { name: "Reimprimir o cupom 14" })).toBeInTheDocument();
    expect(screen.getAllByText(/transmitir até 09\/12/)).toHaveLength(1);
    expect(screen.getByText(/recusada pela SEFAZ · com o contador/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Transmitir o cupom 15 à SEFAZ" })).not.toBeInTheDocument();
    fireEvent.click(transmitir);
    expect(await screen.findByText(/segue em contingência/)).toBeInTheDocument();
    expect(pdv.reenviarCupom).toHaveBeenCalledWith("c");
  });

  test("prazo da contingência: vencido pede o contador; fora da contingência não há prazo", () => {
    const agora = Date.parse("2026-12-10T12:00:00Z");
    expect(prazoDaContingencia({ estado: "CONTINGENCIA_PENDENTE", transmitirAte: "2026-12-10T02:59:59.999Z", ocorrenciaRegistrada: false }, agora)).toMatch(/^prazo de transmissão vencido em 09\/12.*contador$/);
    expect(prazoDaContingencia({ estado: "AUTORIZADA", transmitirAte: "2026-12-10T02:59:59.999Z", ocorrenciaRegistrada: false }, agora)).toBeNull();
    // Recusada: sem prazo a cumprir; diz que está com o contador.
    expect(prazoDaContingencia({ estado: "CONTINGENCIA_PENDENTE", transmitirAte: "2026-12-10T02:59:59.999Z", ocorrenciaRegistrada: true }, agora)).toBe("recusada pela SEFAZ · com o contador");
  });

  test("XML só da nota autorizada, com o nome pela chave de acesso", async () => {
    vi.mocked(pdv.cuponsDoDia).mockResolvedValue(doDia());
    vi.mocked(pdv.baixarXmlDoCupom).mockResolvedValue(undefined);
    render(<CuponsDoDia podeBaixarXml />);
    fireEvent.click(await screen.findByRole("button", { name: "Baixar o XML do cupom 12" }));
    expect(screen.queryByRole("button", { name: "Baixar o XML do cupom 11" })).not.toBeInTheDocument();
    await waitFor(() => expect(pdv.baixarXmlDoCupom).toHaveBeenCalledWith(expect.objectContaining({ id: "a", chave: expect.stringMatching(/^35\d{42}$/) })));
  });

  test("pendência de outro dia leva ao dia; lacunas e números sem nota aparecem", async () => {
    vi.mocked(pdv.cuponsDoDia).mockResolvedValue(dados([]));
    vi.mocked(pdv.pendenciasFiscais).mockResolvedValue({
      pendentes: [{ dia: "2026-12-05", quantidade: 2 }, { dia: "2026-12-08", quantidade: 1 }],
      lacunas: [{ serie: 1, numero: 7, homologacao: false, motivo: "DENEGADA", observacao: "302 Uso Denegado", registradaEm: "2026-12-05T20:00:00Z" }],
      semExplicacao: [{ serie: 1, numero: 8, homologacao: false }],
      contingencias: [], substituicoes: [],
      limiteAtingido: false,
    });
    render(<CuponsDoDia diaDoTurno="2026-12-08" />);
    // O dia aberto não se repete como pendência "de outro dia".
    const irPara = await screen.findByRole("button", { name: "05/12/2026 (2)" });
    expect(screen.queryByRole("button", { name: "08/12/2026 (1)" })).not.toBeInTheDocument();
    expect(screen.getByText("1 lacuna na numeração", { exact: false })).toBeInTheDocument();
    expect(screen.getByText(/nº 7 · série 1: uso denegado pela SEFAZ/)).toBeInTheDocument();
    expect(screen.getByText(/Números sem nota e sem motivo registrado: nº 8 · série 1/)).toBeInTheDocument();

    fireEvent.click(irPara);
    await waitFor(() => expect(pdv.cuponsDoDia).toHaveBeenLastCalledWith("2026-12-05"));
    expect(screen.getByLabelText("Dia")).toHaveValue("2026-12-05");
    // O botão do dia sumiu: o foco foi para o campo do dia.
    expect(document.activeElement).toBe(screen.getByLabelText("Dia"));
    // Trocar de dia não relê as pendências (não dependem do dia).
    expect(pdv.pendenciasFiscais).toHaveBeenCalledTimes(1);
  });

  test("pendências da contingência: duas notas autorizadas, recusada e a transmitir de outro dia", async () => {
    vi.mocked(pdv.cuponsDoDia).mockResolvedValue(dados([]));
    vi.mocked(pdv.pendenciasFiscais).mockResolvedValue({
      ...semPendencias,
      contingencias: [
        { id: "c1", serie: 1, numero: 20, homologacao: false, dia: "2026-12-06", transmitirAte: "2026-12-08T02:59:59.999Z", recusa: null },
        { id: "c2", serie: 1, numero: 21, homologacao: false, dia: "2026-12-08", transmitirAte: "2026-12-10T02:59:59.999Z", recusa: null },
        { id: "c3", serie: 1, numero: 22, homologacao: false, dia: "2026-12-07", transmitirAte: null, recusa: "778 NCM inexistente" },
      ],
      substituicoes: [{ notaId: "n19", serie: 1, numero: 19, homologacao: false, numeroDaContingencia: 20, cancelarAte: "2026-12-14T15:00:00Z" }],
    });
    render(<CuponsDoDia diaDoTurno="2026-12-08" />);
    expect(await screen.findByText(/nº 19 · série 1, substituída pela nº 20 · cancelar até 14\/12/)).toBeInTheDocument();
    expect(screen.getByText(/nº 22 · série 1 de 07\/12\/2026: 778 NCM inexistente/)).toBeInTheDocument();
    // A do dia aberto já está na lista de cupons: não se repete.
    expect(screen.queryByRole("button", { name: /nº 21/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /nº 20 · 06\/12\/2026/ }));
    await waitFor(() => expect(pdv.cuponsDoDia).toHaveBeenLastCalledWith("2026-12-06"));
  });

  describe("cancelar por substituição (110112)", () => {
    beforeEach(() => { vi.mocked(pdv.supervisores).mockResolvedValue([{ id: "g1", nome: "Gerente" }]); });
    const duplicada = { ...semPendencias, substituicoes: [{ notaId: "n19", serie: 1, numero: 19, homologacao: false, numeroDaContingencia: 20, cancelarAte: "2026-12-14T15:00:00Z" }] };

    test("sem o fiscal (aprovar) não há botão; com ele, há, por nota", async () => {
      vi.mocked(pdv.cuponsDoDia).mockResolvedValue(dados([]));
      vi.mocked(pdv.pendenciasFiscais).mockResolvedValue(duplicada);
      const { unmount } = render(<CuponsDoDia />);
      await screen.findByText(/nº 19 · série 1, substituída pela nº 20/);
      expect(screen.queryByRole("button", { name: /por substituição/ })).not.toBeInTheDocument();
      unmount();
      render(<CuponsDoDia podeCancelar />);
      expect(await screen.findByRole("button", { name: "Cancelar a nº 19 por substituição" })).toBeInTheDocument();
    });

    test("pede o supervisor, cancela, avisa que a nota 20 segue valendo e atualiza as pendências", async () => {
      vi.mocked(pdv.cuponsDoDia).mockResolvedValue(dados([]));
      vi.mocked(pdv.pendenciasFiscais).mockResolvedValueOnce(duplicada).mockResolvedValue(semPendencias);
      vi.mocked(pdv.cancelarPorSubstituicao).mockResolvedValue({ situacao: "CANCELADA", protocolo: "135260000000099", numeroDaContingencia: 20 });
      render(<CuponsDoDia podeCancelar />);
      fireEvent.click(await screen.findByRole("button", { name: "Cancelar a nº 19 por substituição" }));
      const dialogo = await screen.findByRole("dialog");
      expect(within(dialogo).getByText(/a conta e os pagamentos não mudam/)).toBeInTheDocument();
      await within(dialogo).findByText("Gerente", { exact: false });
      for (const d of "482915") fireEvent.click(within(dialogo).getByRole("button", { name: d }));
      fireEvent.click(within(dialogo).getByRole("button", { name: "Autorizar" }));
      await waitFor(() => expect(pdv.cancelarPorSubstituicao).toHaveBeenCalledWith("n19", { supervisorId: "g1", pin: "482915" }));
      expect(await screen.findByText(/Nota 19 cancelada por substituição \(protocolo 135260000000099\)\. A nota 20 segue valendo\./)).toBeInTheDocument();
      await waitFor(() => expect(screen.queryByText(/substituída pela nº 20/)).not.toBeInTheDocument());
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    test("recusa da SEFAZ aparece no diálogo e nada é dado como feito", async () => {
      vi.mocked(pdv.cuponsDoDia).mockResolvedValue(dados([]));
      vi.mocked(pdv.pendenciasFiscais).mockResolvedValue(duplicada);
      vi.mocked(pdv.cancelarPorSubstituicao).mockRejectedValue(new Error("A SEFAZ recusou o cancelamento por substituição (501: prazo). Nada mudou."));
      render(<CuponsDoDia podeCancelar />);
      fireEvent.click(await screen.findByRole("button", { name: "Cancelar a nº 19 por substituição" }));
      const dialogo = await screen.findByRole("dialog");
      await within(dialogo).findByText("Gerente", { exact: false });
      for (const d of "482915") fireEvent.click(within(dialogo).getByRole("button", { name: d }));
      fireEvent.click(within(dialogo).getByRole("button", { name: "Autorizar" }));
      expect(await within(dialogo).findByText(/A SEFAZ recusou o cancelamento por substituição/)).toBeInTheDocument();
      expect(screen.getByText(/nº 19 · série 1, substituída pela nº 20/)).toBeInTheDocument();
    });
  });

  test("falha nas pendências não esconde a lista do dia", async () => {
    vi.mocked(pdv.cuponsDoDia).mockResolvedValue(dados([cupom({ id: "a", numero: 12 })], { autorizadas: 1, valorAutorizado: "31.84" }));
    vi.mocked(pdv.pendenciasFiscais).mockRejectedValue(new Error("tempo esgotado"));
    render(<CuponsDoDia />);
    expect(await screen.findByRole("button", { name: "Reimprimir o cupom 12" })).toBeInTheDocument();
    expect(await screen.findByText(/Não foi possível ler as pendências fiscais: tempo esgotado/)).toBeInTheDocument();
  });

  test("nota cancelada não tem botão de XML", async () => {
    vi.mocked(pdv.cuponsDoDia).mockResolvedValue(dados([cupom({ id: "c", numero: 14, estado: "CANCELADA" })], { canceladas: 1 }));
    render(<CuponsDoDia podeBaixarXml />);
    await screen.findByText(/Cancelada/);
    expect(screen.queryByRole("button", { name: /XML/ })).not.toBeInTheDocument();
  });

  test("sem pendências, o bloco não aparece", async () => {
    vi.mocked(pdv.cuponsDoDia).mockResolvedValue(dados([]));
    render(<CuponsDoDia />);
    await screen.findByText("Nenhum cupom neste dia");
    expect(screen.queryByRole("region", { name: "Pendências fiscais" })).not.toBeInTheDocument();
  });
});

describe("Caixa › Cupons: cancelamento (D-F2-6)", () => {
  const daqui = (minutos: number) => new Date(Date.now() + minutos * 60_000).toISOString();
  beforeEach(() => { vi.mocked(pdv.supervisores).mockResolvedValue([{ id: "g1", nome: "Gerente" }]); });

  async function autorizarCom(texto: string) {
    const dialogo = await screen.findByRole("dialog");
    await within(dialogo).findByText("Gerente", { exact: false });
    fireEvent.change(within(dialogo).getByRole("textbox"), { target: { value: texto } });
    for (const d of "482915") fireEvent.click(within(dialogo).getByRole("button", { name: d }));
    return dialogo;
  }

  test("prazo: dentro dos 30 min cancela; depois, só a ocorrência", () => {
    const agora = Date.parse("2026-12-08T22:30:00Z");
    expect(cancelavelAgora({ estado: "AUTORIZADA", cancelavelAte: "2026-12-08T22:45:00Z" }, agora)).toBe(true);
    expect(cancelavelAgora({ estado: "AUTORIZADA", cancelavelAte: "2026-12-08T22:30:00Z" }, agora)).toBe(false);
    expect(cancelavelAgora({ estado: "AUTORIZADA", cancelavelAte: null }, agora)).toBe(false);
    expect(cancelavelAgora({ estado: "CANCELADA", cancelavelAte: "2026-12-08T22:45:00Z" }, agora)).toBe(false);
  });

  test("sem a permissão, nem cancelar nem ocorrência aparecem", async () => {
    vi.mocked(pdv.cuponsDoDia).mockResolvedValue(dados([cupom({ id: "a", numero: 12, cancelavelAte: daqui(10) })]));
    render(<CuponsDoDia podeBaixarXml />);
    await screen.findByRole("button", { name: "Reimprimir o cupom 12" });
    expect(screen.queryByRole("button", { name: /Cancelar o cupom|ocorrência/ })).not.toBeInTheDocument();
  });

  test("cancela com justificativa de 15+ letras e PIN do supervisor, mostra o resultado e recarrega", async () => {
    vi.mocked(pdv.cuponsDoDia).mockResolvedValue(dados([cupom({ id: "a", numero: 12, cancelavelAte: daqui(10) })]));
    vi.mocked(pdv.cancelarCupom).mockResolvedValue({ situacao: "CANCELADA", estornados: 1, caixaEntregue: false });
    render(<CuponsDoDia podeCancelar />);
    fireEvent.click(await screen.findByRole("button", { name: "Cancelar o cupom 12" }));
    const dialogo = await autorizarCom("curta demais");
    // Menos de 15 letras: a SEFAZ recusaria, o botão não libera.
    expect(within(dialogo).getByRole("button", { name: "Autorizar" })).toBeDisabled();
    fireEvent.change(within(dialogo).getByRole("textbox"), { target: { value: "Cliente desistiu da compra" } });
    fireEvent.click(within(dialogo).getByRole("button", { name: "Autorizar" }));
    await waitFor(() => expect(pdv.cancelarCupom).toHaveBeenCalledWith(expect.any(String), "a", "Cliente desistiu da compra", { supervisorId: "g1", pin: "482915" }));
    expect(await screen.findByText("Cupom e conta cancelados; o pagamento foi estornado.")).toBeInTheDocument();
    await waitFor(() => expect(pdv.cuponsDoDia).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  test("recusa da SEFAZ fica no diálogo e a nova tentativa usa o mesmo clientId", async () => {
    vi.mocked(pdv.cuponsDoDia).mockResolvedValue(dados([cupom({ id: "a", numero: 12, cancelavelAte: daqui(10) })]));
    vi.mocked(pdv.cancelarCupom).mockRejectedValueOnce(new Error("A SEFAZ não respondeu ao cancelamento. Nada mudou no PDV: tente de novo em instantes."))
      .mockResolvedValueOnce({ situacao: "CANCELADA", estornados: 0, caixaEntregue: true });
    render(<CuponsDoDia podeCancelar />);
    fireEvent.click(await screen.findByRole("button", { name: "Cancelar o cupom 12" }));
    const dialogo = await autorizarCom("Cliente desistiu da compra");
    fireEvent.click(within(dialogo).getByRole("button", { name: "Autorizar" }));
    expect(await within(dialogo).findByText(/A SEFAZ não respondeu/)).toBeInTheDocument();
    for (const d of "482915") fireEvent.click(within(dialogo).getByRole("button", { name: d }));
    fireEvent.click(within(dialogo).getByRole("button", { name: "Autorizar" }));
    expect(await screen.findByText(/o estorno não foi feito e ficou registrado para a conferência/)).toBeInTheDocument();
    const [primeira, segunda] = vi.mocked(pdv.cancelarCupom).mock.calls;
    expect(segunda[0]).toBe(primeira[0]);
  });

  test("cupom de uma parte: avisa que só a parte reabre e diz o que aconteceu", async () => {
    vi.mocked(pdv.cuponsDoDia).mockResolvedValue(dados([cupom({ id: "a", numero: 12, parte: 2, cancelavelAte: daqui(10) })]));
    vi.mocked(pdv.cancelarCupom).mockResolvedValue({ situacao: "CANCELADA", estornados: 0, caixaEntregue: false, parteReaberta: 2 });
    render(<CuponsDoDia podeCancelar />);
    fireEvent.click(await screen.findByRole("button", { name: "Cancelar o cupom 12" }));
    const dialogo = await autorizarCom("CPF informado errado no cupom");
    expect(within(dialogo).getByText(/volta a ficar aberta, com os pagamentos como estão/)).toBeInTheDocument();
    expect(within(dialogo).queryByText(/a conta é cancelada/)).not.toBeInTheDocument();
    fireEvent.click(within(dialogo).getByRole("button", { name: "Autorizar" }));
    expect(await screen.findByText(/A parte da pessoa 2 voltou a ficar aberta/)).toBeInTheDocument();
  });

  test("com a ocorrência já registrada, a linha diz isso e não oferece registrar de novo", async () => {
    vi.mocked(pdv.cuponsDoDia).mockResolvedValue(dados([cupom({ id: "a", numero: 12, ocorrenciaRegistrada: true })]));
    render(<CuponsDoDia podeCancelar />);
    expect(await screen.findByText(/ocorrência registrada para o contador/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Registrar ocorrência do cupom 12" })).not.toBeInTheDocument();
  });

  test("vencido o prazo com a tela aberta, o Cancelar vira Ocorrência sozinho", async () => {
    vi.mocked(pdv.cuponsDoDia).mockResolvedValue(dados([cupom({ id: "a", numero: 12, cancelavelAte: new Date(Date.now() + 600).toISOString() })]));
    render(<CuponsDoDia podeCancelar />);
    await screen.findByRole("button", { name: "Cancelar o cupom 12" });
    expect(await screen.findByRole("button", { name: "Registrar ocorrência do cupom 12" }, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancelar o cupom 12" })).not.toBeInTheDocument();
    expect(pdv.cuponsDoDia).toHaveBeenCalledTimes(1);
  });

  test("depois do prazo: registra a ocorrência para o contador", async () => {
    vi.mocked(pdv.cuponsDoDia).mockResolvedValue(dados([cupom({ id: "a", numero: 12, cancelavelAte: daqui(-1) })]));
    vi.mocked(pdv.ocorrenciaDoCupom).mockResolvedValue({ id: "o1", tipo: "CANCELAMENTO_FORA_DO_PRAZO" });
    render(<CuponsDoDia podeCancelar />);
    expect(screen.queryByRole("button", { name: "Cancelar o cupom 12" })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Registrar ocorrência do cupom 12" }));
    const dialogo = await autorizarCom("Pediu no dia seguinte");
    expect(within(dialogo).getByText(/Passaram os 30 minutos/)).toBeInTheDocument();
    fireEvent.click(within(dialogo).getByRole("button", { name: "Autorizar" }));
    await waitFor(() => expect(pdv.ocorrenciaDoCupom).toHaveBeenCalledWith(expect.any(String), "a", "Pediu no dia seguinte", { supervisorId: "g1", pin: "482915" }));
    expect(await screen.findByText("Ocorrência registrada para o contador. A nota continua autorizada.")).toBeInTheDocument();
  });
});

describe("Caixa › Cupons: refazer a conta cancelada", () => {
  const cancelado = cupom({ numero: 15, estado: "CANCELADA", pedidoId: "p1", podeRefazer: true });

  test("quem vende abre a conta nova a partir do cupom cancelado, com o mesmo clientId se precisar tentar de novo", async () => {
    vi.mocked(pdv.cuponsDoDia).mockResolvedValue(dados([cancelado]));
    vi.mocked(pdv.refazerConta).mockRejectedValueOnce(new Error("sem rede")).mockResolvedValue({ id: "nova" } as Awaited<ReturnType<typeof pdv.refazerConta>>);
    const abrir = vi.fn();
    render(<CuponsDoDia aoAbrirConta={abrir} />);
    const botao = await screen.findByRole("button", { name: "Refazer a conta do cupom 15" });
    fireEvent.click(botao);
    expect(await screen.findByText("sem rede")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Refazer a conta do cupom 15" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Refazer a conta do cupom 15" }));
    await waitFor(() => expect(abrir).toHaveBeenCalledWith("nova"));
    const [primeira, segunda] = vi.mocked(pdv.refazerConta).mock.calls;
    expect(primeira).toEqual([expect.any(String), "p1"]);
    expect(segunda).toEqual(primeira);
  });

  test("sem permissão de venda não há botão; já refeita mostra onde", async () => {
    vi.mocked(pdv.cuponsDoDia).mockResolvedValue(dados([
      cancelado,
      cupom({ id: "n2", numero: 16, estado: "CANCELADA", pedidoId: "p2", podeRefazer: false, refeitaEm: { mesa: 5, comanda: 5, cartao: null } }),
    ]));
    const { unmount } = render(<CuponsDoDia />);
    expect(await screen.findByText(/refeita: Mesa 5/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Refazer/ })).not.toBeInTheDocument();
    unmount();
    render(<CuponsDoDia aoAbrirConta={vi.fn()} />);
    expect(await screen.findByRole("button", { name: "Refazer a conta do cupom 15" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Refazer a conta do cupom 16" })).not.toBeInTheDocument();
  });
});
