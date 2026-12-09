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

/** Prazo do 110112: 168 horas (7 dias) da autorização da nota cancelada (regra 2P12-18); estados podem reduzir. */
export const PRAZO_DA_SUBSTITUICAO_HORAS = 168;
/** A substituta tem de ser emitida em até 2 horas depois da cancelada (rejeição 914). */
export const JANELA_DA_SUBSTITUTA_HORAS = 2;
const HORA_MS = 3_600_000;

export type ItemParaConferir = {
  codigo: string; ean?: string | null; descricao: string; ncm: string; cfop: string; unidade: string;
  quantidade: string; valorUnitario: string; valorTotal: string; compoeTotal?: boolean;
};
/** O que a SEFAZ compara entre as duas notas; quem chama monta a partir da nota gravada. */
export type NotaParaConferir = {
  chave: string;
  emitidaEm: Date;
  /** Quando a SEFAZ autorizou (só a cancelada precisa). */
  autorizadaEm?: Date | null;
  valorTotal: string;
  icmsTotal: string;
  /** CPF/CNPJ do consumidor, ou null sem identificação. */
  destinatario: string | null;
  itens: ItemParaConferir[];
};

export class SubstituicaoInviavel extends Error {
  constructor(readonly problemas: string[]) {
    super(`A substituição não pode ser enviada: ${problemas.join(" ")}`);
  }
}

/** Tipo de emissão na chave: posição 35 (1 = normal; 9 = contingência offline). */
const tipoDeEmissao = (chave: string) => chave[34];
/** "10.50" e "10.5" são o mesmo valor. */
const numero = (v: string) => (Number.isFinite(Number(v)) ? String(Number(v)) : v);
const chaveDoItem = (i: ItemParaConferir) =>
  [i.codigo, i.ean ?? "", i.descricao, i.ncm, i.cfop, i.unidade, numero(i.quantidade), numero(i.valorUnitario), numero(i.valorTotal), i.compoeTotal === false ? "0" : "1"].join("|");

/**
 * As conferências da SEFAZ (rejeições 501, 910 a 921 e 920), feitas antes de enviar para não tomar rejeição à toa.
 * Devolve os problemas; lista vazia = pode enviar. A SEFAZ continua sendo quem decide.
 */
export function conferirSubstituicao(cancelada: NotaParaConferir, substituta: NotaParaConferir, quando: Date): string[] {
  const problemas: string[] = [];
  if (!chaveValida(cancelada.chave) || !chaveValida(substituta.chave)) return ["Chave de acesso inválida."];
  if (cancelada.chave === substituta.chave) return ["A nota substituta não pode ser a própria nota cancelada."];
  if (tipoDeEmissao(cancelada.chave) !== "1") problemas.push("A nota cancelada precisa ter sido emitida em emissão normal (920).");
  if (tipoDeEmissao(substituta.chave) === "1") problemas.push("A nota substituta precisa ser de contingência (921).");
  const mesmoEmitente = cancelada.chave.slice(0, 2) === substituta.chave.slice(0, 2)
    && cancelada.chave.slice(6, 20) === substituta.chave.slice(6, 20) && cancelada.chave.slice(20, 22) === substituta.chave.slice(20, 22);
  if (!mesmoEmitente) problemas.push("A substituta precisa ser do mesmo emitente, UF e modelo (911).");
  if (!cancelada.autorizadaEm) problemas.push("A nota cancelada precisa estar autorizada (580).");
  else if (quando.getTime() - cancelada.autorizadaEm.getTime() > PRAZO_DA_SUBSTITUICAO_HORAS * HORA_MS) problemas.push(`Passou de ${PRAZO_DA_SUBSTITUICAO_HORAS} horas da autorização (501).`);
  if (substituta.emitidaEm.getTime() - cancelada.emitidaEm.getTime() > JANELA_DA_SUBSTITUTA_HORAS * HORA_MS) problemas.push(`A substituta foi emitida mais de ${JANELA_DA_SUBSTITUTA_HORAS} horas depois da cancelada (914).`);
  if (numero(cancelada.valorTotal) !== numero(substituta.valorTotal)) problemas.push("O valor total das duas notas é diferente (915).");
  if (numero(cancelada.icmsTotal) !== numero(substituta.icmsTotal)) problemas.push("O ICMS total das duas notas é diferente (916).");
  if ((cancelada.destinatario ?? "") !== (substituta.destinatario ?? "")) problemas.push("O destinatário das duas notas é diferente (917).");
  if (cancelada.itens.length !== substituta.itens.length) problemas.push("A quantidade de itens das duas notas é diferente (918).");
  else if (cancelada.itens.some((item, i) => chaveDoItem(item) !== chaveDoItem(substituta.itens[i]))) problemas.push("Algum item é diferente entre as duas notas (919).");
  return problemas;
}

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

/** Confere as duas notas, monta, assina e valida. Fora do schema é erro de programa (o PDV não deixa sair evento inválido). */
export async function gerarEventoSubstituicao(
  p: PedidoDeSubstituicao, numeroDaNota: number, credencial: CredencialDeAssinatura, notas: { cancelada: NotaParaConferir; substituta: NotaParaConferir },
): Promise<EventoGerado> {
  if (notas.cancelada.chave !== p.chave || notas.substituta.chave !== p.chaveSubstituta) throw new Error("As notas conferidas não são as do pedido.");
  const problemas = conferirSubstituicao(notas.cancelada, notas.substituta, p.quando);
  if (problemas.length > 0) throw new SubstituicaoInviavel(problemas);
  const { xml, id } = montarEventoSubstituicao(p);
  const { xml: assinado } = assinarElemento(xml, credencial, "infEvento", "evento");
  const evento = assinado.replace(/^<\?xml[^>]*\?>/, "");
  const envio = envelopeDoEvento(evento, numeroDaNota);
  const validacao = await validarEnvioDaSubstituicao(envio);
  if (!validacao.valido) throw new XmlForaDoSchema(validacao.erros);
  return { evento, envio, id };
}
