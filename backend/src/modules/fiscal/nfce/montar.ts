// Monta o XML 4.00 da NFC-e (sem assinatura e sem infNFeSupl) a partir do pedido fiscal.
// Ordem dos campos = leiauteNFe_v4.00.xsd do PL_010i v1.02 (backend/src/modules/fiscal/xsd).
import { arredondar, dinheiro, percentualDe, somar, type Dinheiro, type ValorDinheiro } from "../../../shared/dinheiro.js";
import { codigoNumericoPrevisivel, montarChave, sortearCodigoNumerico, UF_SP, MODELO_NFCE } from "./chave.js";
import { dataHoraFiscal } from "./datas.js";
import { montarPagamentos, type PagamentoDaNota } from "./pagamentos.js";
import { codigoDoAmbiente } from "./qrcode.js";
import type { EmitenteFiscal, ItemFiscal, PedidoFiscal, PisCofinsDoItem } from "./tipos.js";
import { campo, decimalVariavel, grupo, moeda, textoFiscal } from "./xml.js";

export const NAMESPACE_NFE = "http://www.portalfiscal.inf.br/nfe";
export const TEXTO_HOMOLOGACAO = "NOTA FISCAL EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL";
/** Ajuste SINIEF 19/16: a partir daqui é NF-e, não NFC-e. */
export const TETO_NFCE = dinheiro("200000.00");
const MAX_ITENS = 990;
const SEM_GTIN = "SEM GTIN";

export class PedidoFiscalInvalido extends Error {}

export type NotaMontada = {
  xml: string;
  chave: string;
  codigoNumerico: string;
  valorNota: Dinheiro;
  tipoEmissao: 1 | 9;
};

type ValoresDoItem = { vProd: Dinheiro; vDesc: Dinheiro; vOutro: Dinheiro; vTotTrib: Dinheiro | null; ibs: CalculoIbsCbs | null };
type CalculoIbsCbs = { vBC: Dinheiro; vIBSUF: Dinheiro; vIBSMun: Dinheiro; vCBS: Dinheiro; pIBSUF: string; pIBSMun: string; pCBS: string } | { semValores: true };

const soDigitos = (v: string) => v.replace(/\D/g, "");

function conferirItem(item: ItemFiscal, n: number): ValoresDoItem {
  const vProd = arredondar(item.valorBruto);
  const esperado = arredondar(dinheiro(item.quantidade).times(item.valorUnitario));
  if (!vProd.equals(esperado)) throw new PedidoFiscalInvalido(`Item ${n}: valor (R$ ${vProd.toFixed(2)}) difere de quantidade × preço (R$ ${esperado.toFixed(2)}).`);
  if (dinheiro(item.quantidade).lessThanOrEqualTo(0)) throw new PedidoFiscalInvalido(`Item ${n}: quantidade precisa ser maior que zero.`);
  const vDesc = arredondar(item.desconto);
  const vOutro = arredondar(item.outros);
  if (vDesc.isNegative() || vOutro.isNegative()) throw new PedidoFiscalInvalido(`Item ${n}: desconto e acréscimo não podem ser negativos.`);
  if (vDesc.greaterThan(vProd.plus(vOutro))) throw new PedidoFiscalInvalido(`Item ${n}: desconto maior que o valor do item.`);
  if (!/^\d{8}$/.test(item.ncm)) throw new PedidoFiscalInvalido(`Item ${n}: NCM precisa de 8 dígitos.`);
  const st = (item.icms.tipo === "SN" && item.icms.csosn === "500") || (item.icms.tipo === "NORMAL" && item.icms.cst === "60");
  if (st && !item.cest) throw new PedidoFiscalInvalido(`Item ${n}: substituição tributária exige CEST.`);
  const t = item.tributosAproximados;
  const vTotTrib = t ? arredondar(somar(t.federal, t.estadual, t.municipal)) : null;
  return { vProd, vDesc, vOutro, vTotTrib, ibs: calcularIbsCbs(item, vProd.minus(vDesc).plus(vOutro)) };
}

