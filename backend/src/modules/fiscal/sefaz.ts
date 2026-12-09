// Cliente dos webservices da NFC-e de SP: autorização síncrona (indSinc=1), consulta pela chave e evento de cancelamento.
// SOAP 1.2 com o certificado A1 na conexão (mTLS). Nada aqui grava no banco: quem chama decide o que fazer.
// Endereços e ações SOAP: portal da SEFAZ-SP (auditoria §6.1). Conferir no primeiro envio à homologação.
import { readFileSync } from "node:fs";
import https from "node:https";
import { rootCertificates } from "node:tls";

import type { Ambiente, CredencialDeAssinatura } from "./nfce/tipos.js";

const NS_NFE = "http://www.portalfiscal.inf.br/nfe";
const NS_WSDL = "http://www.portalfiscal.inf.br/nfe/wsdl";

type Servico = "AUTORIZACAO" | "CONSULTA" | "EVENTO";

const SERVICOS: Record<Servico, { caminho: string; wsdl: string; operacao: string }> = {
  AUTORIZACAO: { caminho: "/ws/NFeAutorizacao4.asmx", wsdl: "NFeAutorizacao4", operacao: "nfeAutorizacaoLote" },
  CONSULTA: { caminho: "/ws/NFeConsultaProtocolo4.asmx", wsdl: "NFeConsultaProtocolo4", operacao: "nfeConsultaNF" },
  // Mesmo host da autorização; conferido na tabela de webservices da sped-nfe (wsnfe_4.00_mod65.xml, SP). Conferir no 1º envio.
  EVENTO: { caminho: "/ws/NFeRecepcaoEvento4.asmx", wsdl: "NFeRecepcaoEvento4", operacao: "nfeRecepcaoEvento" },
};

const HOSTS: Record<Ambiente, string> = {
  PRODUCAO: "https://nfce.fazenda.sp.gov.br",
  HOMOLOGACAO: "https://homologacao.nfce.fazenda.sp.gov.br",
};

const TIMEOUT_PADRAO_MS = 15_000;

/** A SEFAZ não respondeu, ou respondeu algo que não é a resposta do serviço. A nota pode ou não ter chegado. */
export class FalhaDeComunicacao extends Error {}

export type ChamadaSoap = { url: string; acao: string; envelope: string; credencial: CredencialDeAssinatura };
export type Transporte = (chamada: ChamadaSoap) => Promise<string>;

const codigoAmbiente = (a: Ambiente) => (a === "PRODUCAO" ? "1" : "2");

function envelope(servico: Servico, conteudo: string): string {
  const s = SERVICOS[servico];
  return `<?xml version="1.0" encoding="utf-8"?><soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope">`
    + `<soap12:Body><nfeDadosMsg xmlns="${NS_WSDL}/${s.wsdl}">${conteudo}</nfeDadosMsg></soap12:Body></soap12:Envelope>`;
}

function chamada(servico: Servico, ambiente: Ambiente, conteudo: string, credencial: CredencialDeAssinatura): ChamadaSoap {
  const s = SERVICOS[servico];
  return { url: `${HOSTS[ambiente]}${s.caminho}`, acao: `${NS_WSDL}/${s.wsdl}/${s.operacao}`, envelope: envelope(servico, conteudo), credencial };
}

// ── Leitura da resposta ─────────────────────────────────────────────────────
/** Texto de uma tag (com ou sem prefixo de namespace) dentro de um trecho. */
export function campoDaResposta(xml: string, tag: string): string | null {
  const m = xml.match(new RegExp(`<(?:\\w+:)?${tag}(?:\\s[^>]*)?>([^<]*)</(?:\\w+:)?${tag}>`));
  return m ? m[1].trim() : null;
}

/** Bloco inteiro de uma tag (o primeiro), para guardar o protNFe como veio. */
export function blocoDaResposta(xml: string, tag: string): string | null {
  const m = xml.match(new RegExp(`<(?:\\w+:)?${tag}[\\s>][\\s\\S]*?</(?:\\w+:)?${tag}>`));
  return m ? m[0] : null;
}

