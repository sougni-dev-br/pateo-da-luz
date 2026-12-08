import { Prisma, type FiscalEmitente, type FiscalProduto, type FiscalTributoAproximado } from "@prisma/client";
import { describe, expect, test } from "vitest";

import { montarPedidoFiscal, VERSAO_DO_APLICATIVO, type ContaParaNota, type ItemDaConta, type PagamentoDaConta } from "../emissao/pedido-fiscal.js";
import { PedidoFiscalInvalido } from "../nfce/montar.js";

const d = (v: string) => new Prisma.Decimal(v);
const EMISSAO = new Date("2026-12-07T15:30:00-03:00");

const fiscal = (parcial: Partial<FiscalProduto> = {}) => ({
  ncm: "21069090", cest: null, cfop: "5102", origem: 0, cstIcms: null, csosn: "102", cClassTrib: null, cstIbsCbs: null, ...parcial,
}) as FiscalProduto;

const item = (parcial: Record<string, unknown> = {}) => ({
  codigoVendido: "PE01", descricaoVendida: "Prato fictício", unidade: "UN", quantidade: d("2"), precoUnitario: d("25.00"),
  valorBruto: d("50.00"), descontoRateado: d("5.00"), acrescimoRateado: d("1.00"), taxaServicoRateada: d("4.50"),
  observacao: null, modificadores: [], fiscal: fiscal(), ...parcial,
}) as unknown as ItemDaConta;

const pagamento = (parcial: Partial<PagamentoDaConta> = {}): PagamentoDaConta => ({
  forma: "DINHEIRO", valor: d("60.00"), trocoValor: d("9.50"), cnpjCredenciadora: null, bandeiraCodigo: null, autorizacao: null, descricaoOutro: null, ...parcial,
});

const conta = (parcial: Partial<ContaParaNota> = {}): ContaParaNota => ({
  itens: [item()], pagamentos: [pagamento()], trocoValor: d("9.50"), taxaServicoValor: d("4.50"),
  consumidorDocumento: null, consumidorTipo: null, ...parcial,
});

const emitente = (parcial: Partial<FiscalEmitente> = {}) => ({
  cnpj: "11222333000181", inscricaoEstadual: "123456789012", razaoSocial: "Restaurante Fictício Ltda", nomeFantasia: "Fictício",
  logradouro: "Rua A", numero: "1", complemento: null, bairro: "Centro", codigoMunicipio: "3550308", municipio: "São Paulo", cep: "01000000",
  telefone: null, crt: "SIMPLES", ambiente: "HOMOLOGACAO", taxaServicoNaNota: "FORA_DA_NOTA", ...parcial,
}) as FiscalEmitente;

const tabela = (parcial: Partial<FiscalTributoAproximado> = {}) => ({
  ncm: "21069090", aliquotaFederalNacional: d("10"), aliquotaFederalImportado: d("20"), aliquotaEstadual: d("18"), aliquotaMunicipal: d("0"),
  fonte: "IBPT", versao: "26.1.A", ...parcial,
}) as FiscalTributoAproximado;

const numeracao = { serie: 1, numero: 7, emissao: EMISSAO };

