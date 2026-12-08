import https from "node:https";
import type { AddressInfo } from "node:net";

import forge from "node-forge";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { lerDanfe, chaveEmGrupos } from "../emissao/danfe.service.js";
import {
  autorizarNfce, consultarNfce, FalhaDeComunicacao, lerRetornoDaAutorizacao, lerRetornoDaConsulta, montarProcNfe, transporteHttps,
  type ChamadaSoap,
} from "../sefaz.js";
import { criarSefazSimulada } from "../sefaz-simulada.js";
import { credencialDeTeste } from "./nfce.exemplos.js";

const NS = "http://www.portalfiscal.inf.br/nfe";
const CHAVE = "35261211222333000181650010000000011182070702";
const soap = (corpo: string) => `<?xml version="1.0"?><soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><nfeResultMsg>${corpo}</nfeResultMsg></soap:Body></soap:Envelope>`;
const prot = (cStat: number, nProt: string | null = "135260000000001") =>
  `<protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><chNFe>${CHAVE}</chNFe><dhRecbto>2026-12-07T12:00:00-03:00</dhRecbto>${nProt ? `<nProt>${nProt}</nProt>` : ""}<cStat>${cStat}</cStat><xMotivo>motivo ${cStat}</xMotivo></infProt></protNFe>`;
const lote = (cStat: number, corpo = "") => soap(`<retEnviNFe xmlns="${NS}" versao="4.00"><tpAmb>2</tpAmb><cStat>${cStat}</cStat><xMotivo>lote ${cStat}</xMotivo>${corpo}</retEnviNFe>`);
const consulta = (cStat: number, corpo = "") => soap(`<retConsSitNFe xmlns="${NS}" versao="4.00"><tpAmb>2</tpAmb><cStat>${cStat}</cStat><xMotivo>consulta ${cStat}</xMotivo>${corpo}</retConsSitNFe>`);

describe("retorno da autorização", () => {
  test("lote processado com 100 é autorização, com protocolo e data da SEFAZ", () => {
    const r = lerRetornoDaAutorizacao(lote(104, prot(100)));
    expect(r).toMatchObject({ situacao: "AUTORIZADA", cStat: 100, protocolo: "135260000000001" });
    expect("recebidaEm" in r && r.recebidaEm.toISOString()).toBe("2026-12-07T15:00:00.000Z");
  });

  test("150 (fora de prazo) também autoriza; 110/205/301/302/303 são denegação; o resto é rejeição", () => {
    expect(lerRetornoDaAutorizacao(lote(104, prot(150))).situacao).toBe("AUTORIZADA");
    for (const c of [110, 205, 301, 302, 303]) expect(lerRetornoDaAutorizacao(lote(104, prot(c))).situacao).toBe("DENEGADA");
    expect(lerRetornoDaAutorizacao(lote(104, prot(778, null)))).toMatchObject({ situacao: "REJEITADA", cStat: 778, xMotivo: "motivo 778" });
    // Lote recusado inteiro (por exemplo, 225: falha no schema): rejeição com o código do lote.
    expect(lerRetornoDaAutorizacao(lote(225))).toMatchObject({ situacao: "REJEITADA", cStat: 225 });
  });

  test("serviço paralisado, resposta sem o serviço ou autorização sem protocolo contam como falta de resposta", () => {
    for (const c of [108, 109]) expect(() => lerRetornoDaAutorizacao(lote(c))).toThrow(FalhaDeComunicacao);
    // 103/105: lote recebido ou em processamento, sem resultado: tratado como resposta que não chegou (vai à consulta).
    for (const c of [103, 105]) expect(() => lerRetornoDaAutorizacao(lote(c))).toThrow(FalhaDeComunicacao);
    expect(() => lerRetornoDaAutorizacao(soap("<html>erro</html>"))).toThrow(FalhaDeComunicacao);
    expect(() => lerRetornoDaAutorizacao(lote(104))).toThrow(FalhaDeComunicacao);
    expect(() => lerRetornoDaAutorizacao(lote(104, prot(100, null)))).toThrow(FalhaDeComunicacao);
  });
});

describe("retorno da consulta", () => {
  test("217 é 'não consta'; protocolo 100 é autorizada; 302 é denegada; cancelada pelo status da consulta", () => {
    expect(lerRetornoDaConsulta(consulta(217)).situacao).toBe("NAO_CONSTA");
    expect(lerRetornoDaConsulta(consulta(100, prot(100)))).toMatchObject({ situacao: "AUTORIZADA", protocolo: "135260000000001" });
    expect(lerRetornoDaConsulta(consulta(302, prot(302))).situacao).toBe("DENEGADA");
    expect(lerRetornoDaConsulta(consulta(101, prot(100))).situacao).toBe("CANCELADA");
    expect(lerRetornoDaConsulta(consulta(999)).situacao).toBe("OUTRA");
    expect(() => lerRetornoDaConsulta(consulta(108))).toThrow(FalhaDeComunicacao);
  });

  test("a consulta recusa chave que não tem 44 dígitos antes de chamar a SEFAZ", async () => {
    let chamou = false;
    await expect(consultarNfce("123", "HOMOLOGACAO", credencialDeTeste(), async () => { chamou = true; return ""; })).rejects.toThrow(/Chave/);
    expect(chamou).toBe(false);
  });
});

