import { describe, expect, test } from "vitest";
import { SignedXml } from "xml-crypto";

import { digitoVerificador } from "../nfce/chave.js";
import { envelopeDoEvento, JustificativaInvalida } from "../nfce/evento.js";
import {
  chaveValida, gerarEventoSubstituicao, idDoEventoDeSubstituicao, montarEventoSubstituicao, type PedidoDeSubstituicao,
} from "../nfce/evento-substituicao.js";
import { validarEnvioDaSubstituicao, validarEnvioDoCancelamento } from "../nfce/validar.js";
import { credencialDeTeste } from "./nfce.exemplos.js";

// Dados fictícios. As chaves levam o dígito verificador correto.
const comDv = (base43: string) => `${base43}${digitoVerificador(base43)}`;
const CHAVE = comDv("3526121122233300018165001000000001118207070");
const SUBSTITUTA = comDv("3526121122233300018165001000000002118207071");
const NS = "http://www.portalfiscal.inf.br/nfe";
const pedido = (p: Partial<PedidoDeSubstituicao> = {}): PedidoDeSubstituicao => ({
  chave: CHAVE, chaveSubstituta: SUBSTITUTA, cnpjEmitente: "11222333000181", ambiente: "HOMOLOGACAO", protocolo: "135260000000001",
  justificativa: "Item lançado errado, nota refeita corretamente", quando: new Date("2026-12-09T15:10:00Z"), ...p,
});

describe("evento de cancelamento por substituição (110112)", () => {
  test("monta na ordem do leiaute, com Id, sequência 1 e a chave da substituta", () => {
    const { xml, id } = montarEventoSubstituicao(pedido());
    expect(id).toBe(`ID110112${CHAVE}01`);
    expect(idDoEventoDeSubstituicao(CHAVE)).toBe(id);
    expect(xml).toBe(
      `<evento xmlns="${NS}" versao="1.00"><infEvento Id="${id}"><cOrgao>35</cOrgao><tpAmb>2</tpAmb><CNPJ>11222333000181</CNPJ>`
      + `<chNFe>${CHAVE}</chNFe><dhEvento>2026-12-09T12:10:00-03:00</dhEvento><tpEvento>110112</tpEvento><nSeqEvento>1</nSeqEvento>`
      + `<verEvento>1.00</verEvento><detEvento versao="1.00"><descEvento>Cancelamento por substituicao</descEvento>`
      + `<cOrgaoAutor>35</cOrgaoAutor><tpAutor>1</tpAutor><verAplic>PateoPDV-1.0</verAplic><nProt>135260000000001</nProt>`
      + `<xJust>Item lançado errado, nota refeita corretamente</xJust><chNFeRef>${SUBSTITUTA}</chNFeRef></detEvento></infEvento></evento>`,
    );
    expect(montarEventoSubstituicao(pedido({ ambiente: "PRODUCAO" })).xml).toContain("<tpAmb>1</tpAmb>");
  });

  test("recusa antes da SEFAZ: chave com DV errado, substituta igual à original, justificativa curta, protocolo e CNPJ", () => {
    expect(chaveValida(CHAVE)).toBe(true);
    expect(chaveValida(`${CHAVE.slice(0, 43)}${(Number(CHAVE[43]) + 1) % 10}`)).toBe(false);
    expect(() => montarEventoSubstituicao(pedido({ chaveSubstituta: `${SUBSTITUTA.slice(0, 43)}${(Number(SUBSTITUTA[43]) + 1) % 10}` }))).toThrow(/substituta/);
    expect(() => montarEventoSubstituicao(pedido({ chave: "123" }))).toThrow(/Chave/);
    expect(() => montarEventoSubstituicao(pedido({ chaveSubstituta: CHAVE }))).toThrow(/própria/);
    expect(() => montarEventoSubstituicao(pedido({ justificativa: "curta" }))).toThrow(JustificativaInvalida);
    expect(() => montarEventoSubstituicao(pedido({ protocolo: "12" }))).toThrow(/Protocolo/);
    expect(() => montarEventoSubstituicao(pedido({ cnpjEmitente: "1" }))).toThrow(/CNPJ/);
  });

  test("assinado, passa no XSD oficial da substituição e a assinatura confere com o certificado", async () => {
    const credencial = credencialDeTeste();
    const gerado = await gerarEventoSubstituicao(pedido(), 2, credencial);
    expect(gerado.envio.startsWith(`<envEvento xmlns="${NS}" versao="1.00"><idLote>000000000000002</idLote><evento`)).toBe(true);
    expect(await validarEnvioDaSubstituicao(gerado.envio)).toEqual({ valido: true });
    const verificador = new SignedXml({ publicCert: credencial.certificadoPem });
    const assinatura = gerado.evento.match(/<Signature[\s\S]*<\/Signature>/)![0];
    verificador.loadSignature(assinatura);
    expect(verificador.checkSignature(gerado.evento)).toBe(true);
    expect(assinatura).toContain(`URI="#${gerado.id}"`);
  }, 30_000); // a primeira validação carrega o xmllint (WebAssembly)

  test("o XSD recusa evento sem assinatura, sem chNFeRef e com autor diferente de 1", async () => {
    const { xml } = montarEventoSubstituicao(pedido());
    expect((await validarEnvioDaSubstituicao(envelopeDoEvento(xml, 1))).valido).toBe(false);
    const semRef = xml.replace(/<chNFeRef>\d+<\/chNFeRef>/, "");
    expect((await validarEnvioDaSubstituicao(envelopeDoEvento(semRef, 1))).valido).toBe(false);
    const credencial = credencialDeTeste();
    const outroAutor = (await gerarEventoSubstituicao(pedido(), 1, credencial)).envio.replace("<tpAutor>1</tpAutor>", "<tpAutor>5</tpAutor>");
    const r = await validarEnvioDaSubstituicao(outroAutor);
    expect(r.valido).toBe(false);
  }, 30_000);

  test("cada evento valida só no seu pacote: o de substituição não passa no do cancelamento comum", async () => {
    const gerado = await gerarEventoSubstituicao(pedido(), 1, credencialDeTeste());
    expect((await validarEnvioDoCancelamento(gerado.envio)).valido).toBe(false);
  }, 30_000);
});

