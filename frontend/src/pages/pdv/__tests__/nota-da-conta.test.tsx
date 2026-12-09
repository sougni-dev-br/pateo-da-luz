import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

import { pdv, type DadosDoDanfe, type NotaDaConta, type Pedido } from "../../../api/pdv";
import { Fechamento, situacaoDaNota } from "../Fechamento";
import { FolhaDoDanfe } from "../ImpressaoDanfe";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: { reenviarNota: vi.fn(), danfe: vi.fn(), fechar: vi.fn() },
}));

const nota = (parcial: Partial<NotaDaConta> = {}): NotaDaConta => ({
  id: "n1", estado: "REJEITADA", modelo: 65, serie: 1, numero: 12, chave: "3".repeat(44), ambiente: "HOMOLOGACAO",
  cStat: 778, xMotivo: "NCM inexistente", protocolo: null, autorizadaEm: null, tentativas: 1, ...parcial,
});

// Só os campos que a tela de pagamento usa.
function conta(status: Pedido["status"], n: NotaDaConta | null): Pedido {
  return {
    id: "p1", status, nota: n, comanda: { pessoas: 1 }, itens: [], pagamentos: [],
    totais: { subtotal: "25.00", taxaServico: "0.00", desconto: "0.00", acrescimo: "0.00", total: "25.00" },
    situacao: { pago: "25.00", restante: "0.00", troco: "0.00" },
  } as unknown as Pedido;
}

const abrir = (pedido: Pedido, aoAtualizar = vi.fn(), aoFechar = vi.fn()) => {
  render(<Fechamento pedido={pedido} aoAtualizar={aoAtualizar} aoFechar={aoFechar} pedirAutorizacao={vi.fn()} />);
  return { aoAtualizar, aoFechar };
};

describe("situação da nota de uma conta paga", () => {
  test("recusada mostra o motivo da SEFAZ e deixa reenviar; denegada manda ao contador e não reenvia", () => {
    expect(situacaoDaNota(conta("AGUARDANDO_NOTA", nota()))).toMatchObject({ tom: "error", podeReenviar: true, texto: expect.stringMatching(/778.*NCM inexistente/) });
    expect(situacaoDaNota(conta("AGUARDANDO_NOTA", nota({ estado: "DENEGADA", cStat: 302 })))).toMatchObject({ podeReenviar: false, texto: expect.stringMatching(/contador/) });
    expect(situacaoDaNota(conta("AGUARDANDO_NOTA", nota({ estado: "ENVIADA" })))).toMatchObject({ tom: "warning", podeReenviar: true });
    expect(situacaoDaNota(conta("AGUARDANDO_NOTA", nota({ estado: "DESCARTADA" })))).toMatchObject({ podeReenviar: true, texto: expect.stringMatching(/mesmo número/) });
    expect(situacaoDaNota(conta("AGUARDANDO_NOTA", nota({ estado: "CANCELADA" })))).toMatchObject({ tom: "error", podeReenviar: true, texto: expect.stringMatching(/número novo/) });
    expect(situacaoDaNota(conta("AGUARDANDO_NOTA", nota({ estado: "CONTINGENCIA_PENDENTE" })))).toMatchObject({ podeReenviar: false, texto: expect.stringMatching(/contingência/) });
  });
});

