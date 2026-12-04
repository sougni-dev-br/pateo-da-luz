import type { NextFunction, Request, Response } from "express";

import { getSessionUser } from "../security/security-utils.js";
import { criarLimitador } from "../waste/waste-limite.js";

// A busca por telefone confirma se um número é de cliente: o limite por usuário impede varrer a base
// por tentativa. Em memória, que serve à instância única do backend.
const limitador = criarLimitador({ quantidade: 60, porMinuto: 10 }, () => Date.now());

/** Reservar por telefone também revela se o número está cadastrado: divide o mesmo limite da busca. */
export const limitarReservaPorTelefone = (request: Request, response: Response, next: NextFunction) =>
  request.body?.customer ? limitarConsultaPorTelefone(request, response, next) : next();

export async function limitarConsultaPorTelefone(request: Request, response: Response, next: NextFunction) {
  const usuario = await getSessionUser(request);
  const espera = limitador.tentar(usuario?.id ?? request.ip ?? "anonimo");
  if (espera === 0) return next();
  response.setHeader("Retry-After", String(espera));
  response.status(429).json({ message: `Muitas buscas por telefone em pouco tempo. Aguarde ${espera}s e tente de novo.` });
}