const AUTORIZADA = new Set([100, 150]);
/** Uso denegado (110, 301, 302, 303) e "NF-e denegada na base" (205). */
const DENEGADA = new Set([110, 205, 301, 302, 303]);
const CANCELADA = new Set([101, 135, 151, 155]);
/** Serviço paralisado: a SEFAZ não processou nada, como se não tivesse respondido. */
const PARALISADO = new Set([108, 109]);
/** Recusa passageira (consumo indevido, erro não catalogado): a nota não tem defeito; tentar de novo mais tarde. */
export const RECUSA_PASSAGEIRA = new Set([656, 999]);
const LOTE_PROCESSADO = 104;
const LOTE_SEM_RESULTADO = new Set([103, 105]);
const NAO_CONSTA = 217;

export type Protocolo = { protNFe: string; protocolo: string; recebidaEm: Date };

export type RetornoDaAutorizacao =
  | ({ situacao: "AUTORIZADA" | "DENEGADA"; cStat: number; xMotivo: string; resposta: string } & Protocolo)
  | { situacao: "REJEITADA"; cStat: number; xMotivo: string; resposta: string };

export type RetornoDaConsulta =
  | ({ situacao: "AUTORIZADA" | "DENEGADA" | "CANCELADA"; cStat: number; xMotivo: string; resposta: string } & Protocolo)
  | { situacao: "NAO_CONSTA" | "OUTRA"; cStat: number; xMotivo: string; resposta: string };

function protocoloDe(protNFe: string): Protocolo {
  const protocolo = campoDaResposta(protNFe, "nProt");
  const recebida = campoDaResposta(protNFe, "dhRecbto");
  if (!protocolo) throw new FalhaDeComunicacao("A SEFAZ autorizou sem número de protocolo na resposta.");
  return { protNFe, protocolo, recebidaEm: recebida ? new Date(recebida) : new Date() };
}

function statusDe(trecho: string, onde: string): { cStat: number; xMotivo: string } {
  const cStat = Number(campoDaResposta(trecho, "cStat"));
  if (!Number.isInteger(cStat) || cStat <= 0) throw new FalhaDeComunicacao(`Resposta da SEFAZ sem código de situação (${onde}).`);
  return { cStat, xMotivo: campoDaResposta(trecho, "xMotivo") ?? "" };
}

export function lerRetornoDaAutorizacao(resposta: string): RetornoDaAutorizacao {
  const ret = blocoDaResposta(resposta, "retEnviNFe");
  if (!ret) throw new FalhaDeComunicacao("Resposta da SEFAZ sem retEnviNFe.");
  const lote = statusDe(ret, "lote");
  if (PARALISADO.has(lote.cStat)) throw new FalhaDeComunicacao(`SEFAZ com o serviço paralisado (${lote.cStat}).`);
  // 103/105: lote recebido ou em processamento (não deveria no modo síncrono): o resultado sai na consulta pela chave.
  if (LOTE_SEM_RESULTADO.has(lote.cStat)) throw new FalhaDeComunicacao(`Lote sem resultado ainda (${lote.cStat}).`);
  if (lote.cStat !== LOTE_PROCESSADO) return { situacao: "REJEITADA", ...lote, resposta };
  const prot = blocoDaResposta(ret, "protNFe");
  if (!prot) throw new FalhaDeComunicacao("Lote processado sem protNFe na resposta.");
  const nota = statusDe(prot, "nota");
  if (AUTORIZADA.has(nota.cStat)) return { situacao: "AUTORIZADA", ...nota, resposta, ...protocoloDe(prot) };
  if (DENEGADA.has(nota.cStat)) return { situacao: "DENEGADA", ...nota, resposta, ...protocoloDe(prot) };
  return { situacao: "REJEITADA", ...nota, resposta };
}

export function lerRetornoDaConsulta(resposta: string): RetornoDaConsulta {
  const ret = blocoDaResposta(resposta, "retConsSitNFe");
  if (!ret) throw new FalhaDeComunicacao("Resposta da SEFAZ sem retConsSitNFe.");
  const s = statusDe(ret, "consulta");
  if (PARALISADO.has(s.cStat)) throw new FalhaDeComunicacao(`SEFAZ com o serviço paralisado (${s.cStat}).`);
  if (s.cStat === NAO_CONSTA) return { situacao: "NAO_CONSTA", ...s, resposta };
  const prot = blocoDaResposta(ret, "protNFe");
  if (prot) {
    const nota = statusDe(prot, "protocolo");
    if (CANCELADA.has(s.cStat)) return { situacao: "CANCELADA", ...s, resposta, ...protocoloDe(prot) };
    if (AUTORIZADA.has(nota.cStat)) return { situacao: "AUTORIZADA", ...nota, resposta, ...protocoloDe(prot) };
    if (DENEGADA.has(nota.cStat)) return { situacao: "DENEGADA", ...nota, resposta, ...protocoloDe(prot) };
  }
  return { situacao: "OUTRA", ...s, resposta };
}