/** Base do IBS/CBS: valor do item com desconto e acréscimo. Conferir com o contador (LC 214, transição). */
function calcularIbsCbs(item: ItemFiscal, base: Dinheiro): CalculoIbsCbs | null {
  if (!item.ibsCbs) return null;
  const a = item.ibsCbs.aliquotas;
  if (!a) return { semValores: true };
  const f = (p: ValorDinheiro) => dinheiro(p).toDecimalPlaces(4).toFixed(4);
  return {
    vBC: base, pIBSUF: f(a.ibsUf), pIBSMun: f(a.ibsMun), pCBS: f(a.cbs),
    vIBSUF: percentualDe(base, a.ibsUf), vIBSMun: percentualDe(base, a.ibsMun), vCBS: percentualDe(base, a.cbs),
  };
}

function montarIde(p: PedidoFiscal, codigoNumerico: string, digito: number, tipoEmissao: 1 | 9): string {
  const c = p.contingencia;
  return grupo("ide", [
    campo("cUF", UF_SP), campo("cNF", codigoNumerico), campo("natOp", "VENDA"), campo("mod", MODELO_NFCE),
    campo("serie", p.serie), campo("nNF", p.numero), campo("dhEmi", dataHoraFiscal(p.emissao)),
    campo("tpNF", 1), campo("idDest", 1), campo("cMunFG", p.emitente.codigoMunicipio), campo("tpImp", 4),
    campo("tpEmis", tipoEmissao), campo("cDV", digito), campo("tpAmb", codigoDoAmbiente(p.ambiente)), campo("finNFe", 1),
    campo("indFinal", 1), campo("indPres", 1), campo("procEmi", 0), campo("verProc", textoFiscal(p.versaoDoAplicativo, 20)),
    c ? [campo("dhCont", dataHoraFiscal(c.inicio)), campo("xJust", textoFiscal(c.justificativa, 256))] : null,
  ]);
}

function montarEmit(e: EmitenteFiscal): string {
  return grupo("emit", [
    campo("CNPJ", soDigitos(e.cnpj)), campo("xNome", textoFiscal(e.razaoSocial, 60)),
    campo("xFant", e.nomeFantasia ? textoFiscal(e.nomeFantasia, 60) : null),
    grupo("enderEmit", [
      campo("xLgr", textoFiscal(e.logradouro, 60)), campo("nro", textoFiscal(e.numero, 60)),
      campo("xCpl", e.complemento ? textoFiscal(e.complemento, 60) : null), campo("xBairro", textoFiscal(e.bairro, 60)),
      campo("cMun", e.codigoMunicipio), campo("xMun", textoFiscal(e.municipio, 60)), campo("UF", e.uf),
      campo("CEP", soDigitos(e.cep)), campo("cPais", "1058"), campo("xPais", "BRASIL"),
      campo("fone", e.telefone ? soDigitos(e.telefone) : null),
    ]),
    campo("IE", soDigitos(e.ie)), campo("CRT", e.crt),
  ]);
}

function montarDest(p: PedidoFiscal): string {
  const c = p.consumidor;
  if (!c) return "";
  const doc = "cpf" in c ? campo("CPF", soDigitos(c.cpf)) : campo("CNPJ", soDigitos(c.cnpj));
  return grupo("dest", [doc, campo("indIEDest", 9)]);
}

function montarIcms(item: ItemFiscal): string {
  const orig = campo("orig", item.origem);
  const i = item.icms;
  if (i.tipo === "SN") {
    const nome = i.csosn === "500" ? "ICMSSN500" : "ICMSSN102";
    return grupo("ICMS", [grupo(nome, [orig, campo("CSOSN", i.csosn)])]);
  }
  const nome = i.cst === "60" ? "ICMS60" : "ICMS40";
  return grupo("ICMS", [grupo(nome, [orig, campo("CST", i.cst)])]);
}

function montarPisCofins(tributo: "PIS" | "COFINS", t: PisCofinsDoItem | null | undefined): string {
  if (!t) return "";
  if (t.tipo === "NT") return grupo(tributo, [grupo(`${tributo}NT`, [campo("CST", t.cst)])]);
  return grupo(tributo, [grupo(`${tributo}Outr`, [
    campo("CST", t.cst), campo("vBC", "0.00"), campo(tributo === "PIS" ? "pPIS" : "pCOFINS", "0.0000"),
    campo(tributo === "PIS" ? "vPIS" : "vCOFINS", "0.00"),
  ])]);
}