describe("tela de pagamento com NFC-e", () => {
  test("conta esperando nota: não cobra nem fecha de novo; 'Reenviar a nota' atualiza a conta", async () => {
    const fechada = conta("FECHADO", nota({ estado: "AUTORIZADA", cStat: 100 }));
    vi.mocked(pdv.reenviarNota).mockResolvedValue(fechada);
    const { aoAtualizar } = abrir(conta("AGUARDANDO_NOTA", nota()));
    expect(screen.queryByRole("button", { name: /Fechar a conta/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Registrar/ })).toBeNull();
    expect(screen.getByText(/esperando a nota fiscal/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reenviar a nota" }));
    await waitFor(() => expect(aoAtualizar).toHaveBeenCalledWith(fechada));
  });

  test("nota denegada: sem botão de reenviar", () => {
    abrir(conta("AGUARDANDO_NOTA", nota({ estado: "DENEGADA" })));
    expect(screen.queryByRole("button", { name: "Reenviar a nota" })).toBeNull();
  });

  test("autorizada: fica na tela com o número da nota, imprimir o cupom e voltar às mesas", () => {
    const { aoFechar } = abrir(conta("FECHADO", nota({ estado: "AUTORIZADA", cStat: 100 })));
    expect(screen.getByText(/NFC-e nº 12 \(série 1\) autorizada em homologação, sem valor fiscal/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Imprimir cupom fiscal/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Voltar às mesas" }));
    expect(aoFechar).toHaveBeenCalled();
  });

  test("em contingência: conta fechada em destaque, explica que transmite sozinho e imprime o cupom", () => {
    abrir(conta("FECHADO", nota({ estado: "CONTINGENCIA_PENDENTE", cStat: null, xMotivo: null })));
    expect(screen.getByText(/NFC-e nº 12 \(série 1\) emitida em contingência/)).toBeTruthy();
    expect(screen.getByText(/o PDV a transmite sozinho/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Imprimir cupom fiscal/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Reenviar/ })).toBeNull();
  });

  test("fechar sem emissão ligada volta direto às mesas", async () => {
    vi.mocked(pdv.fechar).mockResolvedValueOnce(conta("FECHADO", null));
    const semNota = abrir({ ...conta("ABERTO", null), itens: [{ id: "i1", status: "ATIVO", valorBruto: "25.00" }] } as unknown as Pedido);
    fireEvent.click(screen.getByRole("button", { name: /Fechar a conta/ }));
    await waitFor(() => expect(semNota.aoFechar).toHaveBeenCalled());
  });
});

describe("cupom NFC-e", () => {
  const danfe: DadosDoDanfe = {
    ambiente: "HOMOLOGACAO", avisoHomologacao: "NOTA FISCAL EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL",
    emitente: { razaoSocial: "Restaurante Fictício Ltda", nomeFantasia: "Fictício", cnpj: "11222333000181", ie: "123", endereco: "Rua A, 1" },
    itens: [{ codigo: "PE01", descricao: "Prato", quantidade: "2.0000", unidade: "UN", valorUnitario: "25.00", valor: "50.00" }],
    totais: { produtos: "50.00", desconto: "0.00", outros: "0.00", total: "50.00", tributosAproximados: "12.34" },
    pagamentos: [{ forma: "Dinheiro", valor: "50.00" }], troco: "0.00", numero: "12", serie: "1", emissao: "2026-12-07T12:00:00-03:00",
    consumidor: { tipo: "CPF", texto: "***.***.***-09" }, qrCode: "https://exemplo/qrcode?p=1", qrCodeSvg: "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>",
    urlConsulta: "https://exemplo/consulta", protocolo: "135260000000001", autorizadaEm: "2026-12-07T12:00:01-03:00",
    chave: "3".repeat(44), chaveEmGrupos: "3333 ".repeat(11).trim(), avisoContingencia: null,
  };

  test("em contingência: as duas linhas do aviso, no topo e no lugar do protocolo", () => {
    render(<FolhaDoDanfe danfe={{ ...danfe, protocolo: null, autorizadaEm: null, avisoContingencia: ["EMITIDA EM CONTINGÊNCIA", "Pendente de autorização"] }} />);
    expect(screen.getAllByText("EMITIDA EM CONTINGÊNCIA")).toHaveLength(2);
    expect(screen.getAllByText("Pendente de autorização")).toHaveLength(2);
    expect(screen.queryByText(/Protocolo de autorização/)).toBeNull();
  });

  test("traz aviso de homologação, chave em grupos, consumidor mascarado, QR Code e Lei 12.741", () => {
    render(<FolhaDoDanfe danfe={danfe} />);
    expect(screen.getByText(/SEM VALOR FISCAL/)).toBeTruthy();
    expect(screen.getByText(danfe.chaveEmGrupos)).toBeTruthy();
    expect(screen.getByText(/CONSUMIDOR CPF \*\*\*\.\*\*\*\.\*\*\*-09/)).toBeTruthy();
    expect(screen.getByText(/CNPJ 11\.222\.333\/0001-81/)).toBeTruthy();
    expect((screen.getByRole("img", { name: /QR Code/ }) as HTMLImageElement).src).toMatch(/^data:image\/svg\+xml/);
    expect(screen.getByText(/Lei Federal 12\.741\/2012/)).toBeTruthy();
  });
});
