import { createHash, createPublicKey, verify, X509Certificate } from "node:crypto";
import { inspect } from "node:util";
import { describe, expect, test } from "vitest";
import { SignedXml } from "xml-crypto";
import { CertificadoInvalido } from "../certificado.js";
import { credencialDoPfx } from "../nfce/assinar.js";
import { gerarNfce } from "../nfce/nota.js";
import { CSC_DE_TESTE, credencialDeTeste, PFX_VALIDO, pedido } from "./nfce.exemplos.js";

const valor = (xml: string, tag: string) => xml.match(new RegExp(`<${tag}(?: [^>]*)?>([^<]*)</${tag}>`))?.[1] ?? "";

describe("assinatura XMLDSig", () => {
  test("o .pfx de teste rende a chave e o certificado do titular", () => {
    const c = credencialDeTeste();
    expect(c.chavePrivadaPem).toMatch(/BEGIN RSA PRIVATE KEY/);
    expect(new X509Certificate(c.certificadoPem).subject).toContain("EMPRESA FICTICIA DE TESTE LTDA");
  });

  test("a credencial não aparece em JSON nem em log", () => {
    const c = credencialDeTeste();
    expect(JSON.stringify({ c })).toBe('{"c":"[protegido]"}');
    expect(inspect({ c })).not.toMatch(/PRIVATE KEY/);
  });

  test("senha errada ou arquivo que não é .pfx dão CertificadoInvalido, sem expor detalhes", () => {
    expect(() => credencialDoPfx(PFX_VALIDO, "senha-errada")).toThrow(CertificadoInvalido);
    expect(() => credencialDoPfx(Buffer.from("nao sou um pfx"), "x")).toThrow(CertificadoInvalido);
  });

  test("assinatura confere no xml-crypto e, de forma independente, no crypto do Node", async () => {
    const credencial = credencialDeTeste();
    const n = await gerarNfce(pedido(), credencial, CSC_DE_TESTE);

    expect(n.xml).toContain('<Reference URI="#NFe' + n.chave + '">');
    expect(n.xml).toContain('<SignatureMethod Algorithm="http://www.w3.org/2000/09/xmldsig#rsa-sha1"/>');
    expect(n.xml).toContain('<Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"/><Transform Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"/>');

    // 1) Biblioteca: verificação completa (referência + assinatura).
    const verificador = new SignedXml({ publicCert: credencial.certificadoPem });
    const assinatura = n.xml.match(/<Signature[\s\S]*<\/Signature>/)![0];
    verificador.loadSignature(assinatura);
    expect(verificador.checkSignature(n.xml)).toBe(true);

    // 2) Independente: digest do infNFe canônico (namespace herdado, atributos em ordem) e RSA-SHA1 do SignedInfo.
    const infNFe = n.xml.match(/<infNFe [^>]*>[\s\S]*<\/infNFe>/)![0]
      .replace(/^<infNFe versao="4.00" Id="(NFe\d{44})">/, '<infNFe xmlns="http://www.portalfiscal.inf.br/nfe" Id="$1" versao="4.00">');
    expect(createHash("sha1").update(infNFe, "utf8").digest("base64")).toBe(n.digestValue);
    const signedInfo = n.xml.match(/<SignedInfo>[\s\S]*<\/SignedInfo>/)![0]
      .replace("<SignedInfo>", '<SignedInfo xmlns="http://www.w3.org/2000/09/xmldsig#">')
      // Na forma canônica (C14N) tag vazia sai aberta e fechada.
      .replace(/<(\w+)([^<>]*)\/>/g, "<$1$2></$1>");
    const chavePublica = createPublicKey(credencial.certificadoPem);
    expect(verify("sha1", Buffer.from(signedInfo, "utf8"), chavePublica, Buffer.from(valor(n.xml, "SignatureValue"), "base64"))).toBe(true);
  });

  test("XML alterado depois de assinado não confere mais", async () => {
    const credencial = credencialDeTeste();
    const n = await gerarNfce(pedido(), credencial, CSC_DE_TESTE);
    const adulterado = n.xml.replace("<vNF>39.90</vNF>", "<vNF>3.99</vNF>");
    const verificador = new SignedXml({ publicCert: credencial.certificadoPem });
    verificador.loadSignature(adulterado.match(/<Signature[\s\S]*<\/Signature>/)![0]);
    expect(verificador.checkSignature(adulterado)).toBe(false);
  });

  test("a chave privada não aparece no XML", async () => {
    const credencial = credencialDeTeste();
    const n = await gerarNfce(pedido(), credencial, CSC_DE_TESTE);
    const corpo = credencial.chavePrivadaPem.split("\n").slice(1, 3).join("");
    expect(n.xml).not.toContain(corpo);
    expect(n.xml).not.toContain("PRIVATE KEY");
  });
});