function montarIbsCbs(item: ItemFiscal, calc: CalculoIbsCbs | null): string {
  if (!item.ibsCbs || !calc) return "";
  const valores = "semValores" in calc ? null : grupo("gIBSCBS", [
    campo("vBC", moeda(calc.vBC)),
    grupo("gIBSUF", [campo("pIBSUF", calc.pIBSUF), campo("vIBSUF", moeda(calc.vIBSUF))]),
    grupo("gIBSMun", [campo("pIBSMun", calc.pIBSMun), campo("vIBSMun", moeda(calc.vIBSMun))]),
    campo("vIBS", moeda(calc.vIBSUF.plus(calc.vIBSMun))),
    grupo("gCBS", [campo("pCBS", calc.pCBS), campo("vCBS", moeda(calc.vCBS))]),
  ]);
  return grupo("IBSCBS", [campo("CST", item.ibsCbs.cst), campo("cClassTrib", item.ibsCbs.cClassTrib), valores]);
}

function montarDet(p: PedidoFiscal, item: ItemFiscal, n: number, v: ValoresDoItem): string {
  const homologacao = p.ambiente === "HOMOLOGACAO" && n === 1;
  const unidade = textoFiscal(item.unidade, 6) || "UN";
  const quantidade = decimalVariavel(item.quantidade, 0, 4);
  const unitario = decimalVariavel(item.valorUnitario, 2, 10);
  const prod = grupo("prod", [
    campo("cProd", textoFiscal(item.codigo, 60)), campo("cEAN", SEM_GTIN),
    campo("xProd", homologacao ? TEXTO_HOMOLOGACAO : textoFiscal(item.descricao, 120)),
    campo("NCM", item.ncm), campo("CEST", item.cest ?? null), campo("CFOP", item.cfop),
    campo("uCom", unidade), campo("qCom", quantidade), campo("vUnCom", unitario), campo("vProd", moeda(v.vProd)),
    campo("cEANTrib", SEM_GTIN), campo("uTrib", unidade), campo("qTrib", quantidade), campo("vUnTrib", unitario),
    v.vDesc.greaterThan(0) ? campo("vDesc", moeda(v.vDesc)) : null,
    v.vOutro.greaterThan(0) ? campo("vOutro", moeda(v.vOutro)) : null,
    campo("indTot", 1),
  ]);
  const imposto = grupo("imposto", [
    v.vTotTrib ? campo("vTotTrib", moeda(v.vTotTrib)) : null,
    montarIcms(item), montarPisCofins("PIS", item.pis), montarPisCofins("COFINS", item.cofins), montarIbsCbs(item, v.ibs),
  ]);
  const adicional = item.informacaoAdicional ? textoFiscal(item.informacaoAdicional, 500) : "";
  return grupo("det", [prod, imposto, campo("infAdProd", adicional)], ` nItem="${n}"`);
}

type Somas = { vProd: Dinheiro; vDesc: Dinheiro; vOutro: Dinheiro; vNF: Dinheiro; vTotTrib: Dinheiro | null };

function somarItens(valores: ValoresDoItem[]): Somas {
  const vProd = somar(...valores.map((v) => v.vProd));
  const vDesc = somar(...valores.map((v) => v.vDesc));
  const vOutro = somar(...valores.map((v) => v.vOutro));
  const comTrib = valores.filter((v) => v.vTotTrib);
  return { vProd, vDesc, vOutro, vNF: vProd.minus(vDesc).plus(vOutro), vTotTrib: comTrib.length ? somar(...comTrib.map((v) => v.vTotTrib as Dinheiro)) : null };
}

