import { describe, expect, test } from "vitest";
import { SignedXml } from "xml-crypto";

import { envelopeDoEvento, gerarEventoCancelamento, idDoEvento, JustificativaInvalida, montarEventoCancelamento, type PedidoDeCancelamento } from "../nfce/evento.js";
import { validarEnvioDoCancelamento } from "../nfce/validar.js";
import { cancelamentoNaConsulta, enviarEvento, FalhaDeComunicacao, lerRetornoDoEvento, montarProcEvento } from "../sefaz.js";
import { criarSefazSimulada } from "../sefaz-simulada.js";
import { credencialDeTeste } from "./nfce.exemplos.js";

// Dados fictícios.
const CHAVE = "35261211222333000181650010000000011182070702";
const pedido = (p: Partial<PedidoDeCancelamento> = {}): PedidoDeCancelamento => ({
  chave: CHAVE, cnpjEmitente: "11222333000181", ambiente: "HOMOLOGACAO", protocolo: "135260000000001",
  justificativa: "Cliente desistiu da compra após o fechamento", quando: new Date("2026-12-08T15:10:00Z"), ...p,
});
const NS = "http://www.portalfiscal.inf.br/nfe";
const soap = (corpo: string) => `<?xml version="1.0"?><soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><nfeResultMsg>${corpo}</nfeResultMsg></soap:Body></soap:Envelope>`;
const ret = (cStat: number, nProt: string | null = "135260000000099") =>
  `<retEvento versao="1.00"><infEvento><tpAmb>2</tpAmb><verAplic>SP</verAplic><cOrgao>35</cOrgao><cStat>${cStat}</cStat><xMotivo>evento ${cStat}</xMotivo>`
  + `<chNFe>${CHAVE}</chNFe><tpEvento>110111</tpEvento><nSeqEvento>1</nSeqEvento><dhRegEvento>2026-12-08T12:11:00-03:00</dhRegEvento>${nProt ? `<nProt>${nProt}</nProt>` : ""}</infEvento></retEvento>`;
const lote = (cStat: number, corpo = "") => soap(`<retEnvEvento xmlns="${NS}" versao="1.00"><idLote>1</idLote><tpAmb>2</tpAmb><verAplic>SP</verAplic><cOrgao>35</cOrgao><cStat>${cStat}</cStat><xMotivo>lote ${cStat}</xMotivo>${corpo}</retEnvEvento>`);

describe("evento de cancelamento (110111)", () => {
  test("monta na ordem do leiaute, com Id, sequência 1 e hora de Brasília", () => {
    const { xml, id } = montarEventoCancelamento(pedido());
    expect(id).toBe(`ID110111${CHAVE}01`);
    expect(idDoEvento(CHAVE)).toBe(id);
    expect(xml).toBe(
      `<evento xmlns="${NS}" versao="1.00"><infEvento Id="${id}"><cOrgao>35</cOrgao><tpAmb>2</tpAmb><CNPJ>11222333000181</CNPJ>`
      + `<chNFe>${CHAVE}</chNFe><dhEvento>2026-12-08T12:10:00-03:00</dhEvento><tpEvento>110111</tpEvento><nSeqEvento>1</nSeqEvento>`
      + `<verEvento>1.00</verEvento><detEvento versao="1.00"><descEvento>Cancelamento</descEvento><nProt>135260000000001</nProt>`
      + `<xJust>Cliente desistiu da compra após o fechamento</xJust></detEvento></infEvento></evento>`,
    );
    expect(montarEventoCancelamento(pedido({ ambiente: "PRODUCAO" })).xml).toContain("<tpAmb>1</tpAmb>");
  });

  test("justificativa: curta demais é recusada antes da SEFAZ; espaços e caracteres fora do leiaute saem; teto de 255", () => {
    expect(() => montarEventoCancelamento(pedido({ justificativa: "   muito curta   " }))).toThrow(JustificativaInvalida);
    expect(montarEventoCancelamento(pedido({ justificativa: "  Erro   de lançamento <mesa 12> 🙂 " })).xml).toContain("<xJust>Erro de lançamento &lt;mesa 12&gt;</xJust>");
    expect(montarEventoCancelamento(pedido({ justificativa: "x".repeat(400) })).xml).toContain(`<xJust>${"x".repeat(255)}</xJust>`);
  });

  test("dados que não são do leiaute são erro de programa", () => {
    expect(() => montarEventoCancelamento(pedido({ chave: "123" }))).toThrow(/Chave/);
    expect(() => montarEventoCancelamento(pedido({ protocolo: "12" }))).toThrow(/Protocolo/);
    expect(() => montarEventoCancelamento(pedido({ cnpjEmitente: "1" }))).toThrow(/CNPJ/);
  });

  test("assinado, passa no XSD oficial do cancelamento e a assinatura confere com o certificado", async () => {
    const credencial = credencialDeTeste();
    const gerado = await gerarEventoCancelamento(pedido(), 1, credencial);
    expect(gerado.envio.startsWith(`<envEvento xmlns="${NS}" versao="1.00"><idLote>000000000000001</idLote><evento`)).toBe(true);
    expect(await validarEnvioDoCancelamento(gerado.envio)).toEqual({ valido: true });
    const verificador = new SignedXml({ publicCert: credencial.certificadoPem });
    const assinatura = gerado.evento.match(/<Signature[\s\S]*<\/Signature>/)![0];
    verificador.loadSignature(assinatura);
    expect(verificador.checkSignature(gerado.evento)).toBe(true);
    expect(assinatura).toContain(`URI="#${gerado.id}"`);
  }, 30_000); // a primeira validação carrega o xmllint (WebAssembly)

  test("o XSD recusa evento sem assinatura (a validação está mesmo ligada)", async () => {
    const r = await validarEnvioDoCancelamento(envelopeDoEvento(montarEventoCancelamento(pedido()).xml, 1));
    expect(r.valido).toBe(false);
  });
});

