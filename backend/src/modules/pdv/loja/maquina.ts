// De onde vem a conexão, no servidor da loja (A3). Não há proxy na frente: quem termina o HTTPS é o próprio programa.
// Se um dia houver um, TODA conexão passa a parecer local e a regra do segredo fiscal precisa ser refeita.
import type { NextFunction, Request, Response } from "express";

type Soquete = { remoteAddress?: string; localAddress?: string };

const semPrefixo = (endereco: string) => endereco.replace(/^::ffff:/, "");

/** Loopback, ou o próprio endereço do servidor (o navegador do servidor abrindo o nome da loja). */
export function daPropriaMaquina({ remoteAddress, localAddress }: Soquete): boolean {
  if (!remoteAddress) return false;
  const remoto = semPrefixo(remoteAddress);
  return remoto === "::1" || remoto.startsWith("127.") || (!!localAddress && remoto === semPrefixo(localAddress));
}

const SO_NO_SERVIDOR = "Certificado, CSC e emitente só podem ser alterados no próprio servidor da loja.";

export function soDaPropriaMaquina(request: Request, response: Response, next: NextFunction) {
  if (daPropriaMaquina(request.socket)) return next();
  response.status(403).json({ message: SO_NO_SERVIDOR });
}
