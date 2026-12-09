// SEFAZ falsa, para testes e para validar as telas sem certificado nem CSC de verdade.
// Só existe em homologação e fora de produção: FISCAL_SEFAZ_SIMULADA=autorizar | rejeitar | sem-resposta | fora-do-ar | autorizar-sem-resposta.
//   sem-resposta: a autorização e o evento não respondem; a consulta responde.
//   fora-do-ar: nada responde, nem a consulta (leva à contingência offline).
//   autorizar-sem-resposta: autoriza, mas a resposta se perde; a consulta também não responde (a original "passou").
import { FalhaDeComunicacao, campoDaResposta, transporteHttps, type ChamadaSoap, type Transporte } from "./sefaz.js";
import { dataHoraFiscal } from "./nfce/datas.js";
import type { Ambiente } from "./nfce/tipos.js";

export type ModoSimulado = "autorizar" | "rejeitar" | "sem-resposta" | "fora-do-ar" | "autorizar-sem-resposta";
const MODOS: ModoSimulado[] = ["autorizar", "rejeitar", "sem-resposta", "fora-do-ar", "autorizar-sem-resposta"];
const SEM_CONSULTA: ModoSimulado[] = ["fora-do-ar", "autorizar-sem-resposta"];

const NS = "http://www.portalfiscal.inf.br/nfe";

function protNFe(chave: string, cStat: number, xMotivo: string, protocolo: string | null, agora: Date) {
  const nProt = protocolo ? `<nProt>${protocolo}</nProt>` : "";
  return `<protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><verAplic>SIMULADA</verAplic><chNFe>${chave}</chNFe>`
    + `<dhRecbto>${dataHoraFiscal(agora)}</dhRecbto>${nProt}<cStat>${cStat}</cStat><xMotivo>${xMotivo}</xMotivo></infProt></protNFe>`;
}

const soap = (corpo: string) => `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><nfeResultMsg>${corpo}</nfeResultMsg></soap:Body></soap:Envelope>`;

function retEvento(chave: string, cStat: number, xMotivo: string, protocolo: string | null, agora: Date, tpEvento = "110111") {
  const nProt = protocolo ? `<nProt>${protocolo}</nProt>` : "";
  return `<retEvento versao="1.00"><infEvento><tpAmb>2</tpAmb><verAplic>SIMULADA</verAplic><cOrgao>35</cOrgao><cStat>${cStat}</cStat>`
    + `<xMotivo>${xMotivo}</xMotivo><chNFe>${chave}</chNFe><tpEvento>${tpEvento}</tpEvento><nSeqEvento>1</nSeqEvento>`
    + `<dhRegEvento>${dataHoraFiscal(agora)}</dhRegEvento>${nProt}</infEvento></retEvento>`;
}

