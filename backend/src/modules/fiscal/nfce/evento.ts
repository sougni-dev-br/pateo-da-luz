// Evento de cancelamento da NFC-e (110111, leiaute 1.00): montar, assinar e validar no XSD oficial (Evento_Canc_PL_v1.01).
// Sem rede e sem banco: quem chama envia (sefaz.ts) e grava.
import { assinarElemento } from "./assinar.js";
import { UF_SP } from "./chave.js";
import { dataHoraFiscal } from "./datas.js";
import type { Ambiente, CredencialDeAssinatura } from "./tipos.js";
import { validarEnvioDoCancelamento } from "./validar.js";
import { campo, grupo, textoFiscal } from "./xml.js";
import { XmlForaDoSchema } from "./nota.js";

export const NS_NFE = "http://www.portalfiscal.inf.br/nfe";
const TIPO_CANCELAMENTO = "110111";
/** Um cancelamento por nota: a sequência é sempre 1 (repetir o mesmo evento a SEFAZ responde duplicidade). */
const SEQUENCIA = 1;
/** Justificativa: TJust do leiaute (15 a 255 caracteres). */
export const JUSTIFICATIVA_MINIMA = 15;
export const JUSTIFICATIVA_MAXIMA = 255;

export class JustificativaInvalida extends Error {}

export type PedidoDeCancelamento = {
  chave: string;
  cnpjEmitente: string;
  ambiente: Ambiente;
  /** Protocolo de autorização da nota (nProt). */
  protocolo: string;
  justificativa: string;
  quando: Date;
};

export type EventoGerado = { evento: string; envio: string; id: string };

/** A justificativa como vai ao XML (TString, sem espaços sobrando); curta demais é recusada aqui, antes da SEFAZ. */
export function justificativaFiscal(texto: string): string {
  const limpa = textoFiscal(texto, JUSTIFICATIVA_MAXIMA);
  if (limpa.length < JUSTIFICATIVA_MINIMA) throw new JustificativaInvalida(`A justificativa precisa de pelo menos ${JUSTIFICATIVA_MINIMA} caracteres.`);
  return limpa;
}

export const idDoEvento = (chave: string) => `ID${TIPO_CANCELAMENTO}${chave}${String(SEQUENCIA).padStart(2, "0")}`;

export function montarEventoCancelamento(p: PedidoDeCancelamento): { xml: string; id: string } {
  if (!/^\d{44}$/.test(p.chave)) throw new Error("Chave de acesso inválida.");
  if (!/^\d{14}$/.test(p.cnpjEmitente)) throw new Error("CNPJ do emitente inválido.");
  if (!/^\d{15}$/.test(p.protocolo)) throw new Error("Protocolo de autorização inválido.");
  const id = idDoEvento(p.chave);
  const infEvento = grupo("infEvento", [
    campo("cOrgao", UF_SP), campo("tpAmb", p.ambiente === "PRODUCAO" ? "1" : "2"), campo("CNPJ", p.cnpjEmitente),
    campo("chNFe", p.chave), campo("dhEvento", dataHoraFiscal(p.quando)), campo("tpEvento", TIPO_CANCELAMENTO),
    campo("nSeqEvento", SEQUENCIA), campo("verEvento", "1.00"),
    grupo("detEvento", [campo("descEvento", "Cancelamento"), campo("nProt", p.protocolo), campo("xJust", justificativaFiscal(p.justificativa))], ` versao="1.00"`),
  ], ` Id="${id}"`);
  return { xml: `<evento xmlns="${NS_NFE}" versao="1.00">${infEvento}</evento>`, id };
}

/** O lote de envio (um evento por lote): idLote de 15 dígitos a partir do número da nota. */
export const envelopeDoEvento = (eventoAssinado: string, numeroDaNota: number) =>
  `<envEvento xmlns="${NS_NFE}" versao="1.00"><idLote>${String(numeroDaNota).padStart(15, "0")}</idLote>${eventoAssinado}</envEvento>`;

/** Monta, assina e valida. Fora do schema é erro de programa (o PDV não deixa sair evento inválido). */
export async function gerarEventoCancelamento(p: PedidoDeCancelamento, numeroDaNota: number, credencial: CredencialDeAssinatura): Promise<EventoGerado> {
  const { xml, id } = montarEventoCancelamento(p);
  const { xml: assinado } = assinarElemento(xml, credencial, "infEvento", "evento");
  const evento = assinado.replace(/^<\?xml[^>]*\?>/, "");
  const envio = envelopeDoEvento(evento, numeroDaNota);
  const validacao = await validarEnvioDoCancelamento(envio);
  if (!validacao.valido) throw new XmlForaDoSchema(validacao.erros);
  return { evento, envio, id };
}
