import { describe, expect, test } from "vitest";

import { JUSTIFICATIVA_DA_CONTINGENCIA, prazoDeTransmissao } from "../emissao/contingencia.prazo.js";
import { criarSefazSimulada } from "../sefaz-simulada.js";
import { FalhaDeComunicacao } from "../sefaz.js";

describe("prazo da contingência offline: fim do 1º dia útil seguinte, em São Paulo", () => {
  test("quarta à noite → quinta 23:59:59 de São Paulo", () => {
    expect(prazoDeTransmissao(new Date("2026-12-09T22:30:00-03:00")).toISOString()).toBe("2026-12-11T02:59:59.999Z");
  });

  test("a virada do dia é a de São Paulo, não a de UTC (23h30 de quarta ainda é quarta)", () => {
    // 02:30 UTC de quinta = 23:30 de quarta em São Paulo.
    expect(prazoDeTransmissao(new Date("2026-12-10T02:30:00Z")).toISOString()).toBe("2026-12-11T02:59:59.999Z");
  });

  test("sexta → sábado (conta conservadora: o sábado conta como dia útil)", () => {
    expect(prazoDeTransmissao(new Date("2026-12-11T20:00:00-03:00")).toISOString()).toBe("2026-12-13T02:59:59.999Z");
  });

  test("sábado → segunda (domingo não conta)", () => {
    expect(prazoDeTransmissao(new Date("2026-12-12T13:00:00-03:00")).toISOString()).toBe("2026-12-15T02:59:59.999Z");
  });

  test("véspera de Natal (quinta) → sábado 26 (Natal é feriado)", () => {
    expect(prazoDeTransmissao(new Date("2026-12-24T21:00:00-03:00")).toISOString()).toBe("2026-12-27T02:59:59.999Z");
  });

  test("Carnaval é ponto facultativo e conta como dia útil; Sexta-feira Santa é feriado", () => {
    // Sábado 06/02/2027 → segunda de Carnaval (08/02) já é o prazo.
    expect(prazoDeTransmissao(new Date("2027-02-06T15:00:00-03:00")).toISOString()).toBe("2027-02-09T02:59:59.999Z");
    // Páscoa de 2027: 28/03. Quinta 25/03 → sexta 26/03 é Sexta-feira Santa → sábado 27/03.
    expect(prazoDeTransmissao(new Date("2027-03-25T15:00:00-03:00")).toISOString()).toBe("2027-03-28T02:59:59.999Z");
  });

  test("a justificativa cabe no leiaute (xJust: 15 a 256)", () => {
    expect(JUSTIFICATIVA_DA_CONTINGENCIA.length).toBeGreaterThanOrEqual(15);
    expect(JUSTIFICATIVA_DA_CONTINGENCIA.length).toBeLessThanOrEqual(256);
  });
});

describe("SEFAZ simulada: modos da contingência", () => {
  const consulta = { url: "u", acao: "http://www.portalfiscal.inf.br/nfe/wsdl/NFeConsultaProtocolo4/nfeConsultaNF", envelope: `<chNFe>${"3".repeat(44)}</chNFe>`, credencial: { chavePrivadaPem: "", certificadoPem: "" } };
  /** Chave fictícia: cUF, AAMM, CNPJ, modelo, série, número (9), tpEmis, cNF (8) e um dígito qualquer. */
  const chaveDe = (numero: number, cNF: string) => `3526121234567800019565001${String(numero).padStart(9, "0")}1${cNF}0`;
  const autorizacao = (numero: number, cNF = "12345678") => {
    const k = chaveDe(numero, cNF);
    return { ...consulta, acao: "http://www.portalfiscal.inf.br/nfe/wsdl/NFeAutorizacao4/nfeAutorizacaoLote", envelope: `<NFe><infNFe Id="NFe${k}"><nNF>${numero}</nNF></infNFe></NFe>`, k };
  };

  test("fora do ar: nem a consulta responde", async () => {
    const sefaz = criarSefazSimulada(() => "fora-do-ar");
    await expect(sefaz(consulta)).rejects.toBeInstanceOf(FalhaDeComunicacao);
  });

  test("autorizar sem resposta: a nota fica autorizada lá, a resposta e a consulta se perdem", async () => {
    const sefaz = criarSefazSimulada(() => "autorizar-sem-resposta");
    const a = autorizacao(7);
    await expect(sefaz(a)).rejects.toBeInstanceOf(FalhaDeComunicacao);
    expect(sefaz.autorizadas.has(a.k)).toBe(true);
    await expect(sefaz({ ...consulta, envelope: `<chNFe>${a.k}</chNFe>` })).rejects.toBeInstanceOf(FalhaDeComunicacao);
  });

  test("mesmo número com outra chave já autorizado: 539 citando a chave que passou", async () => {
    const sefaz = criarSefazSimulada(() => "autorizar");
    const primeira = autorizacao(9, "11111111");
    await sefaz(primeira);
    const segunda = autorizacao(9, "22222222");
    const resposta = await sefaz(segunda);
    expect(resposta).toContain("<cStat>539</cStat>");
    expect(resposta).toContain(primeira.k);
    expect(primeira.k).toHaveLength(44);
  });
});
