// Casos da Fase 2 (e), contingência offline da NFC-e (D-F2-11 revisada: número novo quando a tentativa foi transmitida).
// Rodam dentro de casosDeEmissao (mesma SEFAZ simulada, emissão ligada).
import { randomUUID } from "node:crypto";

import { expect, test } from "vitest";
import type { Test } from "supertest";

import { prisma } from "../../../config/database.js";
import { lerZip } from "../../fiscal/__tests__/zip.leitor.js";
import { cuidarDasContingencias, ESPERA_ENTRE_TENTATIVAS_MS, transmitirContingencias } from "../../fiscal/emissao/contingencia.service.js";
import { xmlDe } from "../../fiscal/emissao/emissao.service.js";
import { exportarMes } from "../../fiscal/emissao/exportacao.service.js";
import { campoDaResposta } from "../../fiscal/sefaz.js";
import { usarTransporte, type criarSefazSimulada, type ModoSimulado } from "../../fiscal/sefaz-simulada.js";

type Cliente = { get: (rota: string) => Test; post: (rota: string, corpo?: object) => Test };
type Contexto = {
  como: (quem: "gerente" | "caixa" | "leitor" | "estoque" | null) => Cliente;
  contaPaga: () => Promise<string>;
  fechar: (pedido: string) => Test;
  modo: (m: ModoSimulado) => void;
  sefaz: ReturnType<typeof criarSefazSimulada>;
  supervisor: () => { supervisorId: string; pin: string };
};

const NS = "http://www.portalfiscal.inf.br/nfe";
const soap = (corpo: string) => `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><nfeResultMsg>${corpo}</nfeResultMsg></soap:Body></soap:Envelope>`;

