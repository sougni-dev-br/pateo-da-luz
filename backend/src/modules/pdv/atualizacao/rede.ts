// A rede da atualização: só https, redirecionamento contado e conferido a cada salto, limite de bytes e de tempo.
// O pedido não leva nada da loja (nem nome, nem identificação): quem baixa é anônimo.
import { createWriteStream } from "node:fs";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

import { isIP } from "node:net";

import { RecusaDeAtualizacao } from "./manifesto.js";
import type { Rede } from "./procurador.js";

const MAXIMO_DE_REDIRECIONAMENTOS = 5;
const ESPERA_DOS_TEXTOS_MS = 30_000;
const ESPERA_DO_PACOTE_MS = 15 * 60_000;

/** Falha de conexão, de tempo ou resposta do servidor de versões: a tela diz "confira a internet". */
export class ErroDeRede extends Error {}

/** Nome de máquina da internet: nada de IP, localhost nem nome de rede interna (um redirecionamento não leva a loja a painéis dela). */
export function destinoPublico(url: URL): boolean {
  const nome = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (isIP(nome) !== 0 || !nome.includes(".")) return false;
  return !/\.(local|localhost|internal|lan|home|localdomain)$/.test(nome);
}

type Opcoes = { exigirHttps?: boolean; buscar?: typeof fetch };

export function criarRede({ exigirHttps = true, buscar = fetch }: Opcoes = {}): Rede {
  async function abrir(url: string, sinal: AbortSignal): Promise<Response> {
    let atual = url;
    for (let salto = 0; salto <= MAXIMO_DE_REDIRECIONAMENTOS; salto++) {
      const destino = new URL(atual);
      if (exigirHttps && destino.protocol !== "https:") throw new RecusaDeAtualizacao("O servidor de versões tentou sair do https.");
      if (exigirHttps && salto > 0 && !destinoPublico(destino)) throw new RecusaDeAtualizacao("O servidor de versões mandou o pedido para um endereço que não é da internet.");
      const resposta = await buscar(atual, { redirect: "manual", signal: sinal, headers: { "user-agent": "ShinePDV" } }).catch((erro) => {
        throw new ErroDeRede("Falha de conexão com o servidor de versões.", { cause: erro });
      });
      if (resposta.status >= 300 && resposta.status < 400) {
        const destino = resposta.headers.get("location");
        if (!destino) throw new ErroDeRede("Redirecionamento sem destino.");
        await resposta.body?.cancel();
        atual = new URL(destino, atual).href;
        continue;
      }
      if (!resposta.ok || !resposta.body) throw new ErroDeRede(`O servidor de versões respondeu ${resposta.status}.`);
      return resposta;
    }
    throw new ErroDeRede("Redirecionamentos demais.");
  }

  const contador = (limite: number) => {
    let total = 0;
    return new Transform({
      transform(parte: Buffer, _codificacao, seguir) {
        total += parte.length;
        if (total > limite) seguir(new Error("A resposta passou do tamanho esperado."));
        else seguir(null, parte);
      },
    });
  };

  return {
    async texto(url, limite) {
      const resposta = await abrir(url, AbortSignal.timeout(ESPERA_DOS_TEXTOS_MS));
      const partes: Buffer[] = [];
      await pipeline(Readable.fromWeb(resposta.body as never), contador(limite), async (fonte) => {
        for await (const parte of fonte) partes.push(parte as Buffer);
      });
      return Buffer.concat(partes);
    },
    async arquivo(url, destino, limite) {
      const resposta = await abrir(url, AbortSignal.timeout(ESPERA_DO_PACOTE_MS));
      // "wx": nunca por cima de um arquivo que já exista.
      await pipeline(Readable.fromWeb(resposta.body as never), contador(limite), createWriteStream(destino, { flags: "wx" }));
    },
  };
}
