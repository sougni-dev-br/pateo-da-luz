// Validação contra os XSD oficiais versionados (PL_010i v1.02), com xmllint em WebAssembly (sem binário).
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { validateXML } from "xmllint-wasm";

export const PACOTE_DE_SCHEMAS = "PL_010i_v1.02";
const ARQUIVOS = ["nfe_v4.00.xsd", "leiauteNFe_v4.00.xsd", "tiposBasico_v4.00.xsd", "DFeTiposBasicos_v1.00.xsd", "xmldsig-core-schema_v1.01.xsd"];

/** No build, scripts/copiar-xsd.mjs põe os .xsd em dist/; sem ele (tsc solto), cai na pasta de src/. */
function pastaDosSchemas(): string {
  const aqui = dirname(fileURLToPath(import.meta.url));
  const candidata = join(aqui, "..", "xsd", PACOTE_DE_SCHEMAS);
  if (existsSync(candidata)) return candidata;
  const emSrc = candidata.replace(`${sep}dist${sep}`, `${sep}src${sep}`);
  if (existsSync(emSrc)) return emSrc;
  throw new Error(`Schemas ${PACOTE_DE_SCHEMAS} não encontrados.`);
}

let schemas: Array<{ fileName: string; contents: Uint8Array }> | null = null;
function carregarSchemas() {
  if (!schemas) {
    const pasta = pastaDosSchemas();
    schemas = ARQUIVOS.map((fileName) => ({ fileName, contents: new Uint8Array(readFileSync(join(pasta, fileName))) }));
  }
  return schemas;
}

export type ResultadoDaValidacao = { valido: true } | { valido: false; erros: string[] };

/** Valida o XML completo (NFe com infNFeSupl e Signature). Mensagens sem o conteúdo do XML. */
export async function validarNfce(xml: string): Promise<ResultadoDaValidacao> {
  const [principal, ...demais] = carregarSchemas();
  const r = await validateXML({ xml: [{ fileName: "nota.xml", contents: xml }], schema: [principal], preload: demais });
  if (r.valid) return { valido: true };
  // O xmllint cita o valor recusado: CPF, CNPJ e chave saem mascarados.
  return { valido: false, erros: r.errors.map((e) => e.message.trim().replace(/\d{11,}/g, "•••")).slice(0, 20) };
}
