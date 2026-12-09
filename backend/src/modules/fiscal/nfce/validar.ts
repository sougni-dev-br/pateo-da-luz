// Validação contra os XSD oficiais versionados, com xmllint em WebAssembly (sem binário):
// a nota no PL_010i v1.02 e o evento de cancelamento no Evento_Canc_PL_v1.01 (cada pacote só com os seus arquivos).
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { validateXML } from "xmllint-wasm";

export const PACOTE_DE_SCHEMAS = "PL_010i_v1.02";
export const PACOTE_DO_CANCELAMENTO = "Evento_Canc_PL_v1.01";
export const PACOTE_DA_SUBSTITUICAO = "Evento_CancSubst_v1.01";

/** O primeiro arquivo de cada pacote é o schema principal; os demais entram como pré-carregados. */
const PACOTES: Record<string, string[]> = {
  [PACOTE_DE_SCHEMAS]: ["nfe_v4.00.xsd", "leiauteNFe_v4.00.xsd", "tiposBasico_v4.00.xsd", "DFeTiposBasicos_v1.00.xsd", "xmldsig-core-schema_v1.01.xsd"],
  [PACOTE_DO_CANCELAMENTO]: ["envEventoCancNFe_v1.00.xsd", "leiauteEventoCancNFe_v1.00.xsd", "tiposBasico_v1.03.xsd", "xmldsig-core-schema_v1.01.xsd"],
  [PACOTE_DA_SUBSTITUICAO]: ["envEventoCancSubst_v1.00.xsd", "leiauteEventoCancSubst_v1.00.xsd", "tiposBasico_v1.03.xsd", "xmldsig-core-schema_v1.01.xsd"],
};

/** No build, scripts/copiar-xsd.mjs põe os .xsd em dist/; sem ele (tsc solto), cai na pasta de src/. */
function pastaDosSchemas(pacote: string): string {
  const aqui = dirname(fileURLToPath(import.meta.url));
  const candidata = join(aqui, "..", "xsd", pacote);
  if (existsSync(candidata)) return candidata;
  const emSrc = candidata.replace(`${sep}dist${sep}`, `${sep}src${sep}`);
  if (existsSync(emSrc)) return emSrc;
  throw new Error(`Schemas ${pacote} não encontrados.`);
}

type Schema = { fileName: string; contents: Uint8Array };
const carregados = new Map<string, Schema[]>();
function carregarSchemas(pacote: string): Schema[] {
  let schemas = carregados.get(pacote);
  if (!schemas) {
    const pasta = pastaDosSchemas(pacote);
    schemas = PACOTES[pacote].map((fileName) => ({ fileName, contents: new Uint8Array(readFileSync(join(pasta, fileName))) }));
    carregados.set(pacote, schemas);
  }
  return schemas;
}

export type ResultadoDaValidacao = { valido: true } | { valido: false; erros: string[] };

async function validarNoPacote(xml: string, pacote: string, nome: string): Promise<ResultadoDaValidacao> {
  const [principal, ...demais] = carregarSchemas(pacote);
  const r = await validateXML({ xml: [{ fileName: nome, contents: xml }], schema: [principal], preload: demais });
  if (r.valid) return { valido: true };
  // O xmllint cita o valor recusado: CPF, CNPJ e chave saem mascarados.
  return { valido: false, erros: r.errors.map((e) => e.message.trim().replace(/\d{11,}/g, "•••")).slice(0, 20) };
}

/** Valida o XML completo (NFe com infNFeSupl e Signature). Mensagens sem o conteúdo do XML. */
export const validarNfce = (xml: string) => validarNoPacote(xml, PACOTE_DE_SCHEMAS, "nota.xml");

/** Valida o lote de envio do evento de cancelamento (envEvento com o evento assinado). */
export const validarEnvioDoCancelamento = (xml: string) => validarNoPacote(xml, PACOTE_DO_CANCELAMENTO, "evento.xml");

/** Valida o lote de envio do evento de cancelamento por substituição (110112). */
export const validarEnvioDaSubstituicao = (xml: string) => validarNoPacote(xml, PACOTE_DA_SUBSTITUICAO, "evento.xml");
