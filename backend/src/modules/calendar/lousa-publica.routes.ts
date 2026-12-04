// Modo Lousa sem login, para a TV. Montada antes do requireMenuAccess: a única coisa que o código
// de exibição abre é este GET. O código vai num cabeçalho, para não ficar em log de endereço.
import { Router } from "express";

import { limiteDeRequisicoes } from "../../shared/utils/limite-requisicoes.js";
import { acessoVale } from "./lousa-acessos.service.js";
import { responderLousa } from "./lousa.routes.js";

export const lousaPublicaRouter = Router();

// A TV atualiza a cada 5 minutos: 60 por endereço em 15 minutos sobra para várias telas.
const limite = limiteDeRequisicoes({ janelaMs: 15 * 60 * 1000, maximo: 60, chave: "lousa" });

lousaPublicaRouter.get("/lousa", limite, async (request, response) => {
  response.setHeader("Cache-Control", "no-store");
  if (!(await acessoVale(request.header("x-lousa-codigo")))) {
    return void response.status(401).json({ message: "Acesso da lousa inválido ou encerrado." });
  }
  await responderLousa(request, response);
});