describe("envio e retorno do 110112 pelo mesmo cliente dos eventos", () => {
  const soap = (corpo: string) => `<?xml version="1.0"?><soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><nfeResultMsg>${corpo}</nfeResultMsg></soap:Body></soap:Envelope>`;
  const retorno = (cStat: number) => soap(
    `<retEnvEvento xmlns="${NS}" versao="1.00"><idLote>1</idLote><tpAmb>2</tpAmb><verAplic>SP</verAplic><cOrgao>35</cOrgao><cStat>128</cStat><xMotivo>lote</xMotivo>`
    + `<retEvento versao="1.00"><infEvento><tpAmb>2</tpAmb><verAplic>SP</verAplic><cOrgao>35</cOrgao><cStat>${cStat}</cStat><xMotivo>evento ${cStat}</xMotivo>`
    + `<chNFe>${CHAVE}</chNFe><tpEvento>110112</tpEvento><nSeqEvento>1</nSeqEvento><dhRegEvento>2026-12-09T12:11:00-03:00</dhRegEvento><nProt>135260000000077</nProt></infEvento></retEvento></retEnvEvento>`,
  );

  test("o evento gerado segue pelo enviarEvento; 135 é registro e vira procEventoNFe com o 110112", async () => {
    const { enviarEvento, montarProcEvento } = await import("../sefaz.js");
    const credencial = credencialDeTeste();
    const gerado = await gerarEventoSubstituicao(pedido(), 1, credencial);
    const r = await enviarEvento(gerado.envio, "HOMOLOGACAO", credencial, async () => retorno(135));
    expect(r).toMatchObject({ situacao: "REGISTRADO", cStat: 135, protocolo: "135260000000077" });
    if (r.situacao !== "REGISTRADO") return;
    const proc = montarProcEvento(gerado.evento, r.retEvento);
    expect(proc).toContain("<tpEvento>110112</tpEvento>");
    expect(proc).toContain(`<chNFeRef>${SUBSTITUTA}</chNFeRef>`);
  }, 30_000);

  test("um código de rejeição vira recusa", async () => {
    const { lerRetornoDoEvento } = await import("../sefaz.js");
    expect(lerRetornoDoEvento(retorno(501))).toMatchObject({ situacao: "RECUSADO", cStat: 501 });
  });
});
