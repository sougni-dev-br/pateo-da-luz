// QR Code da NFC-e, versão 2 com CSC (D-F2-8). Endereços de SP; conferir no primeiro envio à homologação.
import { createHash } from "node:crypto";
import type { Ambiente, CscDoEmitente } from "./tipos.js";

const VERSAO_QRCODE = "2";

export const ENDERECOS_SP = {
  PRODUCAO: { qrCode: "https://www.nfce.fazenda.sp.gov.br/qrcode", consulta: "https://www.nfce.fazenda.sp.gov.br/consulta" },
  HOMOLOGACAO: { qrCode: "https://www.homologacao.nfce.fazenda.sp.gov.br/qrcode", consulta: "https://www.homologacao.nfce.fazenda.sp.gov.br/consulta" },
} as const;

export const codigoDoAmbiente = (ambiente: Ambiente) => (ambiente === "PRODUCAO" ? "1" : "2");

/** Na versão 2 o identificador do CSC vai sem zeros à esquerda. */
function idDoToken(csc: CscDoEmitente): string {
  if (!/^\d{1,6}$/.test(csc.id)) throw new RangeError("Identificador do CSC inválido.");
  return String(Number(csc.id));
}

function hashSha1(texto: string): string {
  return createHash("sha1").update(texto, "utf8").digest("hex").toUpperCase();
}

/** O DigestValue (base64) vai no QR Code offline como os bytes do texto em hexadecimal. */
export function digestEmHexadecimal(digestValue: string): string {
  return Buffer.from(digestValue, "utf8").toString("hex").toUpperCase();
}

export type DadosDoQrCode = {
  chave: string;
  ambiente: Ambiente;
  csc: CscDoEmitente;
  /** Só na contingência offline. */
  offline?: { diaEmissao: string; valorNota: string; digestValue: string } | null;
};

export function montarQrCode(d: DadosDoQrCode): { qrCode: string; urlChave: string } {
  if (!/^\d{44}$/.test(d.chave)) throw new RangeError("Chave de acesso inválida.");
  if (!d.csc.codigo) throw new RangeError("CSC ausente.");
  const amb = codigoDoAmbiente(d.ambiente);
  const token = idDoToken(d.csc);
  const campos = d.offline
    ? [d.chave, VERSAO_QRCODE, amb, d.offline.diaEmissao, d.offline.valorNota, digestEmHexadecimal(d.offline.digestValue), token]
    : [d.chave, VERSAO_QRCODE, amb, token];
  const semHash = campos.join("|");
  const parametro = `${semHash}|${hashSha1(semHash + d.csc.codigo)}`;
  const enderecos = ENDERECOS_SP[d.ambiente];
  return { qrCode: `${enderecos.qrCode}?p=${parametro}`, urlChave: enderecos.consulta };
}
