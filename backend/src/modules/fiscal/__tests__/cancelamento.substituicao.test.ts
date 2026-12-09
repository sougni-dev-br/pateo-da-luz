import { describe, expect, test } from "vitest";
import { SignedXml } from "xml-crypto";

import { digitoVerificador } from "../nfce/chave.js";
import { envelopeDoEvento, JustificativaInvalida } from "../nfce/evento.js";
import {
  chaveValida, conferirSubstituicao, gerarEventoSubstituicao, SubstituicaoInviavel, type NotaParaConferir, idDoEventoDeSubstituicao, montarEventoSubstituicao, type PedidoDeSubstituicao,
} from "../nfce/evento-substituicao.js";
import { validarEnvioDaSubstituicao, validarEnvioDoCancelamento } from "../nfce/validar.js";
import { credencialDeTeste } from "./nfce.exemplos.js";

// Dados fictícios. As chaves levam o dígito verificador correto.
const comDv = (base43: string) => `${base43}${digitoVerificador(base43)}`;
// cUF AAMM CNPJ mod série nNF tpEmis cNF — a original é normal (1) e a substituta, contingência (9).
const montar = (nNF: string, tpEmis: string, cNF: string) => comDv(`352612112223330001816500100${nNF}${tpEmis}${cNF}`);
const CHAVE = montar("0000001", "1", "18207070");
const SUBSTITUTA = montar("0000002", "9", "18207071");
const NS = "http://www.portalfiscal.inf.br/nfe";
const pedido = (p: Partial<PedidoDeSubstituicao> = {}): PedidoDeSubstituicao => ({
  chave: CHAVE, chaveSubstituta: SUBSTITUTA, cnpjEmitente: "11222333000181", ambiente: "HOMOLOGACAO", protocolo: "135260000000001",
  justificativa: "Item lançado errado, nota refeita corretamente", quando: new Date("2026-12-09T15:10:00Z"), ...p,
});

const item = { codigo: "P1", descricao: "Prato do dia", ncm: "21069090", cfop: "5102", unidade: "UN", quantidade: "2.0000", valorUnitario: "25.00", valorTotal: "50.00" };
const nota = (p: Partial<NotaParaConferir> = {}): NotaParaConferir => ({
  chave: CHAVE, emitidaEm: new Date("2026-12-09T14:00:00Z"), autorizadaEm: new Date("2026-12-09T14:01:00Z"),
  valorTotal: "50.00", icmsTotal: "0.00", destinatario: null, itens: [item], ...p,
});
const notas = () => ({ cancelada: nota(), substituta: nota({ chave: SUBSTITUTA, emitidaEm: new Date("2026-12-09T14:30:00Z"), autorizadaEm: null }) });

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
    const gerado = await gerarEventoSubstituicao(pedido(), 2, credencial, notas());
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
    const outroAutor = (await gerarEventoSubstituicao(pedido(), 1, credencial, notas())).envio.replace("<tpAutor>1</tpAutor>", "<tpAutor>5</tpAutor>");
    const r = await validarEnvioDaSubstituicao(outroAutor);
    expect(r.valido).toBe(false);
  }, 30_000);

  test("cada evento valida só no seu pacote: o de substituição não passa no do cancelamento comum", async () => {
    const gerado = await gerarEventoSubstituicao(pedido(), 1, credencialDeTeste(), notas());
    expect((await validarEnvioDoCancelamento(gerado.envio)).valido).toBe(false);
  }, 30_000);
});

describe("conferências antes de enviar (rejeições 501 e 910 a 921)", () => {
  const quando = new Date("2026-12-09T15:10:00Z");
  const conferir = (c: Partial<NotaParaConferir> = {}, sub: Partial<NotaParaConferir> = {}, q = quando) =>
    conferirSubstituicao(nota(c), nota({ chave: SUBSTITUTA, emitidaEm: new Date("2026-12-09T14:30:00Z"), autorizadaEm: null, ...sub }), q);

  test("notas idênticas, substituta em contingência e dentro do prazo: nada a corrigir", () => {
    expect(conferir()).toEqual([]);
  });

  test("texto dos itens com zeros a mais não é diferença (10.50 = 10.5)", () => {
    expect(conferir({}, { itens: [{ ...item, quantidade: "2", valorUnitario: "25.0", valorTotal: "50" }] })).toEqual([]);
  });

  test.each([
    ["valor total", { valorTotal: "51.00" }, /915/],
    ["ICMS", { icmsTotal: "1.00" }, /916/],
    ["destinatário", { destinatario: "11144477735" }, /917/],
    ["quantidade de itens", { itens: [item, item] }, /918/],
    ["um item", { itens: [{ ...item, ncm: "21069010" }] }, /919/],
    ["emissão mais de 2 horas depois", { emitidaEm: new Date("2026-12-09T16:01:00Z") }, /914/],
  ])("recusa quando muda %s", (_nome, mudanca, codigo) => {
    expect(conferir({}, mudanca).join(" ")).toMatch(codigo);
  });

  test("tipo de emissão: a cancelada precisa ser normal e a substituta de contingência", () => {
    const normal = montar("0000003", "1", "18207072");
    expect(conferir({}, { chave: normal }).join(" ")).toMatch(/921/);
    expect(conferir({ chave: montar("0000001", "9", "18207070") }).join(" ")).toMatch(/920/);
  });

  test("outro emitente é recusado; a mesma chave nas duas também", () => {
    const outro = comDv(`352612999888777000166650010000000029${"18207071"}`.slice(0, 43));
    expect(conferir({}, { chave: outro }).join(" ")).toMatch(/911/);
    expect(conferir({}, { chave: CHAVE })[0]).toMatch(/própria/);
  });

  test("prazo: 168 horas da autorização da cancelada; sem autorização não passa", () => {
    expect(conferir({}, {}, new Date("2026-12-16T14:01:00Z"))).toEqual([]);
    expect(conferir({}, {}, new Date("2026-12-16T14:02:00Z")).join(" ")).toMatch(/501/);
    expect(conferir({ autorizadaEm: null }).join(" ")).toMatch(/580/);
  });

  test("gerar recusa com os problemas, sem montar nada, e recusa notas que não são as do pedido", async () => {
    const credencial = credencialDeTeste();
    const diferentes = { ...notas(), substituta: { ...notas().substituta, valorTotal: "99.00" } };
    await expect(gerarEventoSubstituicao(pedido(), 1, credencial, diferentes)).rejects.toBeInstanceOf(SubstituicaoInviavel);
    await expect(gerarEventoSubstituicao(pedido(), 1, credencial, { ...notas(), cancelada: nota({ chave: SUBSTITUTA }) })).rejects.toThrow(/não são as do pedido/);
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
    const gerado = await gerarEventoSubstituicao(pedido(), 1, credencial, notas());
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