describe("envelope e nfeProc", () => {
  test("autorização vai em SOAP 1.2 para o endereço de homologação, lote síncrono com idLote de 15 dígitos", async () => {
    let chamada: ChamadaSoap | null = null;
    const nota = `<?xml version="1.0" encoding="UTF-8"?><NFe xmlns="${NS}"><infNFe Id="NFe${CHAVE}"/></NFe>`;
    await autorizarNfce(nota, 42, "HOMOLOGACAO", credencialDeTeste(), async (c) => { chamada = c; return lote(104, prot(100)); });
    expect(chamada!.url).toBe("https://homologacao.nfce.fazenda.sp.gov.br/ws/NFeAutorizacao4.asmx");
    expect(chamada!.acao).toMatch(/nfeAutorizacaoLote$/);
    expect(chamada!.envelope).toContain("<idLote>000000000000042</idLote><indSinc>1</indSinc><NFe");
    expect(chamada!.envelope).not.toContain("<?xml version=\"1.0\" encoding=\"UTF-8\"?><NFe");
  });

  test("nfeProc junta a nota e o protNFe, sem a declaração XML no meio", () => {
    const proc = montarProcNfe(`<?xml version="1.0"?><NFe/>`, prot(100));
    expect(proc).toMatch(/^<\?xml[^>]*\?><nfeProc xmlns="http:\/\/www.portalfiscal.inf.br\/nfe" versao="4.00"><NFe\/><protNFe/);
    expect(proc.match(/<\?xml/g)).toHaveLength(1);
  });

  test("a SEFAZ simulada consulta igual à verdadeira: só consta o que ela autorizou", async () => {
    const sefaz = criarSefazSimulada(() => "autorizar");
    const credencial = credencialDeTeste();
    const nota = `<NFe xmlns="${NS}"><infNFe Id="NFe${CHAVE}"/></NFe>`;
    expect((await consultarNfce(CHAVE, "HOMOLOGACAO", credencial, sefaz)).situacao).toBe("NAO_CONSTA");
    expect((await autorizarNfce(nota, 1, "HOMOLOGACAO", credencial, sefaz)).situacao).toBe("AUTORIZADA");
    expect((await consultarNfce(CHAVE, "HOMOLOGACAO", credencial, sefaz)).situacao).toBe("AUTORIZADA");
  });
});

/** Certificado de servidor autoassinado para "localhost", só destes testes. */
function servidorDeTeste() {
  const chaves = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = chaves.publicKey;
  cert.serialNumber = "01";
  cert.validity.notBefore = new Date(Date.now() - 60_000);
  cert.validity.notAfter = new Date(Date.now() + 3_600_000);
  const nome = [{ name: "commonName", value: "localhost" }];
  cert.setSubject(nome);
  cert.setIssuer(nome);
  cert.setExtensions([{ name: "subjectAltName", altNames: [{ type: 2, value: "localhost" }] }]);
  cert.sign(chaves.privateKey, forge.md.sha256.create());
  return { key: forge.pki.privateKeyToPem(chaves.privateKey), cert: forge.pki.certificateToPem(cert) };
}

