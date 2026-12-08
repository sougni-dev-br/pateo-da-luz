// Cifra dos segredos fiscais (certificado A1, senha do certificado, CSC). AES-256-GCM com a chave em
// FISCAL_CHAVE_MESTRA (32 bytes em base64). O banco guarda só o envelope; a chave nunca vai ao banco nem ao navegador.
// O AAD amarra o valor ao seu lugar (tabela:id:campo): um envelope copiado para outra linha não decifra.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const VERSAO = "v1";
const TAMANHO_CHAVE = 32;

export class ChaveMestraAusente extends Error {
  constructor(motivo: string) {
    super(motivo);
  }
}

function chaveMestra(): Buffer {
  const valor = process.env.FISCAL_CHAVE_MESTRA?.trim();
  if (!valor) throw new ChaveMestraAusente("A chave mestra do fiscal (FISCAL_CHAVE_MESTRA) não está configurada no servidor.");
  const chave = Buffer.from(valor, "base64");
  if (chave.length !== TAMANHO_CHAVE) {
    throw new ChaveMestraAusente("A chave mestra do fiscal (FISCAL_CHAVE_MESTRA) precisa ter 32 bytes em base64.");
  }
  return chave;
}

/** Identifica a chave sem revelá-la: os 8 primeiros hexadecimais do SHA-256. Serve para saber com qual chave algo foi cifrado. */
const idDaChave = (chave: Buffer) => createHash("sha256").update(chave).digest("hex").slice(0, 8);

export function chaveMestraConfigurada(): boolean {
  try {
    chaveMestra();
    return true;
  } catch {
    return false;
  }
}

export type LugarDoSegredo = { tabela: string; id: string; campo: string };
const aad = (lugar: LugarDoSegredo) => Buffer.from(`${lugar.tabela}:${lugar.id}:${lugar.campo}`, "utf8");

export function cifrar(valor: Buffer | string, lugar: LugarDoSegredo): string {
  const chave = chaveMestra();
  const iv = randomBytes(12);
  const cifra = createCipheriv("aes-256-gcm", chave, iv);
  cifra.setAAD(aad(lugar));
  const dados = Buffer.concat([cifra.update(typeof valor === "string" ? Buffer.from(valor, "utf8") : valor), cifra.final()]);
  return [VERSAO, idDaChave(chave), iv.toString("base64"), cifra.getAuthTag().toString("base64"), dados.toString("base64")].join(".");
}

export function decifrar(envelope: string, lugar: LugarDoSegredo): Buffer {
  const partes = envelope.split(".");
  if (partes.length !== 5 || partes[0] !== VERSAO) throw new Error("Envelope fiscal em formato desconhecido.");
  const [, keyId, iv, tag, dados] = partes;
  const chave = chaveMestra();
  if (keyId !== idDaChave(chave)) throw new ChaveMestraAusente("O segredo foi cifrado com outra chave mestra.");
  const decifra = createDecipheriv("aes-256-gcm", chave, Buffer.from(iv, "base64"), { authTagLength: 16 });
  decifra.setAAD(aad(lugar));
  decifra.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decifra.update(Buffer.from(dados, "base64")), decifra.final()]);
}