describe("conta do PDV → pedido fiscal", () => {
  test("Simples: CSOSN, PIS/COFINS 49 zerados, sem IBS/CBS; serviço fora da nota não entra nos itens", () => {
    const p = montarPedidoFiscal(conta(), emitente(), numeracao, [tabela()]);
    expect(p.emitente.crt).toBe(1);
    const [i] = p.itens;
    expect(i).toMatchObject({ icms: { tipo: "SN", csosn: "102" }, pis: { cst: "49" }, cofins: { cst: "49" }, ibsCbs: null, unidade: "UN" });
    expect(i.outros.toString()).toBe("1");
    expect(p.taxaServicoForaDaNota.toString()).toBe("4.5");
    expect(p).toMatchObject({ serie: 1, numero: 7, versaoDoAplicativo: VERSAO_DO_APLICATIVO, fonteTributos: { fonte: "IBPT", versao: "26.1.A" } });
  });

  test("taxa como outras despesas: entra no vOutro do item e nada fica fora da nota", () => {
    const p = montarPedidoFiscal(conta(), emitente({ taxaServicoNaNota: "OUTRAS_DESPESAS" }), numeracao, []);
    expect(p.itens[0].outros.toString()).toBe("5.5");
    expect(p.taxaServicoForaDaNota.isZero()).toBe(true);
    expect(p.fonteTributos).toBeNull();
  });

  test("tributos aproximados sobre a base do item (bruto − desconto + outros), pela origem", () => {
    // Base: 50,00 − 5,00 + 1,00 = 46,00.
    const nacional = montarPedidoFiscal(conta(), emitente(), numeracao, [tabela()]).itens[0].tributosAproximados!;
    expect([nacional.federal, nacional.estadual, nacional.municipal].map(String)).toEqual(["4.6", "8.28", "0"]);
    const importado = montarPedidoFiscal(conta({ itens: [item({ fiscal: fiscal({ origem: 1 }) })] }), emitente(), numeracao, [tabela()]).itens[0].tributosAproximados!;
    expect(String(importado.federal)).toBe("9.2");
    expect(montarPedidoFiscal(conta(), emitente(), numeracao, []).itens[0].tributosAproximados).toBeNull();
  });

  test("regime normal: CST do ICMS, sem PIS/COFINS do Simples e com o IBS/CBS do cadastro", () => {
    const comCst = item({ fiscal: fiscal({ csosn: null, cstIcms: "40", cstIbsCbs: "000", cClassTrib: "000001" }) });
    const [i] = montarPedidoFiscal(conta({ itens: [comCst] }), emitente({ crt: "NORMAL" }), numeracao, []).itens;
    expect(i).toMatchObject({ icms: { tipo: "NORMAL", cst: "40" }, pis: null, cofins: null, ibsCbs: { cst: "000", cClassTrib: "000001" } });
  });

  test("CSOSN, CST ou cadastro que o PDV ainda não emite param a nota com a mensagem do item", () => {
    expect(() => montarPedidoFiscal(conta({ itens: [item({ fiscal: fiscal({ csosn: "101" }) })] }), emitente(), numeracao, [])).toThrow(/CSOSN 101/);
    expect(() => montarPedidoFiscal(conta({ itens: [item({ fiscal: fiscal({ csosn: null, cstIcms: "00" }) })] }), emitente({ crt: "NORMAL" }), numeracao, [])).toThrow(/CST 00/);
    expect(() => montarPedidoFiscal(conta({ itens: [item({ fiscal: null })] }), emitente(), numeracao, [])).toThrow(PedidoFiscalInvalido);
    expect(() => montarPedidoFiscal(conta({ itens: [item({ fiscal: fiscal({ origem: null }) })] }), emitente(), numeracao, [])).toThrow(/Prato fictício/);
  });

  test("pagamento abate o troco; Pix do PDV é Pix; consumidor por CNPJ; peso em KG; modificadores somam no unitário", () => {
    const p = montarPedidoFiscal(conta({
      itens: [item({ unidade: "KG", modificadores: [{ descricao: "Bacon", precoAdicional: d("4.00") }], observacao: " sem sal " })],
      pagamentos: [pagamento(), pagamento({ forma: "PIX_ESTATICO", valor: d("10.00"), trocoValor: d("0") })],
      consumidorDocumento: "11222333000181", consumidorTipo: "CNPJ",
    }), emitente(), numeracao, []);
    expect(p.pagamentos.map((x) => [x.forma, String(x.valor)])).toEqual([["DINHEIRO", "50.5"], ["PIX", "10"]]);
    expect(p.consumidor).toEqual({ cnpj: "11222333000181" });
    expect(p.itens[0]).toMatchObject({ unidade: "KG", informacaoAdicional: "Bacon; sem sal" });
    expect(String(p.itens[0].valorUnitario)).toBe("29");
  });
});