export function casosDeContingencia(ctx: Contexto) {
  const { como, contaPaga, fechar, modo, sefaz, supervisor } = ctx;
  let relogio = Date.now();
  /** Uma rodada da rotina "mais tarde": nenhuma espera entre tentativas segura a nota. */
  const rodada = () => {
    relogio = Math.max(relogio, Date.now()) + ESPERA_ENTRE_TENTATIVAS_MS + 1_000;
    return cuidarDasContingencias(relogio);
  };
  const notasDa = (pedido: string) => prisma.notaFiscal.findMany({ where: { pedidoId: pedido }, orderBy: { createdAt: "asc" } });
  const diaDa = async (pedido: string) =>
    (await prisma.pdvPedido.findUniqueOrThrow({ where: { id: pedido }, select: { dataOperacional: true } })).dataOperacional.toISOString().slice(0, 10);
  /** Encerra a contingência em curso para não vazar para os casos seguintes: uma resposta qualquer da SEFAZ basta. */
  async function sefazVoltou() {
    modo("autorizar");
    const pedido = await contaPaga();
    await fechar(pedido).expect(200);
  }

  test("contingência (e): SEFAZ fora do ar, a conta fecha com a nota em contingência e o PRÓXIMO número", async () => {
    // O modo contingência é do PDV todo: cada caso começa com a SEFAZ "de volta".
    await sefazVoltou();
    modo("fora-do-ar");
    const pedido = await contaPaga();
    const fechada = await fechar(pedido).expect(200);
    expect(fechada.body).toMatchObject({ status: "FECHADO", nota: { estado: "CONTINGENCIA_PENDENTE" } });

    const [tentativa, contingencia] = await notasDa(pedido);
    // A tentativa foi transmitida (sem resposta): o número dela fica ocupado e a contingência leva o próximo (Ajuste SINIEF 19/16, cl. 11ª, §2º).
    expect(tentativa).toMatchObject({ estado: "SUBSTITUIDA", tipoEmissao: "NORMAL", tentativas: 1 });
    expect(contingencia).toMatchObject({ estado: "CONTINGENCIA_PENDENTE", tipoEmissao: "CONTINGENCIA_OFFLINE", substituiNotaId: tentativa.id });
    expect(contingencia.numero).toBeGreaterThan(tentativa.numero);
    expect(contingencia.dhCont).toBeInstanceOf(Date);
    expect(contingencia.xJust!.length).toBeGreaterThanOrEqual(15);
    expect(contingencia.prazoTransmissaoAte!.getTime()).toBeGreaterThan(Date.now());
    expect(await prisma.fiscalLacuna.count({ where: { numero: tentativa.numero, serie: tentativa.serie } })).toBe(0);

    // O XML é de contingência: tpEmis 9 na chave e no ide, dhCont e xJust, QR Code offline (dia, valor e digest).
    const xml = xmlDe(contingencia.xmlAssinadoGz);
    expect(campoDaResposta(xml, "tpEmis")).toBe("9");
    expect(contingencia.chave[34]).toBe("9");
    expect(campoDaResposta(xml, "dhCont")).not.toBeNull();
    expect(contingencia.urlQrCode.split("?p=")[1].split("|")).toHaveLength(8);

    // Conta fechada com o evento próprio; o cupom imprime com o aviso.
    expect(await prisma.pdvEvento.count({ where: { pedidoId: pedido, tipo: "NOTA_CONTINGENCIA" } })).toBe(1);
    expect(await prisma.notaFiscalEvento.count({ where: { notaId: contingencia.id, tipo: "ENTRADA_CONTINGENCIA" } })).toBe(1);
    const danfe = await como("caixa").get(`/pdv/pedidos/${pedido}/nota/danfe`).expect(200);
    expect(danfe.body.avisoContingencia).toEqual(["EMITIDA EM CONTINGÊNCIA", "Pendente de autorização"]);
    expect(danfe.body.protocolo).toBeNull();

    // Ainda fora: a próxima conta nem tenta a SEFAZ; a nota nunca transmitida sai em contingência com o MESMO número.
    const outro = await contaPaga();
    await fechar(outro).expect(200);
    const [naoTransmitida, segunda] = await notasDa(outro);
    expect(segunda.estado).toBe("CONTINGENCIA_PENDENTE");
    // Em paralelo, outro arquivo de teste pode receber resposta da SEFAZ simulada e encerrar o modo: aí a 2ª conta tenta
    // de novo e cai no caminho da 1ª. No caminho do modo ativo: nunca transmitida, mesmo número e mesmo início.
    if (naoTransmitida.tentativas === 0) {
      expect(naoTransmitida.estado).toBe("DESCARTADA");
      expect(segunda.numero).toBe(naoTransmitida.numero);
      expect(segunda.dhCont!.getTime()).toBe(contingencia.dhCont!.getTime());
    } else {
      expect(naoTransmitida.estado).toBe("SUBSTITUIDA");
    }

    // Na lista do caixa: em contingência, com o prazo; a tentativa substituída não aparece no lugar dela.
    const cupons = (await como("caixa").get(`/pdv/turno/cupons?dia=${await diaDa(pedido)}`).expect(200)).body.cupons as Array<{ id: string; estado: string; transmitirAte: string | null }>;
    const linha = cupons.find((c) => c.id === contingencia.id);
    expect(linha).toMatchObject({ estado: "CONTINGENCIA_PENDENTE" });
    expect(linha!.transmitirAte).not.toBeNull();
    expect(cupons.some((c) => c.id === tentativa.id)).toBe(false);

    // Ainda fora: a rotina tenta e espera.
    await rodada();
    expect((await prisma.notaFiscal.findUniqueOrThrow({ where: { id: contingencia.id } })).estado).toBe("CONTINGENCIA_PENDENTE");

    // A SEFAZ volta: as contingências são autorizadas; a tentativa que nunca chegou é descartada só na 2ª consulta e vira lacuna.
    modo("autorizar");
    await rodada();
    expect((await prisma.notaFiscal.findUniqueOrThrow({ where: { id: contingencia.id } })).estado).toBe("AUTORIZADA");
    expect((await prisma.notaFiscal.findUniqueOrThrow({ where: { id: segunda.id } })).estado).toBe("AUTORIZADA");
    expect((await prisma.notaFiscal.findUniqueOrThrow({ where: { id: tentativa.id } })).estado).toBe("SUBSTITUIDA");
    await rodada();
    expect((await prisma.notaFiscal.findUniqueOrThrow({ where: { id: tentativa.id } })).estado).toBe("DESCARTADA");
    const lacuna = await prisma.fiscalLacuna.findFirstOrThrow({ where: { numero: tentativa.numero, serie: tentativa.serie, ambiente: tentativa.ambiente } });
    expect(lacuna.motivo).toBe("RESERVADO_NAO_USADO");
    expect(lacuna.observacao).toContain(String(contingencia.numero));
    // Autorizada, o cupom sai sem o aviso e a conta continua fechada (a autorização não a fecha de novo).
    expect((await como("caixa").get(`/pdv/pedidos/${pedido}/nota/danfe`).expect(200)).body.avisoContingencia).toBeNull();
    expect(await prisma.pdvEvento.count({ where: { pedidoId: pedido, tipo: { in: ["NOTA_AUTORIZADA", "CONTA_FECHADA"] } } })).toBe(0);
  });

  test("contingência (e): a tentativa tinha passado → as duas autorizadas; a original vira ocorrência para cancelar por substituição", async () => {
    // O modo contingência é do PDV todo: cada caso começa com a SEFAZ "de volta".
    await sefazVoltou();
    modo("autorizar-sem-resposta");
    const pedido = await contaPaga();
    await fechar(pedido).expect(200);
    const [tentativa, contingencia] = await notasDa(pedido);
    expect(tentativa.estado).toBe("SUBSTITUIDA");
    expect(sefaz.autorizadas.has(tentativa.chave)).toBe(true);

    modo("autorizar");
    await rodada();
    await rodada();
    const original = await prisma.notaFiscal.findUniqueOrThrow({ where: { id: tentativa.id } });
    // Continua substituída (não é a nota da conta), com o protocolo e o XML autorizado guardados para o contador.
    expect(original).toMatchObject({ estado: "SUBSTITUIDA" });
    expect(original.protocolo).toMatch(/^\d{15}$/);
    expect(original.xmlAutorizadoGz).not.toBeNull();
    expect((await prisma.notaFiscal.findUniqueOrThrow({ where: { id: contingencia.id } })).estado).toBe("AUTORIZADA");
    const ocorrencia = await prisma.fiscalOcorrencia.findFirstOrThrow({ where: { notaId: tentativa.id } });
    expect(ocorrencia.tipo).toBe("ORIGINAL_AUTORIZADA_NA_CONTINGENCIA");
    expect(ocorrencia.motivo).toContain("110112");
    expect(ocorrencia.motivo).toContain(String(contingencia.numero));
    // Aparece nas pendências do Caixa com o prazo do cancelamento por substituição (não só no zip do mês).
    const pendencias = (await como("caixa").get("/pdv/turno/cupons/pendencias").expect(200)).body;
    expect(pendencias.substituicoes).toContainEqual(expect.objectContaining({ numero: tentativa.numero, numeroDaContingencia: contingencia.numero, cancelarAte: expect.any(String) }));
    // Uma só, e a rotina não consulta de novo.
    const consultas = await prisma.notaFiscalEvento.count({ where: { notaId: tentativa.id, tipo: "CONSULTA" } });
    await rodada();
    expect(await prisma.fiscalOcorrencia.count({ where: { notaId: tentativa.id } })).toBe(1);
    expect(await prisma.notaFiscalEvento.count({ where: { notaId: tentativa.id, tipo: "CONSULTA" } })).toBe(consultas);
  });

  test("contingência (e): o cupom em contingência só se cancela depois de resolvida a tentativa anterior", async () => {
    await sefazVoltou();
    modo("autorizar-sem-resposta");
    const pedido = await contaPaga();
    await fechar(pedido).expect(200);
    const [tentativa, contingencia] = await notasDa(pedido);
    modo("autorizar");
    // Só a transmissão: a contingência fica autorizada e a tentativa ainda sem consulta.
    await transmitirContingencias(Date.now() + ESPERA_ENTRE_TENTATIVAS_MS + 1_000);
    const cancelar = () => como("caixa").post(`/pdv/fiscal/notas/${contingencia.id}/cancelar`, { clientId: randomUUID(), justificativa: "Cliente desistiu da compra", autorizacao: supervisor() });
    // Cancelar agora deixaria a tentativa autorizada na SEFAZ sem ninguém consultar.
    expect((await cancelar().expect(409)).body.message).toMatch(/ainda não foi conferida/);
    await rodada();
    await rodada();
    expect((await cancelar().expect(409)).body.message).toMatch(/substituição/);
    await como("caixa").post(`/pdv/fiscal/notas/${tentativa.id}/cancelar-substituicao`, { autorizacao: supervisor() }).expect(200);
    await cancelar().expect(200);
  });

  test("contingência (e): a original duplicada é cancelada por substituição (110112) pelo Caixa; a conta não muda", async () => {
    await sefazVoltou();
    modo("autorizar-sem-resposta");
    const pedido = await contaPaga();
    await fechar(pedido).expect(200);
    const [tentativa, contingencia] = await notasDa(pedido);
    modo("autorizar");
    await rodada();
    await rodada();
    const contaAntes = await prisma.pdvPedido.findUniqueOrThrow({ where: { id: pedido }, select: { status: true, total: true } });
    const pendencias = (await como("caixa").get("/pdv/turno/cupons/pendencias").expect(200)).body;
    expect(pendencias.substituicoes).toContainEqual(expect.objectContaining({ notaId: tentativa.id, numero: tentativa.numero }));

    const feito = await como("caixa").post(`/pdv/fiscal/notas/${tentativa.id}/cancelar-substituicao`, { autorizacao: supervisor() }).expect(200);
    expect(feito.body).toMatchObject({ situacao: "CANCELADA", numeroDaContingencia: contingencia.numero });
    const original = await prisma.notaFiscal.findUniqueOrThrow({ where: { id: tentativa.id } });
    expect(original).toMatchObject({ estado: "CANCELADA" });
    expect(original.protocoloCancelamento).toMatch(/^\d{15}$/);
    const proc = xmlDe(original.xmlCancelamentoGz!);
    expect(campoDaResposta(proc, "tpEvento")).toBe("110112");
    expect(campoDaResposta(proc, "chNFeRef")).toBe(contingencia.chave);
    expect(sefaz.canceladas.has(tentativa.chave)).toBe(true);
    // A nota da conta é a contingência: continua autorizada, e a conta e os pagamentos não mudam.
    expect((await prisma.notaFiscal.findUniqueOrThrow({ where: { id: contingencia.id } })).estado).toBe("AUTORIZADA");
    expect(await prisma.pdvPedido.findUniqueOrThrow({ where: { id: pedido }, select: { status: true, total: true } })).toEqual(contaAntes);
    // Some das pendências e não se cancela duas vezes.
    const depois = (await como("caixa").get("/pdv/turno/cupons/pendencias").expect(200)).body;
    expect(depois.substituicoes).not.toContainEqual(expect.objectContaining({ notaId: tentativa.id }));
    await como("caixa").post(`/pdv/fiscal/notas/${tentativa.id}/cancelar-substituicao`, { autorizacao: supervisor() }).expect(409);
    // A rotina em segundo plano não mexe mais nela.
    await rodada();
    expect((await prisma.notaFiscal.findUniqueOrThrow({ where: { id: tentativa.id } })).estado).toBe("CANCELADA");
  });

  test("contingência (e): sem duplicidade, o cancelamento por substituição é recusado e quem só lê não pode", async () => {
    await sefazVoltou();
    modo("autorizar");
    const pedido = await contaPaga();
    await fechar(pedido).expect(200);
    const [normal] = await notasDa(pedido);
    const corpo = { autorizacao: supervisor() };
    await como("caixa").post(`/pdv/fiscal/notas/${normal.id}/cancelar-substituicao`, corpo).expect(409);
    await como("leitor").post(`/pdv/fiscal/notas/${normal.id}/cancelar-substituicao`, corpo).expect(403);
    await como("caixa").post("/pdv/fiscal/notas/inexistente/cancelar-substituicao", corpo).expect(404);
    // Sem supervisor, ou com PIN errado, nada é enviado.
    await como("caixa").post(`/pdv/fiscal/notas/${normal.id}/cancelar-substituicao`, {}).expect(400);
  });

  test("contingência (e): a tentativa tinha passado e a contingência foi recusada → a original vale e o número da contingência vira lacuna", async () => {
    // O modo contingência é do PDV todo: cada caso começa com a SEFAZ "de volta".
    await sefazVoltou();
    modo("autorizar-sem-resposta");
    const pedido = await contaPaga();
    await fechar(pedido).expect(200);
    const [tentativa, contingencia] = await notasDa(pedido);
    expect(sefaz.autorizadas.has(tentativa.chave)).toBe(true);
    // A contingência é recusada (defeito no XML): vai para o contador na hora, a venda está sem nota válida por enquanto.
    modo("rejeitar");
    await rodada();
    expect(await prisma.fiscalOcorrencia.count({ where: { notaId: contingencia.id, tipo: "CONTINGENCIA_RECUSADA" } })).toBe(1);
    modo("autorizar");
    await rodada();
    expect((await prisma.notaFiscal.findUniqueOrThrow({ where: { id: tentativa.id } })).estado).toBe("AUTORIZADA");
    expect((await prisma.notaFiscal.findUniqueOrThrow({ where: { id: contingencia.id } })).estado).toBe("REJEITADA");
    const lacuna = await prisma.fiscalLacuna.findFirstOrThrow({ where: { numero: contingencia.numero, serie: contingencia.serie, ambiente: contingencia.ambiente } });
    expect(lacuna.motivo).toBe("ABANDONADA_COM_MOTIVO");
    // O cupom da conta é o da original, autorizado.
    const danfe = await como("caixa").get(`/pdv/pedidos/${pedido}/nota/danfe`).expect(200);
    expect(danfe.body).toMatchObject({ chave: tentativa.chave, avisoContingencia: null });
    // No zip do contador a recusa continua (é histórico), mas diz que a venda já tem nota válida.
    const mes = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" }).slice(0, 7);
    const { zip } = await exportarMes(mes, { userId: contingencia.emitidaPorId, ipAddress: null, userAgent: "teste" });
    const linhas = lerZip(zip).find((e) => e.nome === `ocorrencias-${mes}.csv`)!.dados.toString("utf8").split(/\r?\n/);
    const linha = linhas.find((l) => l.includes(contingencia.chave))!;
    expect(linha).toContain(`Resolvida: a nota nº ${tentativa.numero}`);
  });

  test("contingência (e): duplicidade que a consulta não confirma espaça as retransmissões", async () => {
    // O modo contingência é do PDV todo: cada caso começa com a SEFAZ "de volta".
    await sefazVoltou();
    modo("fora-do-ar");
    const pedido = await contaPaga();
    await fechar(pedido).expect(200);
    const contingencia = (await notasDa(pedido))[1];
    const tentativasDela = async () => (await prisma.notaFiscal.findUniqueOrThrow({ where: { id: contingencia.id } })).tentativas;
    modo("autorizar");
    // A SEFAZ responde 204 à transmissão e 217 (não consta) à consulta da contingência: incoerência dela.
    usarTransporte(async (chamada) => {
      if (!chamada.acao.endsWith("nfeConsultaNF") && chamada.envelope.includes(contingencia.chave)) {
        const prot = `<protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><verAplic>T</verAplic><chNFe>${contingencia.chave}</chNFe><dhRecbto>2026-12-09T12:00:00-03:00</dhRecbto>`
          + `<cStat>204</cStat><xMotivo>Rejeição: Duplicidade de NF-e</xMotivo></infProt></protNFe>`;
        return soap(`<retEnviNFe xmlns="${NS}" versao="4.00"><tpAmb>2</tpAmb><cStat>104</cStat><xMotivo>Lote processado</xMotivo>${prot}</retEnviNFe>`);
      }
      return sefaz(chamada);
    });
    try {
      for (let i = 0; i < 6; i += 1) await rodada();
      const antes = await tentativasDela();
      // Passado 1 minuto (o intervalo normal) ela ainda espera; passados 31, tenta de novo.
      await transmitirContingencias(Date.now() + ESPERA_ENTRE_TENTATIVAS_MS + 1_000);
      expect(await tentativasDela()).toBe(antes);
      await transmitirContingencias(Date.now() + 31 * 60_000);
      expect(await tentativasDela()).toBe(antes + 1);
    } finally {
      usarTransporte(sefaz);
    }
    // Continua pendente e à vista no Caixa; a SEFAZ voltando ao normal, é autorizada.
    await transmitirContingencias(Date.now() + 31 * 60_000);
    expect((await prisma.notaFiscal.findUniqueOrThrow({ where: { id: contingencia.id } })).estado).toBe("AUTORIZADA");
  });

  test("contingência (e): 539 na contingência não vem da original (número próprio): vai para o contador", async () => {
    // O modo contingência é do PDV todo: cada caso começa com a SEFAZ "de volta".
    await sefazVoltou();
    modo("fora-do-ar");
    const pedido = await contaPaga();
    await fechar(pedido).expect(200);
    const contingencia = (await notasDa(pedido))[1];
    modo("autorizar");
    usarTransporte(async (chamada) => {
      if (!chamada.acao.endsWith("nfeConsultaNF") && chamada.envelope.includes("<tpEmis>9</tpEmis>")) {
        const prot = `<protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><verAplic>T</verAplic><chNFe>${contingencia.chave}</chNFe><dhRecbto>2026-12-09T12:00:00-03:00</dhRecbto>`
          + `<cStat>539</cStat><xMotivo>Rejeição: Duplicidade de NF-e com diferença na Chave de Acesso [chNFe: 35261299999999000199650010000099991000000000]</xMotivo></infProt></protNFe>`;
        return soap(`<retEnviNFe xmlns="${NS}" versao="4.00"><tpAmb>2</tpAmb><cStat>104</cStat><xMotivo>Lote processado</xMotivo>${prot}</retEnviNFe>`);
      }
      return sefaz(chamada);
    });
    try {
      await rodada();
    } finally {
      usarTransporte(sefaz);
    }
    expect((await prisma.notaFiscal.findUniqueOrThrow({ where: { id: contingencia.id } })).cStat).toBe(539);
    expect(await prisma.fiscalOcorrencia.count({ where: { notaId: contingencia.id, tipo: "CONTINGENCIA_RECUSADA" } })).toBe(1);
  });

  test("contingência (e): recusa passageira (656) não condena a nota; transmite de novo depois", async () => {
    // O modo contingência é do PDV todo: cada caso começa com a SEFAZ "de volta".
    await sefazVoltou();
    modo("fora-do-ar");
    const pedido = await contaPaga();
    await fechar(pedido).expect(200);
    const contingencia = (await notasDa(pedido))[1];
    modo("autorizar");
    usarTransporte(async (chamada) => (chamada.acao.endsWith("nfeConsultaNF")
      ? sefaz(chamada)
      : soap(`<retEnviNFe xmlns="${NS}" versao="4.00"><tpAmb>2</tpAmb><cStat>656</cStat><xMotivo>Rejeição: Consumo Indevido</xMotivo></retEnviNFe>`)));
    try {
      await rodada();
    } finally {
      usarTransporte(sefaz);
    }
    const depois = await prisma.notaFiscal.findUniqueOrThrow({ where: { id: contingencia.id } });
    expect(depois).toMatchObject({ estado: "CONTINGENCIA_PENDENTE", cStat: null });
    expect(await prisma.fiscalOcorrencia.count({ where: { notaId: contingencia.id } })).toBe(0);
    await rodada();
    expect((await prisma.notaFiscal.findUniqueOrThrow({ where: { id: contingencia.id } })).estado).toBe("AUTORIZADA");
  });

  test("contingência (e): recusada por outro motivo, vai para o contador; não se transmite de novo; a tentativa ainda se resolve", async () => {
    // O modo contingência é do PDV todo: cada caso começa com a SEFAZ "de volta".
    await sefazVoltou();
    modo("fora-do-ar");
    const pedido = await contaPaga();
    await fechar(pedido).expect(200);
    const [tentativa, contingencia] = await notasDa(pedido);
    modo("rejeitar");
    await rodada();
    const recusada = await prisma.notaFiscal.findUniqueOrThrow({ where: { id: contingencia.id } });
    expect(recusada).toMatchObject({ estado: "CONTINGENCIA_PENDENTE", cStat: 778 });
    const ocorrencia = await prisma.fiscalOcorrencia.findFirstOrThrow({ where: { notaId: contingencia.id } });
    expect(ocorrencia.tipo).toBe("CONTINGENCIA_RECUSADA");
    // A rotina não insiste (o XML não muda) e o "Transmitir" do Caixa explica.
    modo("autorizar");
    await rodada();
    expect((await prisma.notaFiscal.findUniqueOrThrow({ where: { id: contingencia.id } })).tentativas).toBe(recusada.tentativas);
    const transmitir = await como("caixa").post(`/pdv/turno/cupons/${contingencia.id}/reenviar`, {}).expect(409);
    expect(transmitir.body.message).toMatch(/contador/);
    const cupons = (await como("caixa").get(`/pdv/turno/cupons?dia=${await diaDa(pedido)}`).expect(200)).body.cupons as Array<{ id: string; ocorrenciaRegistrada: boolean }>;
    expect(cupons.find((c) => c.id === contingencia.id)?.ocorrenciaRegistrada).toBe(true);
    // E nas pendências do Caixa, de qualquer dia, com o motivo.
    const pendencias = (await como("caixa").get("/pdv/turno/cupons/pendencias").expect(200)).body;
    expect(pendencias.contingencias.find((c: { id: string }) => c.id === contingencia.id)).toMatchObject({ numero: contingencia.numero, recusa: expect.stringMatching(/^778 /) });
    // A tentativa (que nunca chegou) se resolve igual: descartada na 2ª consulta.
    await rodada();
    expect((await prisma.notaFiscal.findUniqueOrThrow({ where: { id: tentativa.id } })).estado).toBe("DESCARTADA");
  });

  test("contingência (e): o \"Transmitir\" do Caixa manda na hora e o cupom reimprime", async () => {
    // O modo contingência é do PDV todo: cada caso começa com a SEFAZ "de volta".
    await sefazVoltou();
    modo("fora-do-ar");
    const pedido = await contaPaga();
    await fechar(pedido).expect(200);
    const contingencia = (await notasDa(pedido))[1];
    await como("caixa").get(`/pdv/turno/cupons/${contingencia.id}/danfe`).expect(200);
    await como("leitor").post(`/pdv/turno/cupons/${contingencia.id}/reenviar`, {}).expect(403);
    // Ainda fora: segue em contingência.
    expect((await como("caixa").post(`/pdv/turno/cupons/${contingencia.id}/reenviar`, {}).expect(200)).body).toEqual({ situacao: "CONTINGENCIA" });
    modo("autorizar");
    expect((await como("caixa").post(`/pdv/turno/cupons/${contingencia.id}/reenviar`, {}).expect(200)).body).toEqual({ situacao: "AUTORIZADA" });
    const autorizada = await prisma.notaFiscal.findUniqueOrThrow({ where: { id: contingencia.id } });
    expect(autorizada.estado).toBe("AUTORIZADA");
    // Autorizada, cancela em 30 min como qualquer outra.
    expect(autorizada.prazoCancelamentoAte!.getTime()).toBeGreaterThan(Date.now());
    await como("caixa").post(`/pdv/turno/cupons/${contingencia.id}/reenviar`, {}).expect(409);
    await sefazVoltou();
  });
}
