// Leitura do certificado A1 (.pfx) só com o Node, sem dependência nova: o contexto TLS confere a senha
// e devolve o certificado; o X509Certificate dá titular, validade e impressão digital.
import { X509Certificate } from "node:crypto";
import { createSecureContext } from "node:tls";

export type DadosDoCertificado = {
  titular: string;
  cnpj: string | null;
  validoDe: Date;
  validoAte: Date;
  impressaoDigital: string;
};

export class CertificadoInvalido extends Error {}

/** No e-CNPJ ICP-Brasil o CN é "RAZÃO SOCIAL:CNPJ". Fora disso, procura 14 dígitos seguidos no assunto. */
function cnpjDoAssunto(cn: string, assunto: string): string | null {
  const doCn = cn.split(":").at(-1)?.replace(/\D/g, "") ?? "";
  if (doCn.length === 14) return doCn;
  return assunto.match(/(?<!\d)\d{14}(?!\d)/)?.[0] ?? null;
}

export function lerCertificado(pfx: Buffer, senha: string): DadosDoCertificado {
  let der: Buffer | undefined;
  try {
    const contexto = createSecureContext({ pfx, passphrase: senha });
    const bruto = (contexto.context as { getCertificate?: () => Buffer | null }).getCertificate?.();
    der = bruto ?? undefined;
  } catch (erro) {
    const mensagem = erro instanceof Error ? erro.message : "";
    if (/mac verify|bad decrypt|password/i.test(mensagem)) throw new CertificadoInvalido("Senha do certificado incorreta.");
    // Certificados exportados por ferramentas antigas usam cifra (RC2) que o OpenSSL 3 não abre sem o modo legado.
    if (/unsupported/i.test(mensagem)) {
      throw new CertificadoInvalido("Este certificado usa uma proteção antiga que o servidor não abre. Exporte o .pfx de novo com criptografia AES (no Windows: certmgr, exportar com a chave privada).");
    }
    throw new CertificadoInvalido("O arquivo não é um certificado A1 (.pfx) válido.");
  }
  if (!der) throw new CertificadoInvalido("O arquivo não traz o certificado.");
  const x = new X509Certificate(der);
  const cn = x.subject.split("\n").find((linha) => linha.startsWith("CN="))?.slice(3) ?? "";
  return {
    titular: cn.split(":")[0] || x.subject.replace(/\n/g, ", "),
    cnpj: cnpjDoAssunto(cn, x.subject),
    validoDe: new Date(x.validFrom),
    validoAte: new Date(x.validTo),
    impressaoDigital: x.fingerprint256,
  };
}
