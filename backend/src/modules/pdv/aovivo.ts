// Aviso ao vivo para as telas do PDV: toda escrita que dá certo avisa "mudou"; a tela relê o que mostra.
// O aviso não leva dado nenhum (só um número de versão): quem recebe busca pelo caminho de sempre, com a própria
// permissão. Um processo só (servidor da loja / uma instância): o canal fica na memória.
import { EventEmitter } from "node:events";
import type { NextFunction, Request, Response } from "express";

const canal = new EventEmitter();
canal.setMaxListeners(0);
let versao = 0;

/** Várias escritas em sequência (lançar + recalcular) viram um aviso só. */
const JUNTAR_MS = 120;
/** Comentário periódico: proxies não fecham a conexão parada, e a tela percebe a queda. */
const BATIMENTO_MS = 25_000;

let pendente: NodeJS.Timeout | null = null;
export function avisarMudanca() {
  if (pendente) return;
  pendente = setTimeout(() => {
    pendente = null;
    versao += 1;
    canal.emit("mudou", versao);
  }, JUNTAR_MS);
  pendente.unref();
}

/** Middleware: escrita (não GET) que terminou sem erro avisa as telas. */
export function avisarAoTerminar(request: Request, response: Response, next: NextFunction) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.on("finish", () => { if (response.statusCode < 400) avisarMudanca(); });
  }
  next();
}

/** Server-Sent Events: "event: mudou" a cada mudança. Quem chega recebe a versão atual na hora. */
export function fluxoDeMudancas(request: Request, response: Response) {
  response.status(200);
  response.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Connection", "keep-alive");
  response.setHeader("X-Accel-Buffering", "no");
  response.flushHeaders?.();
  const enviar = (v: number) => response.write(`event: mudou\ndata: ${v}\n\n`);
  response.write("retry: 2000\n\n");
  enviar(versao);
  const batimento = setInterval(() => response.write(": ok\n\n"), BATIMENTO_MS);
  canal.on("mudou", enviar);
  request.on("close", () => {
    clearInterval(batimento);
    canal.off("mudou", enviar);
  });
}

/** Testes: quantas telas estão ouvindo. */
export const ouvintes = () => canal.listenerCount("mudou");
