// Assinatura XMLDSig enveloped do infNFe: C14N, RSA-SHA1, SHA1, certificado em X509Data (leiaute 4.00).
// A chave privada sai do .pfx só na memória, na hora de assinar, e nunca vai para log ou resposta.
import forge from "node-forge";
import { SignedXml } from "xml-crypto";
import { CertificadoInvalido } from "../certificado.js";
import type { CredencialDeAssinatura } from "./tipos.js";
import { protegerSegredo } from "./segredo.js";

const C14N = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
const ENVELOPED = "http://www.w3.org/2000/09/xmldsig#enveloped-signature";
const RSA_SHA1 = "http://www.w3.org/2000/09/xmldsig#rsa-sha1";
const SHA1 = "http://www.w3.org/2000/09/xmldsig#sha1";

/** Abre o .pfx (inclusive os antigos com RC2/3DES) e devolve a chave e o certificado do titular. */
export function credencialDoPfx(pfx: Buffer, senha: string): CredencialDeAssinatura {
  let p12: forge.pkcs12.Pkcs12Pfx;
  try {
    p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(forge.util.createBuffer(pfx.toString("binary"))), false, senha);
  } catch {
    throw new CertificadoInvalido("Não foi possível abrir o certificado com a senha guardada.");
  }
  const chaves = [
    ...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] ?? []),
    ...(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] ?? []),
  ].filter((b) => b.key);
  const certificados = (p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? []).filter((b) => b.cert);
  const chave = chaves[0]?.key as forge.pki.rsa.PrivateKey | undefined;
  if (!chave) throw new CertificadoInvalido("O certificado não traz a chave privada.");
  // O certificado do titular é o que tem a mesma chave pública (o .pfx pode trazer a cadeia junto).
  const doTitular = certificados.find((b) => {
    const pub = b.cert!.publicKey as forge.pki.rsa.PublicKey;
    return pub.n.equals(chave.n) && pub.e.equals(chave.e);
  });
  if (!doTitular?.cert) throw new CertificadoInvalido("O certificado do titular não está no arquivo.");
  return protegerSegredo({ chavePrivadaPem: forge.pki.privateKeyToPem(chave), certificadoPem: forge.pki.certificateToPem(doTitular.cert) });
}

const corpoDoPem = (pem: string) => pem.replace(/-----(BEGIN|END) CERTIFICATE-----/g, "").replace(/\s+/g, "");

/**
 * Assina o elemento `alvo` (com atributo Id) e põe a Signature como último filho de `pai`. Devolve o XML e o DigestValue.
 * Serve à nota (infNFe em NFe) e aos eventos (infEvento em evento): o mesmo padrão do leiaute.
 */
export function assinarElemento(xml: string, credencial: CredencialDeAssinatura, alvo: string, pai: string): { xml: string; digestValue: string } {
  const sig = new SignedXml({
    privateKey: credencial.chavePrivadaPem,
    publicCert: credencial.certificadoPem,
    signatureAlgorithm: RSA_SHA1,
    canonicalizationAlgorithm: C14N,
    getKeyInfoContent: () => `<X509Data><X509Certificate>${corpoDoPem(credencial.certificadoPem)}</X509Certificate></X509Data>`,
  });
  sig.addReference({ xpath: `//*[local-name(.)='${alvo}']`, transforms: [ENVELOPED, C14N], digestAlgorithm: SHA1 });
  sig.computeSignature(xml, { location: { reference: `//*[local-name(.)='${pai}']`, action: "append" } });
  const assinado = sig.getSignedXml();
  const digestValue = assinado.match(/<DigestValue>([^<]+)<\/DigestValue>/)?.[1];
  if (!digestValue) throw new Error("Assinatura sem DigestValue.");
  return { xml: assinado, digestValue };
}

/** Assina o infNFe e põe a Signature como último filho de NFe. */
export const assinarNfce = (xml: string, credencial: CredencialDeAssinatura) => assinarElemento(xml, credencial, "infNFe", "NFe");
