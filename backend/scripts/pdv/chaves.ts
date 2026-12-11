// Chave de assinatura das versões do PDV (Ed25519). A privada é guardada cifrada com a senha de quem publica, com
// scrypt: se o arquivo vazar, testar senhas custa caro (o PEM cifrado do Node usa só 2048 iterações de PBKDF2).
import { createCipheriv, createDecipheriv, createPrivateKey, generateKeyPairSync, randomBytes, scryptSync, sign } from "node:crypto";

export const TAMANHO_MINIMO_DA_SENHA = 12;

const FORMATO = "shine-pdv-chave-1";
const SCRYPT = { N: 2 ** 17, r: 8, p: 1 };
const derivar = (senha: string, sal: Buffer, custo: typeof SCRYPT) =>
  scryptSync(senha.normalize("NFC"), sal, 32, { ...custo, maxmem: 256 * 1024 * 1024 });

export function gerarChaves(senha: string): { publica: string; privada: string } {
  if (senha.length < TAMANHO_MINIMO_DA_SENHA) throw new Error(`A senha precisa ter pelo menos ${TAMANHO_MINIMO_DA_SENHA} caracteres.`);
  const { publicKey, privateKey } = generateKeyPairSync("ed25519", {
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "der" },
  });
  const sal = randomBytes(16);
  const iv = randomBytes(12);
  const cifra = createCipheriv("aes-256-gcm", derivar(senha, sal, SCRYPT), iv);
  const dados = Buffer.concat([cifra.update(privateKey), cifra.final()]);
  const privada = JSON.stringify({
    formato: FORMATO,
    scrypt: SCRYPT,
    sal: sal.toString("base64"),
    iv: iv.toString("base64"),
    selo: cifra.getAuthTag().toString("base64"),
    dados: dados.toString("base64"),
  }, null, 2);
  return { publica: publicKey, privada: `${privada}\n` };
}

export function assinar(bytes: Buffer, privada: string, senha: string): string {
  const guardada = JSON.parse(privada);
  if (guardada.formato !== FORMATO) throw new Error("Este arquivo não é uma chave de assinatura do Shine PDV.");
  const de = (campo: string) => Buffer.from(guardada[campo], "base64");
  const abrir = createDecipheriv("aes-256-gcm", derivar(senha, de("sal"), guardada.scrypt), de("iv"), { authTagLength: 16 });
  abrir.setAuthTag(de("selo"));
  let der: Buffer;
  try {
    der = Buffer.concat([abrir.update(de("dados")), abrir.final()]);
  } catch {
    throw new Error("Senha da chave errada, ou arquivo alterado.");
  }
  return sign(null, bytes, createPrivateKey({ key: der, format: "der", type: "pkcs8" })).toString("base64");
}
