// O servidor da loja (A3, plano docs/PDV_A3_SERVIDOR_DA_LOJA_PLANO.md): só o PDV pelo aparelho pareado, sem o ERP.
// Nada daqui pode importar código do ERP: o teste de pacote (modules/pdv/__tests__/loja.test.ts) confere.
import "express-async-errors";
import express, { type Router } from "express";

import { usarPonte } from "./modules/pdv/erp/ponte.js";
import { ponteVazia } from "./modules/pdv/erp/ponte-vazia.js";
import { soDaPropriaMaquina } from "./modules/pdv/loja/maquina.js";
import { telasDaLoja } from "./modules/pdv/loja/telas.js";
import { VERSAO_DO_PDV } from "./modules/pdv/loja/versao.js";
import { pdvAparelhoRouter } from "./modules/pdv/pdv.acesso.js";
import { describeHttpError } from "./shared/http-error.js";
import { normalizarBarrasDuplas } from "./shared/middleware/normalizar-barras.js";
import { jsonSafe } from "./shared/utils/json-safe.js";

/** Segredos e identidade fiscal: não trafegam a partir do celular ou do tablet (plano §3.1). */
const SO_NO_SERVIDOR = ["certificado", "csc", "emitente"].map((r) => `/api/pdv-aparelho/gestao/fiscal/${r}`);

export function criarAppDaLoja({ telas, atualizacao }: { telas?: string; atualizacao?: Router } = {}) {
  usarPonte(ponteVazia);
  const app = express();

  app.use(normalizarBarrasDuplas);
  app.use((request, response, next) => {
    // Sem proxy na frente, quem escreve este cabeçalho é o próprio aparelho: valeria como endereço dele e furaria o
    // limite de tentativas.
    delete request.headers["x-forwarded-for"];
    const enviar = response.json.bind(response);
    response.json = ((corpo: unknown) => enviar(jsonSafe(corpo))) as typeof response.json;
    next();
  });
  app.use(SO_NO_SERVIDOR, soDaPropriaMaquina);

  app.get("/api/health", (_request, response) => {
    response.json({ status: "ok", programa: "pdv-loja", versao: VERSAO_DO_PDV });
  });
  app.use("/api/pdv-aparelho", express.json({ limit: "64kb" }), pdvAparelhoRouter);

  if (atualizacao) app.use("/api/pdv-atualizacao", express.json({ limit: "1kb" }), atualizacao);

  if (telas) app.use(telasDaLoja(telas));

  app.use((_request, response) => {
    response.status(404).json({ message: "Não encontrado." });
  });
  app.use((error: unknown, request: express.Request, response: express.Response, _next: express.NextFunction) => {
    const { status, message, detail } = describeHttpError(error);
    console.error(`Erro na API ${request.method} ${request.path} -> ${status}`, detail ?? error);
    if (response.headersSent) return;
    response.status(status).json({ message });
  });
  return app;
}
