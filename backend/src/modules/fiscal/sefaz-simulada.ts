// SEFAZ falsa, para testes e para validar as telas sem certificado nem CSC de verdade.
// Só existe em homologação e fora de produção: FISCAL_SEFAZ_SIMULADA=autorizar | rejeitar | sem-resposta.
import { FalhaDeComunicacao, campoDaResposta, transporteHttps, type ChamadaSoap, type Transporte } from "./sefaz.js";
import { dataHoraFiscal } from "./nfce/datas.js";
import type { Ambiente } from "./nfce/tipos.js";

export type ModoSimulado = "autorizar" | "rejeitar" | "sem-resposta";
const MODOS: ModoSimulado[] = ["autorizar", "rejeitar", "sem-resposta"];

const NS = "http://www.portalfiscal.inf.br/nfe";

function protNFe(chave: string, cStat: number, xMotivo: string, protocolo: string | null, agora: Date) {
  const nProt = protocolo ? `<nProt>${protocolo}</nProt>` : "";
  return `<protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><verAplic>SIMULADA</verAplic><chNFe>${chave}</chNFe>`
    + `<dhRecbto>${dataHoraFiscal(agora)}</dhRecbto>${nProt}<cStat>${cStat}</cStat><xMotivo>${xMotivo}</xMotivo></infProt></protNFe>`;
}

const soap = (corpo: string) => `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><nfeResultMsg>${corpo}</nfeResultMsg></soap:Body></soap:Envelope>`;

/** Guarda o que "autorizou" para a consulta responder igual à SEFAZ de verdade. */
export function criarSefazSimulada(modo: () => ModoSimulado): Transporte & { autorizadas: Map<string, string> } {
  const autorizadas = new Map<string, string>();
  let sequencia = 0;
  const transporte = async ({ acao, envelope }: ChamadaSoap): Promise<string> => {
    const agora = new Date();
    if (acao.endsWith("nfeConsultaNF")) {
      const chave = campoDaResposta(envelope, "chNFe") ?? "";
      const prot = autorizadas.get(chave);
      const corpo = prot
        ? `<retConsSitNFe xmlns="${NS}" versao="4.00"><tpAmb>2</tpAmb><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo>${prot}</retConsSitNFe>`
        : `<retConsSitNFe xmlns="${NS}" versao="4.00"><tpAmb>2</tpAmb><cStat>217</cStat><xMotivo>Rejeição: NF-e não consta na base de dados da SEFAZ</xMotivo></retConsSitNFe>`;
      return soap(corpo);
    }
    const m = modo();
    if (m === "sem-resposta") throw new FalhaDeComunicacao("A SEFAZ (simulada) não respondeu.");
    const chave = envelope.match(/Id="NFe(\d{44})"/)?.[1] ?? "";
    if (m === "rejeitar") {
      const prot = protNFe(chave, 778, "Rejeição: Informado NCM inexistente (simulada)", null, agora);
      return soap(`<retEnviNFe xmlns="${NS}" versao="4.00"><tpAmb>2</tpAmb><cStat>104</cStat><xMotivo>Lote processado</xMotivo>${prot}</retEnviNFe>`);
    }
    sequencia += 1;
    const prot = protNFe(chave, 100, "Autorizado o uso da NF-e", `1352600${String(sequencia).padStart(8, "0")}`, agora);
    autorizadas.set(chave, prot);
    return soap(`<retEnviNFe xmlns="${NS}" versao="4.00"><tpAmb>2</tpAmb><cStat>104</cStat><xMotivo>Lote processado</xMotivo>${prot}</retEnviNFe>`);
  };
  return Object.assign(transporte, { autorizadas });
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
