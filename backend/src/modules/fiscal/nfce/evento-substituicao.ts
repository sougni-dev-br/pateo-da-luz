// Evento de cancelamento por substituição da NFC-e (110112, leiaute 1.00, NT 2018.004): montar, assinar e validar
// no XSD oficial (Evento_CancSubst_v1.01). Sem rede e sem banco: quem chama envia (sefaz.ts) e grava.
import { assinarElemento } from "./assinar.js";
import { digitoVerificador, UF_SP } from "./chave.js";
import { dataHoraFiscal } from "./datas.js";
import { envelopeDoEvento, justificativaFiscal, NS_NFE, type EventoGerado } from "./evento.js";
import { XmlForaDoSchema } from "./nota.js";
import type { Ambiente, CredencialDeAssinatura } from "./tipos.js";
import { validarEnvioDaSubstituicao } from "./validar.js";
import { campo, grupo } from "./xml.js";

const TIPO_SUBSTITUICAO = "110112";
/** Um evento por nota: a sequência é sempre 1. */
const SEQUENCIA = 1;
/** tpAutor do leiaute: 1 = empresa emitente (o único valor aceito neste evento). */
const AUTOR_EMITENTE = "1";
/** verAplic: TVerAplic, de 1 a 20 caracteres. */
const VERSAO_DO_APLICATIVO = "PateoPDV-1.0";

export type PedidoDeSubstituicao = {
  /** Chave da NFC-e que está sendo cancelada. */
  chave: string;
  /** Chave da NFC-e que a substitui (chNFeRef). */
  chaveSubstituta: string;
  cnpjEmitente: string;
  ambiente: Ambiente;
  /** Protocolo de autorização da nota cancelada (nProt). */
  protocolo: string;
  justificativa: string;
  quando: Date;
};

export const idDoEventoDeSubstituicao = (chave: string) => `ID${TIPO_SUBSTITUICAO}${chave}${String(SEQUENCIA).padStart(2, "0")}`;

/** Chave com 44 dígitos e dígito verificador correto (a SEFAZ rejeita a substituta com DV errado). */
export function chaveValida(chave: string): boolean {
  return /^\d{44}$/.test(chave) && digitoVerificador(chave.slice(0, 43)) === Number(chave[43]);
}

export function montarEventoSubstituicao(p: PedidoDeSubstituicao): { xml: string; id: string } {
  if (!chaveValida(p.chave)) throw new Error("Chave de acesso inválida.");
  if (!chaveValida(p.chaveSubstituta)) throw new Error("Chave da nota substituta inválida.");
  if (p.chave === p.chaveSubstituta) throw new Error("A nota substituta não pode ser a própria nota cancelada.");
  if (!/^\d{14}$/.test(p.cnpjEmitente)) throw new Error("CNPJ do emitente inválido.");
  if (!/^\d{15}$/.test(p.protocolo)) throw new Error("Protocolo de autorização inválido.");
  const id = idDoEventoDeSubstituicao(p.chave);
  const infEvento = grupo("infEvento", [
    campo("cOrgao", UF_SP), campo("tpAmb", p.ambiente === "PRODUCAO" ? "1" : "2"), campo("CNPJ", p.cnpjEmitente),
    campo("chNFe", p.chave), campo("dhEvento", dataHoraFiscal(p.quando)), campo("tpEvento", TIPO_SUBSTITUICAO),
    campo("nSeqEvento", SEQUENCIA), campo("verEvento", "1.00"),
    grupo("detEvento", [
      campo("descEvento", "Cancelamento por substituicao"), campo("cOrgaoAutor", UF_SP), campo("tpAutor", AUTOR_EMITENTE),
      campo("verAplic", VERSAO_DO_APLICATIVO), campo("nProt", p.protocolo), campo("xJust", justificativaFiscal(p.justificativa)),
      campo("chNFeRef", p.chaveSubstituta),
    ], ` versao="1.00"`),
  ], ` Id="${id}"`);
  return { xml: `<evento xmlns="${NS_NFE}" versao="1.00">${infEvento}</evento>`, id };
}

/** Monta, assina e valida. Fora do schema é erro de programa (o PDV não deixa sair evento inválido). */
export async function gerarEventoSubstituicao(p: PedidoDeSubstituicao, numeroDaNota: number, credencial: CredencialDeAssinatura): Promise<EventoGerado> {
  const { xml, id } = montarEventoSubstituicao(p);
  const { xml: assinado } = assinarElemento(xml, credencial, "infEvento", "evento");
  const evento = assinado.replace(/^<\?xml[^>]*\?>/, "");
  const envio = envelopeDoEvento(evento, numeroDaNota);
  const validacao = await validarEnvioDaSubstituicao(envio);
  if (!validacao.valido) throw new XmlForaDoSchema(validacao.erros);
  return { evento, envio, id };
}
