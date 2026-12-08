// Ponto de entrada do motor: pedido fiscal → XML assinado, com QR Code e validado no XSD oficial.
// Sem rede e sem banco (PR (b)); o envio à SEFAZ entra no PR (c).
import type { Dinheiro } from "../../../shared/dinheiro.js";
import { assinarNfce } from "./assinar.js";
import { diaDeSaoPaulo } from "./datas.js";
import { montarNfce } from "./montar.js";
import { montarQrCode } from "./qrcode.js";
import type { CredencialDeAssinatura, CscDoEmitente, PedidoFiscal } from "./tipos.js";
import { validarNfce } from "./validar.js";
import { campo, grupo, moeda } from "./xml.js";

export class XmlForaDoSchema extends Error {
  constructor(readonly erros: string[]) {
    super("O XML da nota não passou no schema oficial.");
  }
}

export type NotaGerada = {
  xml: string;
  chave: string;
  codigoNumerico: string;
  valorNota: Dinheiro;
  tipoEmissao: 1 | 9;
  qrCode: string;
  urlChave: string;
  digestValue: string;
};

/** O infNFeSupl fica entre o infNFe e a Signature e não entra na assinatura (o QR offline precisa do digest). */
function incluirSuplemento(xmlAssinado: string, qrCode: string, urlChave: string): string {
  const suplemento = grupo("infNFeSupl", [campo("qrCode", qrCode), campo("urlChave", urlChave)]);
  const posicao = xmlAssinado.indexOf("<Signature");
  if (posicao < 0) throw new Error("XML sem Signature.");
  return xmlAssinado.slice(0, posicao) + suplemento + xmlAssinado.slice(posicao);
}

export async function gerarNfce(pedido: PedidoFiscal, credencial: CredencialDeAssinatura, csc: CscDoEmitente): Promise<NotaGerada> {
  const montada = montarNfce(pedido);
  const { xml: assinado, digestValue } = assinarNfce(montada.xml, credencial);
  const { qrCode, urlChave } = montarQrCode({
    chave: montada.chave,
    ambiente: pedido.ambiente,
    csc,
    offline: montada.tipoEmissao === 9
      ? { diaEmissao: diaDeSaoPaulo(pedido.emissao), valorNota: moeda(montada.valorNota), digestValue }
      : null,
  });
  const xml = incluirSuplemento(assinado, qrCode, urlChave);
  const validacao = await validarNfce(xml);
  if (!validacao.valido) throw new XmlForaDoSchema(validacao.erros);
  return { ...montada, xml, qrCode, urlChave, digestValue };
}