function montarTotalIbsCbs(valores: ValoresDoItem[]): string {
  const calcs = valores.map((v) => v.ibs).filter((c): c is CalculoIbsCbs => c !== null);
  if (calcs.length === 0) return "";
  const comValores = calcs.filter((c): c is Exclude<CalculoIbsCbs, { semValores: true }> => !("semValores" in c));
  const s = (f: (c: (typeof comValores)[number]) => Dinheiro) => moeda(somar(...comValores.map(f)));
  const zero = "0.00";
  const ibsUf = somar(...comValores.map((c) => c.vIBSUF));
  const ibsMun = somar(...comValores.map((c) => c.vIBSMun));
  return grupo("IBSCBSTot", [
    campo("vBCIBSCBS", s((c) => c.vBC)),
    comValores.length ? grupo("gIBS", [
      grupo("gIBSUF", [campo("vDif", zero), campo("vDevTrib", zero), campo("vIBSUF", moeda(ibsUf))]),
      grupo("gIBSMun", [campo("vDif", zero), campo("vDevTrib", zero), campo("vIBSMun", moeda(ibsMun))]),
      campo("vIBS", moeda(ibsUf.plus(ibsMun))), campo("vCredPres", zero), campo("vCredPresCondSus", zero),
    ]) : null,
    comValores.length ? grupo("gCBS", [
      campo("vDif", zero), campo("vDevTrib", zero), campo("vCBS", s((c) => c.vCBS)), campo("vCredPres", zero), campo("vCredPresCondSus", zero),
    ]) : null,
  ]);
}

function montarTotal(somas: Somas, valores: ValoresDoItem[]): string {
  const zero = "0.00";
  return grupo("total", [
    grupo("ICMSTot", [
      campo("vBC", zero), campo("vICMS", zero), campo("vICMSDeson", zero), campo("vFCP", zero), campo("vBCST", zero),
      campo("vST", zero), campo("vFCPST", zero), campo("vFCPSTRet", zero), campo("vProd", moeda(somas.vProd)),
      campo("vFrete", zero), campo("vSeg", zero), campo("vDesc", moeda(somas.vDesc)), campo("vII", zero), campo("vIPI", zero),
      campo("vIPIDevol", zero), campo("vPIS", zero), campo("vCOFINS", zero), campo("vOutro", moeda(somas.vOutro)),
      campo("vNF", moeda(somas.vNF)), somas.vTotTrib ? campo("vTotTrib", moeda(somas.vTotTrib)) : null,
    ]),
    montarTotalIbsCbs(valores),
  ]);
}

function montarPag(pag: PagamentoDaNota): string {
  return grupo("pag", [
    ...pag.detalhes.map((d) => grupo("detPag", [
      campo("tPag", d.tPag), campo("xPag", d.xPag ? textoFiscal(d.xPag, 60) : null), campo("vPag", moeda(d.vPag)),
      d.cartao ? grupo("card", [campo("tpIntegra", 2), campo("CNPJ", d.cartao.cnpj), campo("tBand", d.cartao.tBand), campo("cAut", d.cartao.cAut ? textoFiscal(d.cartao.cAut, 128) : null)]) : null,
    ])),
    pag.troco.greaterThan(0) ? campo("vTroco", moeda(pag.troco)) : null,
  ]);
}

/** Lei 12.741/2012: valor aproximado dos tributos por esfera, com a fonte da tabela. */
function textoDosTributos(p: PedidoFiscal): string | null {
  const comTrib = p.itens.filter((i) => i.tributosAproximados);
  if (comTrib.length === 0) return null;
  const soma = (f: (i: ItemFiscal) => ValorDinheiro) => moeda(somar(...comTrib.map(f))).replace(".", ",");
  const federal = soma((i) => i.tributosAproximados!.federal);
  const estadual = soma((i) => i.tributosAproximados!.estadual);
  const municipal = soma((i) => i.tributosAproximados!.municipal);
  const fonte = p.fonteTributos ? ` Fonte: ${p.fonteTributos.fonte} ${p.fonteTributos.versao}.` : "";
  return `Tributos aproximados: R$ ${federal} federal, R$ ${estadual} estadual, R$ ${municipal} municipal (Lei 12.741/2012).${fonte}`;
}

function montarRespTec(p: PedidoFiscal): string {
  const r = p.responsavelTecnico;
  if (!r) return "";
  return grupo("infRespTec", [campo("CNPJ", soDigitos(r.cnpj)), campo("xContato", textoFiscal(r.contato, 60)), campo("email", r.email.trim()), campo("fone", soDigitos(r.telefone))]);
}

