import type { Request, Response } from "express";

import { parseBody } from "../../shared/validate-body.js";
import { visaoDaLousaSchema } from "./calendario.schema.js";
import { montarLousa } from "./lousa.service.js";

/** Mesma resposta para quem entrou com login e para a TV com código. */
export async function responderLousa(request: Request, response: Response) {
  const dados = parseBody(visaoDaLousaSchema, { visao: request.query.visao }, response);
  if (!dados) return;
  response.setHeader("Cache-Control", "no-store");
  response.json(await montarLousa(dados.visao));
}