// ── Evento de cancelamento ──────────────────────────────────────────────────
const LOTE_DE_EVENTO_PROCESSADO = 128;
/** 135: evento registrado e vinculado à nota; 155: cancelamento homologado fora de prazo (a SEFAZ aceitou mesmo assim). */
const EVENTO_REGISTRADO = new Set([135, 155]);
/** Duplicidade de evento: o mesmo cancelamento já foi registrado (uma tentativa anterior passou sem a resposta chegar). */
const EVENTO_DUPLICADO = 573;

export type RetornoDoEvento =
  | { situacao: "REGISTRADO"; cStat: number; xMotivo: string; protocolo: string; registradoEm: Date; retEvento: string; resposta: string }
  | { situacao: "DUPLICADO" | "RECUSADO"; cStat: number; xMotivo: string; resposta: string };

function registroDoEvento(retEvento: string): { protocolo: string; registradoEm: Date } {
  const protocolo = campoDaResposta(retEvento, "nProt");
  const quando = campoDaResposta(retEvento, "dhRegEvento");
  if (!protocolo) throw new FalhaDeComunicacao("A SEFAZ registrou o evento sem número de protocolo na resposta.");
  return { protocolo, registradoEm: quando ? new Date(quando) : new Date() };
}

export function lerRetornoDoEvento(resposta: string): RetornoDoEvento {
  const ret = blocoDaResposta(resposta, "retEnvEvento");
  if (!ret) throw new FalhaDeComunicacao("Resposta da SEFAZ sem retEnvEvento.");
  const lote = statusDe(ret, "lote de evento");
  if (PARALISADO.has(lote.cStat)) throw new FalhaDeComunicacao(`SEFAZ com o serviço paralisado (${lote.cStat}).`);
  if (lote.cStat !== LOTE_DE_EVENTO_PROCESSADO) return { situacao: "RECUSADO", ...lote, resposta };
  const retEvento = blocoDaResposta(ret, "retEvento");
  if (!retEvento) throw new FalhaDeComunicacao("Lote de evento processado sem retEvento na resposta.");
  const evento = statusDe(retEvento, "evento");
  if (EVENTO_REGISTRADO.has(evento.cStat)) return { situacao: "REGISTRADO", ...evento, ...registroDoEvento(retEvento), retEvento, resposta };
  if (evento.cStat === EVENTO_DUPLICADO) return { situacao: "DUPLICADO", ...evento, resposta };
  return { situacao: "RECUSADO", ...evento, resposta };
}

/**
 * O cancelamento que a consulta pela chave mostra (procEventoNFe do 110111 registrado), para quando o envio respondeu
 * duplicidade: a nota já estava cancelada por uma tentativa anterior. Sem ele, null.
 */
export function cancelamentoNaConsulta(resposta: string): { procEvento: string; protocolo: string; registradoEm: Date } | null {
  for (const m of resposta.matchAll(/<(?:\w+:)?procEventoNFe[\s>][\s\S]*?<\/(?:\w+:)?procEventoNFe>/g)) {
    const bloco = m[0];
    const retEvento = blocoDaResposta(bloco, "retEvento");
    if (!retEvento || campoDaResposta(bloco, "tpEvento") !== "110111") continue;
    if (!EVENTO_REGISTRADO.has(Number(campoDaResposta(retEvento, "cStat")))) continue;
    // Arquivo que vale sozinho para o contador: com a declaração e o namespace (dentro da consulta ele vinha herdado).
    const comNamespace = /^<(?:\w+:)?procEventoNFe[^>]*\sxmlns=/.test(bloco) ? bloco : bloco.replace(/^<((?:\w+:)?procEventoNFe)/, `<$1 xmlns="${NS_NFE}"`);
    return { procEvento: `<?xml version="1.0" encoding="UTF-8"?>${comNamespace}`, ...registroDoEvento(retEvento) };
  }
  return null;
}