/** Guarda o que "autorizou" e o que "cancelou" para a consulta responder igual à SEFAZ de verdade. */
export function criarSefazSimulada(modo: () => ModoSimulado): Transporte & { autorizadas: Map<string, string>; canceladas: Map<string, string> } {
  const autorizadas = new Map<string, string>();
  /** chave → procEventoNFe do cancelamento. */
  const canceladas = new Map<string, string>();
  let sequencia = 0;
  const transporte = async ({ acao, envelope }: ChamadaSoap): Promise<string> => {
    const agora = new Date();
    const atual = modo();
    if (atual === "fora-do-ar") throw new FalhaDeComunicacao("A SEFAZ (simulada) está fora do ar.");
    if (acao.endsWith("nfeConsultaNF")) {
      if (SEM_CONSULTA.includes(atual)) throw new FalhaDeComunicacao("A SEFAZ (simulada) não respondeu à consulta.");
      const chave = campoDaResposta(envelope, "chNFe") ?? "";
      const prot = autorizadas.get(chave);
      const cancelada = canceladas.get(chave);
      const corpo = prot && cancelada
        ? `<retConsSitNFe xmlns="${NS}" versao="4.00"><tpAmb>2</tpAmb><cStat>101</cStat><xMotivo>Cancelamento de NF-e homologado</xMotivo>${prot}${cancelada}</retConsSitNFe>`
        : prot
          ? `<retConsSitNFe xmlns="${NS}" versao="4.00"><tpAmb>2</tpAmb><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo>${prot}</retConsSitNFe>`
          : `<retConsSitNFe xmlns="${NS}" versao="4.00"><tpAmb>2</tpAmb><cStat>217</cStat><xMotivo>Rejeição: NF-e não consta na base de dados da SEFAZ</xMotivo></retConsSitNFe>`;
      return soap(corpo);
    }
    if (acao.endsWith("nfeRecepcaoEvento")) {
      const m = modo();
      if (m === "sem-resposta") throw new FalhaDeComunicacao("A SEFAZ (simulada) não respondeu.");
      const chave = campoDaResposta(envelope, "chNFe") ?? "";
      const tpEvento = campoDaResposta(envelope, "tpEvento") ?? "110111";
      const lote = (corpo: string) => soap(`<retEnvEvento xmlns="${NS}" versao="1.00"><idLote>1</idLote><tpAmb>2</tpAmb><verAplic>SIMULADA</verAplic><cOrgao>35</cOrgao><cStat>128</cStat><xMotivo>Lote de Evento Processado</xMotivo>${corpo}</retEnvEvento>`);
      if (m === "rejeitar") return lote(retEvento(chave, 501, "Rejeição: Prazo de cancelamento superior ao previsto na Legislação (simulada)", null, agora));
      if (canceladas.has(chave)) return lote(retEvento(chave, 573, "Rejeição: Duplicidade de evento", null, agora));
      if (!autorizadas.has(chave)) return lote(retEvento(chave, 217, "Rejeição: NF-e não consta na base de dados da SEFAZ", null, agora));
      sequencia += 1;
      const registro = retEvento(chave, 135, "Evento registrado e vinculado a NF-e", `1352600${String(sequencia).padStart(8, "0")}`, agora, tpEvento);
      const evento = envelope.match(/<evento[\s>][\s\S]*<\/evento>/)?.[0] ?? "";
      canceladas.set(chave, `<procEventoNFe versao="1.00">${evento}${registro}</procEventoNFe>`);
      return lote(registro);
    }
    const m = modo();
    if (m === "sem-resposta") throw new FalhaDeComunicacao("A SEFAZ (simulada) não respondeu.");
    const chave = envelope.match(/Id="NFe(\d{44})"/)?.[1] ?? "";
    if (m === "rejeitar") {
      const prot = protNFe(chave, 778, "Rejeição: Informado NCM inexistente (simulada)", null, agora);
      return soap(`<retEnviNFe xmlns="${NS}" versao="4.00"><tpAmb>2</tpAmb><cStat>104</cStat><xMotivo>Lote processado</xMotivo>${prot}</retEnviNFe>`);
    }
    // Mesmo número com outra chave já autorizado: 539 (é o que a SEFAZ faz com a tentativa que passou sem resposta).
    const numero = envelope.match(/<nNF>(\d+)<\/nNF>/)?.[1];
    const outra = [...autorizadas.keys()].find((k) => k !== chave && numero !== undefined && Number(k.slice(25, 34)) === Number(numero) && k.slice(22, 25) === chave.slice(22, 25));
    if (outra) {
      const prot = protNFe(chave, 539, `Rejeição: Duplicidade de NF-e com diferença na Chave de Acesso [chNFe: ${outra}]`, null, agora);
      return soap(`<retEnviNFe xmlns="${NS}" versao="4.00"><tpAmb>2</tpAmb><cStat>104</cStat><xMotivo>Lote processado</xMotivo>${prot}</retEnviNFe>`);
    }
    sequencia += 1;
    const prot = protNFe(chave, 100, "Autorizado o uso da NF-e", `1352600${String(sequencia).padStart(8, "0")}`, agora);
    autorizadas.set(chave, prot);
    if (m === "autorizar-sem-resposta") throw new FalhaDeComunicacao("A SEFAZ (simulada) autorizou, mas a resposta não chegou.");
    return soap(`<retEnviNFe xmlns="${NS}" versao="4.00"><tpAmb>2</tpAmb><cStat>104</cStat><xMotivo>Lote processado</xMotivo>${prot}</retEnviNFe>`);
  };
  return Object.assign(transporte, { autorizadas, canceladas });
}

function modoDoAmbiente(): ModoSimulado | null {
  const valor = process.env.FISCAL_SEFAZ_SIMULADA?.trim().toLowerCase();
  if (!valor) return null;
  if (!MODOS.includes(valor as ModoSimulado)) throw new Error(`FISCAL_SEFAZ_SIMULADA inválida: use ${MODOS.join(", ")}.`);
  return valor as ModoSimulado;
}

let simulada: ReturnType<typeof criarSefazSimulada> | null = null;
let substituto: Transporte | null = null;

/** Testes injetam o transporte; null volta ao configurado. */
export function usarTransporte(t: Transporte | null) {
  substituto = t;
}

/** O transporte certo para o ambiente: o injetado (testes), a SEFAZ simulada (homologação local) ou a de verdade. */
export function transporteDoAmbiente(ambiente: Ambiente): Transporte {
  if (substituto) return substituto;
  const modo = modoDoAmbiente();
  if (!modo) return transporteHttps();
  if (ambiente !== "HOMOLOGACAO" || process.env.NODE_ENV === "production") {
    throw new Error("A SEFAZ simulada só existe em homologação, fora de produção.");
  }
  simulada ??= criarSefazSimulada(() => modoDoAmbiente() ?? "autorizar");
  return simulada;
}
