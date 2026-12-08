// Converte a conta fechada do PDV no "pedido fiscal" que o motor da NFC-e entende.
// Usa o rateio gravado no fechamento: a soma dos itens bate com o total da conta por construção.
import type { FiscalCrt, FiscalEmitente, FiscalProduto, FiscalTributoAproximado, PdvFormaPagamento, Prisma } from "@prisma/client";

import { arredondar, dinheiro, percentualDe, somar, ZERO, type Dinheiro } from "../../../shared/dinheiro.js";
import { PedidoFiscalInvalido } from "../nfce/montar.js";
import type { Crt, FormaFiscal, IcmsDoItem, ItemFiscal, PagamentoFiscal, PedidoFiscal } from "../nfce/tipos.js";

export const VERSAO_DO_APLICATIVO = "PateoPDV 2.0";

const CRT: Record<FiscalCrt, Crt> = { SIMPLES: 1, SIMPLES_EXCESSO: 2, NORMAL: 3, MEI: 4 };

const FORMA: Record<PdvFormaPagamento, FormaFiscal> = {
  DINHEIRO: "DINHEIRO", CREDITO: "CREDITO", DEBITO: "DEBITO", VALE_ALIMENTACAO: "VALE_ALIMENTACAO",
  VALE_REFEICAO: "VALE_REFEICAO", PIX_ESTATICO: "PIX", OUTRO: "OUTRO",
};

const CSOSN_ACEITOS = new Set(["102", "103", "300", "400", "500"]);
const CST_ACEITOS = new Set(["40", "41", "50", "60"]);
/** Origens que a tabela do IBPT trata como nacionais (as outras usam a alíquota de importado). */
const ORIGEM_NACIONAL = new Set([0, 3, 4, 5, 8]);

/**
 * Na conta dividida, a nota de cada parte leva a fração do item: valores da parte e quantidade proporcional,
 * com o unitário ajustado para fechar quantidade × unitário = valor (docs/PDV_CONTA_DIVIDIDA_PLANO.md §4).
 */
export type ItemDaConta = Prisma.PdvItemPedidoGetPayload<{ include: { modificadores: true } }> & {
  fiscal: FiscalProduto | null;
  quantidadeFiscal?: Dinheiro;
  valorUnitarioFiscal?: Dinheiro;
};
export type PagamentoDaConta = Pick<Prisma.PdvPagamentoGetPayload<object>, "forma" | "valor" | "trocoValor" | "cnpjCredenciadora" | "bandeiraCodigo" | "autorizacao" | "descricaoOutro">;

export type ContaParaNota = {
  itens: ItemDaConta[];
  pagamentos: PagamentoDaConta[];
  trocoValor: Prisma.Decimal;
  taxaServicoValor: Prisma.Decimal;
  consumidorDocumento: string | null;
  consumidorTipo: "CPF" | "CNPJ" | null;
};

export type DadosDaNumeracao = { serie: number; numero: number; codigoNumerico?: string | null; emissao: Date };

function icmsDo(fiscal: FiscalProduto, crt: Crt, n: number): IcmsDoItem {
  if (crt === 3) {
    if (!fiscal.cstIcms || !CST_ACEITOS.has(fiscal.cstIcms)) throw new PedidoFiscalInvalido(`Item ${n}: CST ${fiscal.cstIcms ?? "vazio"} do ICMS ainda não é emitido pelo PDV (aceitos: ${[...CST_ACEITOS].join(", ")}).`);
    return { tipo: "NORMAL", cst: fiscal.cstIcms as "40" };
  }
  if (!fiscal.csosn || !CSOSN_ACEITOS.has(fiscal.csosn)) throw new PedidoFiscalInvalido(`Item ${n}: CSOSN ${fiscal.csosn ?? "vazio"} ainda não é emitido pelo PDV (aceitos: ${[...CSOSN_ACEITOS].join(", ")}).`);
  return { tipo: "SN", csosn: fiscal.csosn as "102" };
}

function tributosDo(base: Dinheiro, origem: number, tabela: FiscalTributoAproximado | undefined) {
  if (!tabela) return null;
  const federal = ORIGEM_NACIONAL.has(origem) ? tabela.aliquotaFederalNacional : tabela.aliquotaFederalImportado;
  return { federal: percentualDe(base, federal), estadual: percentualDe(base, tabela.aliquotaEstadual), municipal: percentualDe(base, tabela.aliquotaMunicipal) };
}

