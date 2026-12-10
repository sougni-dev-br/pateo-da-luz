// As telas do servidor da loja (A3, PR (b)): o build próprio do PDV (frontend: `npm run build:loja`). Só o que está
// na pasta sai; a política de segurança impede a tela de buscar qualquer coisa fora do próprio servidor.
import express, { Router, type Response } from "express";
import { join, resolve } from "node:path";

export const PAGINA_DA_LOJA = "loja.html";

const POLITICA = [
  "default-src 'self'",
  "script-src 'self'",
  // As telas posicionam elementos por style="".
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

function protegida(response: Response) {
  response.setHeader("Content-Security-Policy", POLITICA);
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");
}

export function telasDaLoja(pasta: string) {
  const raiz = resolve(pasta);
  const router = Router();
  router.get(["/", "/pdv-terminal"], (_request, response, next) => {
    protegida(response);
    response.setHeader("Cache-Control", "no-cache");
    response.sendFile(join(raiz, PAGINA_DA_LOJA), { cacheControl: false }, (erro) => erro && next(erro));
  });
  // Os arquivos de assets/ têm o hash no nome: mudou o conteúdo, mudou o nome.
  router.use("/assets", express.static(join(raiz, "assets"), {
    index: false, redirect: false, immutable: true, maxAge: "1y", setHeaders: protegida,
  }));
  router.use(express.static(raiz, { index: false, redirect: false, setHeaders: protegida }));
  return router;
}
