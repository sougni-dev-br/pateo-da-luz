import { EventEmitter } from "node:events";
import { afterEach, describe, expect, test, vi } from "vitest";

import { avisarAoTerminar, avisarMudanca, fluxoDeMudancas, ouvintes } from "../aovivo.js";

function respostaFalsa() {
  const r = Object.assign(new EventEmitter(), {
    statusCode: 200, escrito: [] as string[], cabecalhos: {} as Record<string, string>,
    status(c: number) { r.statusCode = c; return r; },
    setHeader(k: string, v: string) { r.cabecalhos[k] = v; },
    flushHeaders() {},
    write(t: string) { r.escrito.push(t); return true; },
  });
  return r;
}

describe("aviso ao vivo do PDV", () => {
  afterEach(() => vi.useRealTimers());

  test("a tela recebe a versão ao conectar e um aviso por lote de escritas; ao fechar, sai do canal", () => {
    vi.useFakeTimers();
    const pedido = new EventEmitter();
    const resposta = respostaFalsa();
    const antes = ouvintes();
    fluxoDeMudancas(pedido as never, resposta as never);
    expect(resposta.cabecalhos["Content-Type"]).toMatch(/^text\/event-stream/);
    expect(resposta.escrito.filter((t) => t.startsWith("event: mudou"))).toHaveLength(1);
    avisarMudanca(); avisarMudanca(); avisarMudanca();
    vi.advanceTimersByTime(200);
    const avisos = resposta.escrito.filter((t) => t.startsWith("event: mudou"));
    expect(avisos).toHaveLength(2);
    // O aviso não leva dado da operação: só a versão.
    expect(avisos[1]).toMatch(/^event: mudou\ndata: \d+\n\n$/);
    pedido.emit("close");
    expect(ouvintes()).toBe(antes);
  });

  test("só escrita que deu certo avisa", () => {
    vi.useFakeTimers();
    const pedido = new EventEmitter();
    const resposta = respostaFalsa();
    fluxoDeMudancas(pedido as never, resposta as never);
    const contar = () => resposta.escrito.filter((t) => t.startsWith("event: mudou")).length;
    const terminar = (method: string, statusCode: number) => {
      const r = Object.assign(new EventEmitter(), { statusCode });
      avisarAoTerminar({ method } as never, r as never, () => {});
      r.emit("finish");
      vi.advanceTimersByTime(200);
    };
    const inicio = contar();
    terminar("GET", 200);
    terminar("POST", 409);
    expect(contar()).toBe(inicio);
    terminar("POST", 201);
    expect(contar()).toBe(inicio + 1);
    pedido.emit("close");
  });
});