function conferirPedido(p: PedidoFiscal) {
  if (p.itens.length === 0) throw new PedidoFiscalInvalido("A nota precisa de pelo menos um item.");
  if (p.itens.length > MAX_ITENS) throw new PedidoFiscalInvalido(`A NFC-e aceita no máximo ${MAX_ITENS} itens.`);
  if (p.emitente.uf !== "SP") throw new PedidoFiscalInvalido("O motor só emite para SP.");
  if (!/^\d{7}$/.test(p.emitente.codigoMunicipio)) throw new PedidoFiscalInvalido("Código IBGE do município do emitente inválido.");
  if (p.contingencia && textoFiscal(p.contingencia.justificativa, 256).length < 15) throw new PedidoFiscalInvalido("A justificativa da contingência precisa de pelo menos 15 caracteres.");
  if (p.contingencia && p.contingencia.inicio.getTime() > p.emissao.getTime()) throw new PedidoFiscalInvalido("A contingência não pode começar depois da emissão.");
  conferirRegrasSefaz(p);
}

/**
 * CFOP aceitos na NFC-e (regra de validação da SEFAZ; lista de memória da revisão, conferir no MOC antes
 * da homologação). Um restaurante usa 5102 (tributado) e 5405 (ST).
 */
export const CFOP_NFCE = new Set(["5101", "5102", "5103", "5104", "5115", "5405", "5656", "5667", "5933"]);
const SIMPLES: ReadonlySet<number> = new Set([1, 2, 4]);

/** Regras entre campos que o XSD não confere e a SEFAZ recusa. */
function conferirRegrasSefaz(p: PedidoFiscal) {
  const simples = SIMPLES.has(p.emitente.crt);
  p.itens.forEach((item, i) => {
    const n = i + 1;
    if (simples && item.icms.tipo !== "SN") throw new PedidoFiscalInvalido(`Item ${n}: emitente do Simples informa CSOSN, não CST.`);
    if (!simples && item.icms.tipo !== "NORMAL") throw new PedidoFiscalInvalido(`Item ${n}: emitente do regime normal informa CST, não CSOSN.`);
    if (p.emitente.crt === 3 && !item.ibsCbs) throw new PedidoFiscalInvalido(`Item ${n}: no regime normal todo item leva o grupo IBS/CBS.`);
    if (!CFOP_NFCE.has(item.cfop)) throw new PedidoFiscalInvalido(`Item ${n}: CFOP ${item.cfop} não é aceito na NFC-e.`);
  });
  if (p.codigoNumerico) conferirCodigoNumerico(p.codigoNumerico, p.numero);
}

function conferirCodigoNumerico(codigo: string, numero: number) {
  if (!/^\d{8}$/.test(codigo)) throw new PedidoFiscalInvalido("O código numérico precisa de 8 dígitos.");
  if (codigoNumericoPrevisivel(codigo, numero)) throw new PedidoFiscalInvalido("Código numérico previsível: use o sorteado pelo motor.");
}

export function montarNfce(p: PedidoFiscal): NotaMontada {
  conferirPedido(p);
  const valores = p.itens.map((item, i) => conferirItem(item, i + 1));
  const somas = somarItens(valores);
  if (somas.vNF.isNegative()) throw new PedidoFiscalInvalido("Valor da nota negativo.");
  if (somas.vNF.greaterThanOrEqualTo(TETO_NFCE)) throw new PedidoFiscalInvalido("Valor igual ou acima de R$ 200.000,00 exige NF-e, não NFC-e.");
  const pag = montarPagamentos(p.pagamentos, somas.vNF, p.troco, p.taxaServicoForaDaNota);

  const tipoEmissao: 1 | 9 = p.contingencia ? 9 : 1;
  const codigoNumerico = p.codigoNumerico || sortearCodigoNumerico(p.numero);
  const { chave, digito } = montarChave({ cnpj: soDigitos(p.emitente.cnpj), emissao: p.emissao, serie: p.serie, numero: p.numero, tipoEmissao, codigoNumerico });

  const infNFe = grupo("infNFe", [
    montarIde(p, codigoNumerico, digito, tipoEmissao), montarEmit(p.emitente), montarDest(p),
    ...p.itens.map((item, i) => montarDet(p, item, i + 1, valores[i])),
    montarTotal(somas, valores), grupo("transp", [campo("modFrete", 9)]), montarPag(pag),
    grupo("infAdic", [campo("infCpl", textoDosTributos(p))]), montarRespTec(p),
  ], ` versao="4.00" Id="NFe${chave}"`);

  return { xml: `<NFe xmlns="${NAMESPACE_NFE}">${infNFe}</NFe>`, chave, codigoNumerico, valorNota: somas.vNF, tipoEmissao };
}