describe("transporte HTTPS com o certificado do emitente (mTLS)", () => {
  const tls = servidorDeTeste();
  let porta = 0;
  let comportamento: "responder" | "erro500" | "calar" = "responder";
  const recebido: { certificadoDoCliente?: string; acao?: string; corpo?: string } = {};
  const servidor = https.createServer({ ...tls, requestCert: true, rejectUnauthorized: false }, (req, res) => {
    const partes: Buffer[] = [];
    req.on("data", (p: Buffer) => partes.push(p));
    req.on("end", () => {
      const socket = req.socket as import("node:tls").TLSSocket;
      recebido.certificadoDoCliente = socket.getPeerCertificate().subject?.CN;
      recebido.acao = String(req.headers["content-type"]);
      recebido.corpo = Buffer.concat(partes).toString("utf8");
      if (comportamento === "calar") return;
      if (comportamento === "erro500") { res.writeHead(500); return res.end("falha"); }
      res.writeHead(200, { "Content-Type": "application/soap+xml" });
      res.end(lote(104, prot(100)));
    });
  });

  beforeAll(() => new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", () => { porta = (servidor.address() as AddressInfo).port; ok(); })));
  afterAll(() => new Promise<void>((ok) => { servidor.closeAllConnections(); servidor.close(() => ok()); }));

  const chamada = (): ChamadaSoap => ({ url: `https://localhost:${porta}/ws/NFeAutorizacao4.asmx`, acao: "teste/nfeAutorizacaoLote", envelope: "<x/>", credencial: credencialDeTeste() });

  test("apresenta o certificado A1 na conexão e manda a ação SOAP no Content-Type", async () => {
    comportamento = "responder";
    const resposta = await transporteHttps({ ca: [tls.cert] })(chamada());
    expect(lerRetornoDaAutorizacao(resposta).situacao).toBe("AUTORIZADA");
    expect(recebido.certificadoDoCliente).toMatch(/EMPRESA FICTICIA DE TESTE LTDA/);
    expect(recebido.acao).toBe('application/soap+xml; charset=utf-8; action="teste/nfeAutorizacaoLote"');
    expect(recebido.corpo).toBe("<x/>");
  });

  test("servidor que não é de confiança não recebe a nota", async () => {
    comportamento = "responder";
    recebido.corpo = undefined;
    await expect(transporteHttps({ ca: [] })(chamada())).rejects.toThrow(FalhaDeComunicacao);
    expect(recebido.corpo).toBeUndefined();
  });

  test("HTTP diferente de 200 e silêncio além do prazo viram falha de comunicação", async () => {
    comportamento = "erro500";
    await expect(transporteHttps({ ca: [tls.cert] })(chamada())).rejects.toThrow(/HTTP 500/);
    comportamento = "calar";
    await expect(transporteHttps({ ca: [tls.cert], timeoutMs: 300 })(chamada())).rejects.toThrow(/não respondeu/);
  });
});

describe("DANFE lido do XML autorizado", () => {
  const xml = `<nfeProc><NFe><infNFe Id="NFe${CHAVE}"><ide><serie>1</serie><nNF>7</nNF><dhEmi>2026-12-07T12:00:00-03:00</dhEmi><tpAmb>1</tpAmb></ide>`
    + `<emit><CNPJ>11222333000181</CNPJ><xNome>Restaurante Ficticio Ltda</xNome><xFant>Ficticio</xFant><enderEmit><xLgr>Rua A</xLgr><nro>1</nro><xBairro>Centro</xBairro><xMun>Sao Paulo</xMun><UF>SP</UF></enderEmit><IE>123</IE></emit>`
    + `<dest><CPF>12345678909</CPF><indIEDest>9</indIEDest></dest>`
    + `<det nItem="1"><prod><cProd>PE01</cProd><xProd>Prato</xProd><uCom>UN</uCom><qCom>2.0000</qCom><vUnCom>25.00</vUnCom><vProd>50.00</vProd></prod></det>`
    + `<det nItem="2"><prod><cProd>SC01</cProd><xProd>Suco</xProd><uCom>UN</uCom><qCom>1.0000</qCom><vUnCom>9.50</vUnCom><vProd>9.50</vProd></prod></det>`
    + `<total><ICMSTot><vProd>59.50</vProd><vDesc>5.00</vDesc><vOutro>0.00</vOutro><vNF>54.50</vNF><vTotTrib>12.34</vTotTrib></ICMSTot></total>`
    + `<pag><detPag><tPag>03</tPag><vPag>20.00</vPag></detPag><detPag><tPag>01</tPag><vPag>40.00</vPag></detPag><vTroco>5.50</vTroco></pag>`
    + `</infNFe><infNFeSupl><qrCode>x</qrCode><urlChave>https://consulta.exemplo</urlChave></infNFeSupl></NFe>${prot(100)}</nfeProc>`;

  test("itens, totais, pagamentos e protocolo vêm do XML; CPF do consumidor sai mascarado", () => {
    const d = lerDanfe(xml);
    expect(d).toMatchObject({
      ambiente: "PRODUCAO", avisoHomologacao: null, numero: "7", serie: "1", protocolo: "135260000000001",
      emitente: { cnpj: "11222333000181", nomeFantasia: "Ficticio", endereco: "Rua A, 1, Centro, Sao Paulo, SP" },
      totais: { produtos: "59.50", desconto: "5.00", total: "54.50", tributosAproximados: "12.34" },
      pagamentos: [{ forma: "Cartão de crédito", valor: "20.00" }, { forma: "Dinheiro", valor: "40.00" }], troco: "5.50",
      consumidor: { tipo: "CPF", texto: "***.***.***-09" }, urlConsulta: "https://consulta.exemplo",
    });
    expect(d.itens.map((i) => i.descricao)).toEqual(["Prato", "Suco"]);
    expect(JSON.stringify(d)).not.toContain("12345678909");
  });

  test("chave em 11 grupos de 4", () => {
    expect(chaveEmGrupos(CHAVE).split(" ")).toEqual(["3526", "1211", "2223", "3300", "0181", "6500", "1000", "0000", "0111", "8207", "0702"]);
  });
});