describe("retorno do evento", () => {
  test("128 + 135 é registro, com protocolo e hora da SEFAZ; 155 também", () => {
    const r = lerRetornoDoEvento(lote(128, ret(135)));
    expect(r).toMatchObject({ situacao: "REGISTRADO", cStat: 135, protocolo: "135260000000099" });
    expect(r.situacao === "REGISTRADO" && r.registradoEm.toISOString()).toBe("2026-12-08T15:11:00.000Z");
    expect(lerRetornoDoEvento(lote(128, ret(155))).situacao).toBe("REGISTRADO");
  });

  test("573 é duplicidade; outro código é recusa (inclusive o lote recusado inteiro)", () => {
    expect(lerRetornoDoEvento(lote(128, ret(573, null)))).toMatchObject({ situacao: "DUPLICADO", cStat: 573 });
    expect(lerRetornoDoEvento(lote(128, ret(501, null)))).toMatchObject({ situacao: "RECUSADO", cStat: 501, xMotivo: "evento 501" });
    expect(lerRetornoDoEvento(lote(215))).toMatchObject({ situacao: "RECUSADO", cStat: 215 });
  });

  test("paralisado, sem retEnvEvento, sem retEvento ou registro sem protocolo contam como falta de resposta", () => {
    for (const c of [108, 109]) expect(() => lerRetornoDoEvento(lote(c))).toThrow(FalhaDeComunicacao);
    expect(() => lerRetornoDoEvento(soap("<outra/>"))).toThrow(FalhaDeComunicacao);
    expect(() => lerRetornoDoEvento(lote(128))).toThrow(FalhaDeComunicacao);
    expect(() => lerRetornoDoEvento(lote(128, ret(135, null)))).toThrow(FalhaDeComunicacao);
  });

  test("procEventoNFe junta o evento assinado e o retorno; a consulta acha o cancelamento registrado", () => {
    const proc = montarProcEvento(`<?xml version="1.0"?><evento versao="1.00"><infEvento><tpEvento>110111</tpEvento></infEvento></evento>`, ret(135));
    expect(proc).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?><procEventoNFe xmlns="[^"]+" versao="1.00"><evento versao="1.00">/);
    expect(proc.endsWith("</retEvento></procEventoNFe>")).toBe(true);
    const consulta = soap(`<retConsSitNFe><cStat>101</cStat>${proc.replace(/^<\?xml[^>]*\?>/, "")}</retConsSitNFe>`);
    expect(cancelamentoNaConsulta(consulta)).toMatchObject({ protocolo: "135260000000099" });
    // Tirado da consulta (onde o namespace vinha herdado), o arquivo vale sozinho: declaração e namespace.
    const semNs = soap(`<retConsSitNFe xmlns="${NS}"><cStat>101</cStat>${proc.replace(/^<\?xml[^>]*\?>/, "").replace(` xmlns="${NS}"`, "")}</retConsSitNFe>`);
    expect(cancelamentoNaConsulta(semNs)!.procEvento.startsWith(`<?xml version="1.0" encoding="UTF-8"?><procEventoNFe xmlns="${NS}" versao="1.00">`)).toBe(true);
    expect(cancelamentoNaConsulta(soap("<retConsSitNFe><cStat>100</cStat></retConsSitNFe>"))).toBeNull();
  });
});

describe("SEFAZ simulada: cancelamento", () => {
  test("cancela a autorizada, responde duplicidade na segunda vez e a consulta passa a mostrar 101", async () => {
    let modo: "autorizar" | "rejeitar" | "sem-resposta" = "autorizar";
    const sefaz = criarSefazSimulada(() => modo);
    sefaz.autorizadas.set(CHAVE, "<protNFe/>");
    const credencial = credencialDeTeste();
    const { envio } = await gerarEventoCancelamento(pedido(), 1, credencial);
    expect((await enviarEvento(envio, "HOMOLOGACAO", credencial, sefaz)).situacao).toBe("REGISTRADO");
    expect((await enviarEvento(envio, "HOMOLOGACAO", credencial, sefaz)).situacao).toBe("DUPLICADO");
    expect(sefaz.canceladas.get(CHAVE)).toContain("<procEventoNFe");
    modo = "rejeitar";
    expect((await enviarEvento(envio, "HOMOLOGACAO", credencial, sefaz))).toMatchObject({ situacao: "RECUSADO", cStat: 501 });
    modo = "sem-resposta";
    await expect(enviarEvento(envio, "HOMOLOGACAO", credencial, sefaz)).rejects.toThrow(FalhaDeComunicacao);
  }, 30_000);
});
