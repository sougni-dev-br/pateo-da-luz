// Situação da loja (chips e tela 7 do Shine PDV): só leitura, sem banco nem rede de verdade.
import { describe, expect, it, vi } from "vitest";

import { VERSAO_DO_PDV } from "../loja/versao.js";
import { criarSituacaoDaLoja } from "../situacao.service.js";

const emitente = { nomeFantasia: "Restaurante Modelo", razaoSocial: "Modelo Alimentos Ltda", ambiente: "HOMOLOGACAO" as const };

const montar = (extra: Partial<Parameters<typeof criarSituacaoDaLoja>[0]> = {}) => criarSituacaoDaLoja({
  emitente: async () => emitente,
  contarContingencias: async () => ({ naFila: 0, recusadas: 0 }),
  sondar: async () => true,
  agora: () => 0,
  ...extra,
});

describe("situação da loja", () => {
  it("diz o nome do restaurante, a internet e a fila de notas", async () => {
    const situacao = montar({ contarContingencias: async () => ({ naFila: 2, recusadas: 1 }) });

    await expect(situacao()).resolves.toEqual({
      restaurante: "Restaurante Modelo", internet: true, emiteNota: true, notasNaFila: 2, notasRecusadas: 1, versao: VERSAO_DO_PDV,
    });
  });

  it("sonda o endereço da SEFAZ do ambiente do emitente", async () => {
    const sondar = vi.fn(async () => true);
    await montar({ sondar, emitente: async () => ({ ...emitente, ambiente: "PRODUCAO" as const }) })();

    expect(sondar).toHaveBeenCalledWith("nfce.fazenda.sp.gov.br");
  });

  it("sem emitente não há nota: usa o terminal como nome e não inventa o restaurante", async () => {
    await expect(montar({ emitente: async () => null })()).resolves.toMatchObject({ restaurante: null, emiteNota: false });
  });

  it("não sonda de novo antes de 30 segundos", async () => {
    let relogio = 0;
    const sondar = vi.fn(async () => false);
    const situacao = montar({ sondar, agora: () => relogio });

    await situacao();
    relogio = 29_000;
    await expect(situacao()).resolves.toMatchObject({ internet: false });
    relogio = 31_000;
    await situacao();

    expect(sondar).toHaveBeenCalledTimes(2);
  });

  it("usa a razão social quando não há nome fantasia", async () => {
    await expect(montar({ emitente: async () => ({ ...emitente, nomeFantasia: null }) })()).resolves.toMatchObject({ restaurante: "Modelo Alimentos Ltda" });
  });
});