function itemFiscal(item: ItemDaConta, n: number, crt: Crt, taxaNaNota: boolean, tributos: Map<string, FiscalTributoAproximado>): ItemFiscal {
  const f = item.fiscal;
  if (!f || !f.ncm || !f.cfop || f.origem === null) throw new PedidoFiscalInvalido(`Item ${n} (${item.descricaoVendida}): cadastro fiscal incompleto (NCM, CFOP e origem).`);
  const valorUnitario = item.valorUnitarioFiscal ?? somar(item.precoUnitario, ...item.modificadores.map((m) => m.precoAdicional));
  const outros = taxaNaNota ? somar(item.acrescimoRateado, item.taxaServicoRateada) : arredondar(item.acrescimoRateado);
  const base = arredondar(item.valorBruto).minus(item.descontoRateado).plus(outros);
  const extras = [...item.modificadores.map((m) => m.descricao), item.observacao?.trim()].filter(Boolean).join("; ");
  return {
    codigo: item.codigoVendido, descricao: item.descricaoVendida, ncm: f.ncm, cest: f.cest, cfop: f.cfop,
    unidade: item.unidade === "KG" ? "KG" : "UN",
    quantidade: item.quantidadeFiscal ?? item.quantidade, valorUnitario, valorBruto: item.valorBruto, desconto: item.descontoRateado, outros,
    origem: f.origem, icms: icmsDo(f, crt, n),
    pis: crt === 3 ? null : { tipo: "OUTR_ZERADO", cst: "49" },
    cofins: crt === 3 ? null : { tipo: "OUTR_ZERADO", cst: "49" },
    ibsCbs: crt === 3 && f.cstIbsCbs && f.cClassTrib ? { cst: f.cstIbsCbs, cClassTrib: f.cClassTrib } : null,
    tributosAproximados: tributosDo(base, f.origem, tributos.get(f.ncm)),
    informacaoAdicional: extras || null,
  };
}

/** Quanto cada pagamento abateu da conta: o troco sai do valor entregue. */
function pagamentoFiscal(p: PagamentoDaConta): PagamentoFiscal {
  return {
    forma: FORMA[p.forma], valor: dinheiro(p.valor).minus(p.trocoValor),
    cnpjCredenciadora: p.cnpjCredenciadora, bandeiraCodigo: p.bandeiraCodigo, autorizacao: p.autorizacao, descricaoOutro: p.descricaoOutro,
  };
}

export function montarPedidoFiscal(
  conta: ContaParaNota, emitente: FiscalEmitente, numeracao: DadosDaNumeracao, tributos: FiscalTributoAproximado[],
): PedidoFiscal {
  const crt = CRT[emitente.crt];
  const taxaNaNota = emitente.taxaServicoNaNota === "OUTRAS_DESPESAS";
  const porNcm = new Map(tributos.map((t) => [t.ncm, t]));
  const versao = tributos[0];
  const doc = conta.consumidorDocumento;
  return {
    ambiente: emitente.ambiente,
    emitente: {
      cnpj: emitente.cnpj, ie: emitente.inscricaoEstadual, razaoSocial: emitente.razaoSocial, nomeFantasia: emitente.nomeFantasia,
      logradouro: emitente.logradouro, numero: emitente.numero, complemento: emitente.complemento, bairro: emitente.bairro,
      codigoMunicipio: emitente.codigoMunicipio, municipio: emitente.municipio, uf: "SP", cep: emitente.cep, telefone: emitente.telefone, crt,
    },
    serie: numeracao.serie, numero: numeracao.numero, codigoNumerico: numeracao.codigoNumerico ?? null, emissao: numeracao.emissao,
    consumidor: doc ? (conta.consumidorTipo === "CNPJ" ? { cnpj: doc } : { cpf: doc }) : null,
    itens: conta.itens.map((item, i) => itemFiscal(item, i + 1, crt, taxaNaNota, porNcm)),
    pagamentos: conta.pagamentos.map(pagamentoFiscal),
    troco: conta.trocoValor,
    taxaServicoForaDaNota: taxaNaNota ? ZERO : conta.taxaServicoValor,
    fonteTributos: versao ? { fonte: versao.fonte, versao: versao.versao } : null,
    responsavelTecnico: null,
    versaoDoAplicativo: VERSAO_DO_APLICATIVO,
  };
}
