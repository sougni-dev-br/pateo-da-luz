// O limite de códigos de pareamento com a loja na rede: a tentativa conta antes da consulta ao banco, para pedidos
// simultâneos não passarem juntos do teto e um aparelho sozinho não travar o pareamento de todos.
import { beforeEach, describe, expect, it } from "vitest";

import { devolverTentativaDePareamento, MAX_FALHAS_GERAL, MAX_FALHAS_POR_IP, reservarTentativaDePareamento, zerarLimitesDePareamento } from "../pareamento.limite.js";

const agora = 1_000_000;
beforeEach(zerarLimitesDePareamento);

describe("tentativas de pareamento", () => {
  it("um endereço sozinho para no próprio teto, mesmo pedindo tudo de uma vez, e não gasta o teto dos outros", () => {
    const rajada = Array.from({ length: 100 }, () => reservarTentativaDePareamento("10.0.0.5", agora));
    expect(rajada.filter(Boolean)).toHaveLength(MAX_FALHAS_POR_IP);
    expect(reservarTentativaDePareamento("10.0.0.6", agora)).toBe(true);
  });

  it("o teto geral vale para endereços variados", () => {
    const rajada = Array.from({ length: MAX_FALHAS_GERAL + 10 }, (_, i) => reservarTentativaDePareamento(`10.0.1.${i}`, agora));
    expect(rajada.filter(Boolean)).toHaveLength(MAX_FALHAS_GERAL);
  });

  it("o código certo devolve a tentativa, no endereço e no geral", () => {
    for (let i = 0; i < MAX_FALHAS_GERAL + 10; i += 1) {
      expect(reservarTentativaDePareamento("10.0.0.7", agora + i)).toBe(true);
      devolverTentativaDePareamento("10.0.0.7", agora + i);
    }
  });
});