/** procEventoNFe: o evento assinado com o retorno da SEFAZ, o arquivo do cancelamento que vai ao contador. */
export function montarProcEvento(eventoAssinado: string, retEvento: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?><procEventoNFe xmlns="${NS_NFE}" versao="1.00">${semDeclaracao(eventoAssinado)}${retEvento}</procEventoNFe>`;
}

// ── Chamadas ────────────────────────────────────────────────────────────────
const semDeclaracao = (xml: string) => xml.replace(/^<\?xml[^>]*\?>/, "");

/** idLote: 15 dígitos; o número da nota basta (um documento por lote). */
const idDoLote = (numero: number) => String(numero).padStart(15, "0");

export async function autorizarNfce(
  xmlNfe: string, numero: number, ambiente: Ambiente, credencial: CredencialDeAssinatura, transporte: Transporte,
): Promise<RetornoDaAutorizacao> {
  const conteudo = `<enviNFe xmlns="${NS_NFE}" versao="4.00"><idLote>${idDoLote(numero)}</idLote><indSinc>1</indSinc>${semDeclaracao(xmlNfe)}</enviNFe>`;
  return lerRetornoDaAutorizacao(await transporte(chamada("AUTORIZACAO", ambiente, conteudo, credencial)));
}

export async function consultarNfce(chave: string, ambiente: Ambiente, credencial: CredencialDeAssinatura, transporte: Transporte): Promise<RetornoDaConsulta> {
  if (!/^\d{44}$/.test(chave)) throw new Error("Chave de acesso inválida.");
  const conteudo = `<consSitNFe xmlns="${NS_NFE}" versao="4.00"><tpAmb>${codigoAmbiente(ambiente)}</tpAmb><xServ>CONSULTAR</xServ><chNFe>${chave}</chNFe></consSitNFe>`;
  return lerRetornoDaConsulta(await transporte(chamada("CONSULTA", ambiente, conteudo, credencial)));
}

/** Envia o lote do evento de cancelamento (já assinado e validado: nfce/evento.ts). */
export async function enviarEvento(envio: string, ambiente: Ambiente, credencial: CredencialDeAssinatura, transporte: Transporte): Promise<RetornoDoEvento> {
  return lerRetornoDoEvento(await transporte(chamada("EVENTO", ambiente, envio, credencial)));
}

/** nfeProc: a nota assinada com o protocolo da SEFAZ, o arquivo que se guarda e se entrega ao contador. */
export function montarProcNfe(xmlNfe: string, protNFe: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="${NS_NFE}" versao="4.00">${semDeclaracao(xmlNfe)}${protNFe}</nfeProc>`;
}

// ── Transporte HTTPS ────────────────────────────────────────────────────────
/** As raízes ICP-Brasil não vêm no Node: FISCAL_SEFAZ_CA_ARQUIVO aponta um .pem com elas (somadas às de sempre). */
function autoridades(): string[] | undefined {
  const arquivo = process.env.FISCAL_SEFAZ_CA_ARQUIVO?.trim();
  return arquivo ? [...rootCertificates, readFileSync(arquivo, "utf8")] : undefined;
}

export type OpcoesHttps = { timeoutMs?: number; ca?: string[] };

export function transporteHttps(opcoes: OpcoesHttps = {}): Transporte {
  const timeout = opcoes.timeoutMs ?? (Number(process.env.FISCAL_SEFAZ_TIMEOUT_MS) || TIMEOUT_PADRAO_MS);
  return ({ url, acao, envelope: corpo, credencial }) => new Promise<string>((resolve, reject) => {
    const req = https.request(url, {
      method: "POST",
      key: credencial.chavePrivadaPem,
      cert: credencial.certificadoPem,
      ca: opcoes.ca ?? autoridades(),
      headers: { "Content-Type": `application/soap+xml; charset=utf-8; action="${acao}"`, "Content-Length": Buffer.byteLength(corpo) },
      timeout,
    }, (res) => {
      const partes: Buffer[] = [];
      res.on("data", (p: Buffer) => partes.push(p));
      res.on("end", () => {
        const texto = Buffer.concat(partes).toString("utf8");
        if (res.statusCode !== 200) return reject(new FalhaDeComunicacao(`SEFAZ respondeu HTTP ${res.statusCode}.`));
        resolve(texto);
      });
      res.on("error", (e) => reject(new FalhaDeComunicacao(`Conexão com a SEFAZ caiu: ${e.message}`)));
    });
    req.on("timeout", () => req.destroy(new FalhaDeComunicacao(`A SEFAZ não respondeu em ${Math.round(timeout / 1000)} s.`)));
    req.on("error", (e) => reject(e instanceof FalhaDeComunicacao ? e : new FalhaDeComunicacao(`Sem conexão com a SEFAZ: ${e.message}`)));
    req.end(corpo);
  });
}
