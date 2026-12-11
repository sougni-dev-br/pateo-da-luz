// Número de versão do PDV (plano docs/pdv/PLANO_ATUALIZACAO.md, PR U1). Sem banco.
import request from "supertest";
import { describe, expect, it } from "vitest";

import { criarAppDaLoja } from "../../../loja-app.js";
import { VERSAO_DO_PDV } from "../loja/versao.js";
import { criarSituacaoDaLoja } from "../situacao.service.js";

describe("versão do PDV", () => {
  it("tem três números, para poder comparar uma versão com outra", () => {
    expect(VERSAO_DO_PDV).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("a saúde do programa da loja diz qual versão está no ar", async () => {
    const resposta = await request(criarAppDaLoja()).get("/api/health").expect(200);
    expect(resposta.body.versao).toBe(VERSAO_DO_PDV);
  });

  it("a situação que os aparelhos consultam traz a versão", async () => {
    const situacao = criarSituacaoDaLoja({
      emitente: async () => null,
      contarContingencias: async () => ({ naFila: 0, recusadas: 0 }),
      sondar: async () => true,
      agora: () => 0,
    });
    expect((await situacao()).versao).toBe(VERSAO_DO_PDV);
  });
});
