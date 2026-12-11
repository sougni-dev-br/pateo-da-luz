// Casos da Fase 2 (c), NFC-e no fechamento da conta. Rodam DENTRO da suíte pdv.integracao.test.ts (mesmo banco de
// teste, turno aberto e cadastros fiscais dos casos da Fase 2a). A SEFAZ é a simulada, injetada: nada sai da máquina.
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, expect, test } from "vitest";
import type { Test } from "supertest";

import { prisma } from "../../../config/database.js";
import { criarSefazSimulada, usarTransporte, type ModoSimulado } from "../../fiscal/sefaz-simulada.js";
import { campoDaResposta, FalhaDeComunicacao, type Transporte } from "../../fiscal/sefaz.js";
import { recuperarNotasPendentes } from "../../fiscal/emissao/emissao.service.js";
import { numerosSemExplicacao } from "../cupons.service.js";
import { lerZip } from "../../fiscal/__tests__/zip.leitor.js";
import { casosDeCancelamento, type NoAparelho } from "./cancelamento.casos.js";
import { casosDeContingencia } from "./contingencia.casos.js";
import { casosDeCancelamentoDeParte } from "./cancelamento-parte.casos.js";
import { casosDeRefazer } from "./refazer.casos.js";

type Cliente = { get: (rota: string) => Test; post: (rota: string, corpo?: object) => Test; put: (rota: string, corpo: object) => Test };
type Como = (quem: "gerente" | "caixa" | "leitor" | "estoque" | null) => Cliente;

const uid = () => randomUUID();
const NS = "http://www.portalfiscal.inf.br/nfe";
const soap = (corpo: string) => `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><nfeResultMsg>${corpo}</nfeResultMsg></soap:Body></soap:Envelope>`;

/** Uso denegado (302: irregularidade fiscal do destinatário), com protocolo, como a SEFAZ devolve. */
const denegar: Transporte = async ({ acao, envelope }) => {
  const chave = acao.endsWith("nfeConsultaNF") ? campoDaResposta(envelope, "chNFe") : envelope.match(/Id="NFe(\d{44})"/)?.[1];
  const prot = `<protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><verAplic>T</verAplic><chNFe>${chave}</chNFe><dhRecbto>2026-12-07T12:00:00-03:00</dhRecbto>`
    + `<nProt>135260000009999</nProt><cStat>302</cStat><xMotivo>Uso Denegado: Irregularidade fiscal do destinatario</xMotivo></infProt></protNFe>`;
  return soap(`<retEnviNFe xmlns="${NS}" versao="4.00"><tpAmb>2</tpAmb><cStat>104</cStat><xMotivo>Lote processado</xMotivo>${prot}</retEnviNFe>`);
};

export function casosDeEmissao(como: Como, ids: Record<string, string>, supervisor: () => { supervisorId: string; pin: string }, aparelho: NoAparelho) {
  let modo: ModoSimulado = "autorizar";
  const sefaz = criarSefazSimulada(() => modo);

  beforeAll(() => usarTransporte(sefaz));
  afterAll(async () => {
    usarTransporte(null);
    await prisma.pdvConfiguracao.update({ where: { id: "unica" }, data: { emitirNfce: false } });
  });

  /** Conta nova com um prato (R$ 25,00 + 10% de serviço fora da nota), paga em dinheiro com troco. */
  async function contaAberta() {
    const c = como("caixa");
    const sessao = (await c.post("/pdv/sessoes", { terminalId: ids.terminal }).expect(201)).body.id;
    const pedido = (await c.post("/pdv/comandas", { clientId: uid(), pessoas: 1, sessaoId: sessao }).expect(201)).body.id as string;
    await c.post(`/pdv/pedidos/${pedido}/itens`, { itens: [{ clientId: uid(), produtoId: ids.prato, quantidade: 1 }] }).expect(201);
    return pedido;
  }
  async function contaPaga() {
    const pedido = await contaAberta();
    await como("caixa").post(`/pdv/pedidos/${pedido}/pagamentos`, { clientId: uid(), forma: "DINHEIRO", valor: "30.00" }).expect(201);
    return pedido;
  }
  const fechar = (pedido: string) => como("caixa").post(`/pdv/pedidos/${pedido}/fechar`, { clientId: uid() });

  test("nfce: só quem administra o fiscal liga a emissão; ligada, a conta fecha com a nota autorizada", async () => {
    await como("leitor").put("/pdv/fiscal/emissao", { emitirNfce: true }).expect(403);
    const ligada = await como("gerente").put("/pdv/fiscal/emissao", { emitirNfce: true }).expect(200);
    expect(ligada.body).toEqual({ emitirNfce: true });
    expect((await como("gerente").get("/pdv/fiscal/cadastros").expect(200)).body.emitirNfce).toBe(true);

    modo = "autorizar";
    const pedido = await contaPaga();
    ids.pedidoComNota = pedido;
    const fechado = await fechar(pedido).expect(200);
    expect(fechado.body).toMatchObject({ status: "FECHADO", nota: { estado: "AUTORIZADA", modelo: 65, ambiente: "HOMOLOGACAO", cStat: 100 } });
    expect(fechado.body.nota.chave).toMatch(/^35\d{42}$/);
    // Fechar de novo (rede caiu na volta) não emite outra nota.
    await fechar(pedido).expect(200);
    expect(await prisma.notaFiscal.count({ where: { pedidoId: pedido } })).toBe(1);
    const eventos = await prisma.pdvEvento.findMany({ where: { pedidoId: pedido, tipo: { in: ["CONTA_AGUARDANDO_NOTA", "NOTA_AUTORIZADA", "CONTA_FECHADA"] } } });
    expect(eventos.map((e) => e.tipo).sort()).toEqual(["CONTA_AGUARDANDO_NOTA", "NOTA_AUTORIZADA"]);

    const danfe = await como("caixa").get(`/pdv/pedidos/${pedido}/nota/danfe`).expect(200);
    expect(danfe.body).toMatchObject({
      ambiente: "HOMOLOGACAO", chave: fechado.body.nota.chave, numero: String(fechado.body.nota.numero),
      totais: { total: "25.00" }, consumidor: null,
      // Serviço fora da nota: vPag R$ 27,50 − troco R$ 2,50 = vNF R$ 25,00.
      pagamentos: [{ forma: "Dinheiro", valor: "27.50" }], troco: "2.50",
    });
    expect(danfe.body.avisoHomologacao).toMatch(/SEM VALOR FISCAL/);
    // Em homologação, a SEFAZ exige este texto na descrição do 1º item.
    expect(danfe.body.itens).toEqual([expect.objectContaining({ codigo: ids.codigoPrato, descricao: danfe.body.avisoHomologacao, valor: "25.00" })]);
    expect(danfe.body.qrCodeSvg).toMatch(/^<svg/);
    expect(danfe.body.chaveEmGrupos.split(" ")).toHaveLength(11);
  });

  test("nfce: recusada pela SEFAZ, a conta paga espera, não aceita mudança e o reenvio mantém o número", async () => {
    modo = "rejeitar";
    const pedido = await contaPaga();
    const recusada = await fechar(pedido).expect(200);
    expect(recusada.body).toMatchObject({ status: "AGUARDANDO_NOTA", nota: { estado: "REJEITADA", cStat: 778 } });
    const numero = recusada.body.nota.numero as number;

    const c = como("caixa");
    await c.post(`/pdv/pedidos/${pedido}/itens`, { itens: [{ clientId: uid(), produtoId: ids.suco, quantidade: 1 }] }).expect(409);
    await c.post(`/pdv/pedidos/${pedido}/pagamentos`, { clientId: uid(), forma: "PIX_ESTATICO", valor: "1.00" }).expect(409);
    await c.get(`/pdv/pedidos/${pedido}/nota/danfe`).expect(409);
    const mapa = await c.get("/pdv/mapa").expect(200);
    expect(mapa.body.avulsas.find((x: { pedidoId: string }) => x.pedidoId === pedido)).toMatchObject({ aguardandoNota: true });

    modo = "autorizar";
    const reenviada = await c.post(`/pdv/pedidos/${pedido}/nota/reenviar`, {}).expect(200);
    expect(reenviada.body).toMatchObject({ status: "FECHADO", nota: { estado: "AUTORIZADA", numero } });
    expect(reenviada.body.nota.chave).not.toBe(recusada.body.nota.chave);
    const notas = await prisma.notaFiscal.findMany({ where: { pedidoId: pedido }, orderBy: { createdAt: "asc" } });
    expect(notas.map((n) => n.estado)).toEqual(["REJEITADA", "AUTORIZADA"]);
    expect(notas[1].substituiNotaId).toBe(notas[0].id);
    // A conta fechada não volta a ser reenviada.
    expect((await c.post(`/pdv/pedidos/${pedido}/nota/reenviar`, {}).expect(200)).body.status).toBe("FECHADO");
  });

  test("nfce: SEFAZ autorizou e a resposta se perdeu: a consulta pela chave fecha a conta, sem segunda nota", async () => {
    modo = "autorizar";
    usarTransporte(async (chamada) => {
      const resposta = await sefaz(chamada);
      if (chamada.acao.endsWith("nfeAutorizacaoLote")) throw new FalhaDeComunicacao("conexão caiu depois do envio");
      return resposta;
    });
    try {
      const pedido = await contaPaga();
      const fechado = await fechar(pedido).expect(200);
      expect(fechado.body).toMatchObject({ status: "FECHADO", nota: { estado: "AUTORIZADA" } });
      expect(await prisma.notaFiscal.count({ where: { pedidoId: pedido } })).toBe(1);
      const tipos = (await prisma.notaFiscalEvento.findMany({ where: { nota: { pedidoId: pedido } }, orderBy: { em: "asc" } })).map((e) => e.tipo);
      expect(tipos).toEqual(["ENVIO", "ERRO_COMUNICACAO", "CONSULTA"]);
    } finally {
      usarTransporte(sefaz);
    }
  });

  test("nfce: sem resposta, a nota fica enviada e o reenvio manda o mesmo XML (mesma chave)", async () => {
    modo = "sem-resposta";
    const pedido = await contaPaga();
    const pendente = await fechar(pedido).expect(200);
    expect(pendente.body).toMatchObject({ status: "AGUARDANDO_NOTA", nota: { estado: "ENVIADA" } });
    // Turno não encerra com conta paga sem nota.
    const turno = await prisma.pdvPedido.findUniqueOrThrow({ where: { id: pedido }, select: { turnoId: true } });
    const encerrar = await como("gerente").post(`/pdv/turno/${turno.turnoId}/encerrar`, {});
    expect([409, 404]).toContain(encerrar.status);

    modo = "autorizar";
    const reenviada = await como("caixa").post(`/pdv/pedidos/${pedido}/nota/reenviar`, {}).expect(200);
    expect(reenviada.body).toMatchObject({ status: "FECHADO", nota: { estado: "AUTORIZADA", chave: pendente.body.nota.chave } });
    expect(await prisma.notaFiscal.count({ where: { pedidoId: pedido } })).toBe(1);
  });

  test("nfce: uso denegado vira lacuna da numeração e bloqueia nova emissão", async () => {
    usarTransporte(denegar);
    let pedido = "";
    try {
      pedido = await contaPaga();
      const denegada = await fechar(pedido).expect(200);
      expect(denegada.body).toMatchObject({ status: "AGUARDANDO_NOTA", nota: { estado: "DENEGADA", cStat: 302 } });
      const lacuna = await prisma.fiscalLacuna.findFirst({ where: { numero: denegada.body.nota.numero, motivo: "DENEGADA" } });
      expect(lacuna).not.toBeNull();
      const bloqueado = await como("caixa").post(`/pdv/pedidos/${pedido}/nota/reenviar`, {}).expect(409);
      expect(bloqueado.body.message).toMatch(/contador/);
      // A conta denegada continua esperando nota e aparece nas pendências do Caixa (é ela que segura o turno).
      const { dataOperacional } = await prisma.pdvPedido.findUniqueOrThrow({ where: { id: pedido }, select: { dataOperacional: true } });
      const pendentes = (await como("caixa").get("/pdv/turno/cupons/pendencias").expect(200)).body.pendentes as Array<{ dia: string; quantidade: number }>;
      expect(pendentes.find((p) => p.dia === dataOperacional.toISOString().slice(0, 10))?.quantidade).toBeGreaterThanOrEqual(1);
    } finally {
      usarTransporte(sefaz);
      // Limpeza só do teste: a conta denegada sai do caminho para o turno poder encerrar nos casos seguintes.
      if (pedido) await prisma.pdvPedido.update({ where: { id: pedido }, data: { status: "CANCELADO" } });
    }
  });

  /** Deixa a nota "velha": montada há 10 min e sem tentativa recente. */
  const envelhecer = (notaId: string) => prisma.notaFiscal.update({
    where: { id: notaId }, data: { dhEmi: new Date(Date.now() - 10 * 60_000), updatedAt: new Date(Date.now() - 10 * 60_000) },
  });
  /** Rodada da recuperação "duas horas depois": nenhuma espera de backoff segura a nota. */
  const rodadaDaRecuperacao = (horas: number) => recuperarNotasPendentes({ idadeMinimaMs: 0, agora: Date.now() + horas * 3_600_000 });

  test("nfce: nota velha que a SEFAZ não tem só é descartada na 2ª consulta; a recuperação reemite com o mesmo número", async () => {
    modo = "autorizar";
    // A autorização não chega e a consulta responde "não consta" (se nem a consulta responder, é contingência: ver contingencia.casos).
    usarTransporte(async (chamada) => {
      if (chamada.acao.endsWith("nfeConsultaNF")) return sefaz(chamada);
      throw new FalhaDeComunicacao("sem rede");
    });
    let pedido = "";
    try {
      pedido = await contaPaga();
      expect((await fechar(pedido).expect(200)).body).toMatchObject({ status: "AGUARDANDO_NOTA", nota: { estado: "ENVIADA" } });
    } finally {
      usarTransporte(sefaz);
    }
    const primeira = await prisma.notaFiscal.findFirstOrThrow({ where: { pedidoId: pedido } });
    await envelhecer(primeira.id);

    // A 1ª consulta "não consta" foi a do próprio fechamento: a nota continuou enviada.
    expect(primeira.estado).toBe("ENVIADA");
    expect(await prisma.notaFiscalEvento.count({ where: { notaId: primeira.id, tipo: "CONSULTA", cStat: 217 } })).toBe(1);
    // 2ª consulta, na rodada da recuperação: descarta e a conta sai com outra nota, mesmo número.
    await rodadaDaRecuperacao(1);
    const notas = await prisma.notaFiscal.findMany({ where: { pedidoId: pedido }, orderBy: { createdAt: "asc" } });
    expect(notas.map((n) => [n.estado, n.numero])).toEqual([["DESCARTADA", primeira.numero], ["AUTORIZADA", primeira.numero]]);
    expect(notas[1].chave).not.toBe(primeira.chave);
    expect((await prisma.pdvPedido.findUniqueOrThrow({ where: { id: pedido } })).status).toBe("FECHADO");
    const descarte = await prisma.notaFiscalEvento.findFirst({ where: { notaId: primeira.id, xMotivo: { startsWith: "descartada" } } });
    expect(descarte).not.toBeNull();
  });

  test("nfce: 539 (número autorizado com a chave da nota descartada): a antiga vira a nota da conta", async () => {
    modo = "autorizar";
    let refletiu = false;
    let antiga = "";
    usarTransporte(async (chamada) => {
      if (chamada.acao.endsWith("nfeConsultaNF")) {
        const chave = campoDaResposta(chamada.envelope, "chNFe");
        if (chave === antiga && !refletiu) {
          return soap(`<retConsSitNFe xmlns="${NS}" versao="4.00"><tpAmb>2</tpAmb><cStat>217</cStat><xMotivo>Rejeição: NF-e não consta na base de dados da SEFAZ</xMotivo></retConsSitNFe>`);
        }
        return sefaz(chamada);
      }
      if (!antiga) {
        // 1º envio: a SEFAZ autoriza, mas a resposta se perde.
        await sefaz(chamada);
        antiga = chamada.envelope.match(/Id="NFe(\d{44})"/)?.[1] ?? "";
        throw new FalhaDeComunicacao("conexão caiu depois do envio");
      }
      refletiu = true;
      const chave = chamada.envelope.match(/Id="NFe(\d{44})"/)?.[1];
      const prot = `<protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><chNFe>${chave}</chNFe><cStat>539</cStat>`
        + `<xMotivo>Rejeição: Duplicidade de NF-e com diferença na Chave de Acesso [chNFe:${antiga}]</xMotivo></infProt></protNFe>`;
      return soap(`<retEnviNFe xmlns="${NS}" versao="4.00"><tpAmb>2</tpAmb><cStat>104</cStat><xMotivo>Lote processado</xMotivo>${prot}</retEnviNFe>`);
    });
    let pedido = "";
    try {
      pedido = await contaPaga();
      expect((await fechar(pedido).expect(200)).body).toMatchObject({ status: "AGUARDANDO_NOTA", nota: { estado: "ENVIADA" } });
      const primeira = await prisma.notaFiscal.findFirstOrThrow({ where: { pedidoId: pedido } });
      expect(primeira.chave).toBe(antiga);
      await envelhecer(primeira.id);
      await rodadaDaRecuperacao(1);
      await rodadaDaRecuperacao(2);
    } finally {
      usarTransporte(sefaz);
    }
    const notas = await prisma.notaFiscal.findMany({ where: { pedidoId: pedido }, orderBy: { createdAt: "asc" } });
    expect(notas.map((n) => n.estado)).toEqual(["AUTORIZADA", "DESCARTADA"]);
    expect(notas[0].chave).toBe(antiga);
    expect(notas[1].cStat).toBe(539);
    const conta = await prisma.pdvPedido.findUniqueOrThrow({ where: { id: pedido } });
    expect(conta.status).toBe("FECHADO");
  });

  test("nfce: série trocada depois da recusa: o reenvio usa número novo e o antigo vira lacuna", async () => {
    modo = "rejeitar";
    const pedido = await contaPaga();
    const recusada = (await fechar(pedido).expect(200)).body.nota as { numero: number; serie: number };
    const emitente = await prisma.fiscalEmitente.findUniqueOrThrow({ where: { id: "unico" } });
    await prisma.fiscalEmitente.update({ where: { id: "unico" }, data: { serieNfce: emitente.serieNfce + 1 } });
    try {
      modo = "autorizar";
      const reenviada = await como("caixa").post(`/pdv/pedidos/${pedido}/nota/reenviar`, {}).expect(200);
      expect(reenviada.body).toMatchObject({ status: "FECHADO", nota: { estado: "AUTORIZADA", serie: emitente.serieNfce + 1 } });
      const lacuna = await prisma.fiscalLacuna.findFirst({ where: { serie: recusada.serie, numero: recusada.numero, motivo: "RESERVADO_NAO_USADO" } });
      expect(lacuna).not.toBeNull();
    } finally {
      await prisma.fiscalEmitente.update({ where: { id: "unico" }, data: { serieNfce: emitente.serieNfce } });
    }
  });

  test("nfce: o banco recusa reescrever a nota e apagar nota, evento ou lacuna", async () => {
    const nota = await prisma.notaFiscal.findFirstOrThrow({ where: { pedidoId: ids.pedidoComNota } });
    await expect(prisma.notaFiscal.update({ where: { id: nota.id }, data: { numero: nota.numero + 1000 } })).rejects.toThrow();
    await expect(prisma.notaFiscal.update({ where: { id: nota.id }, data: { valor: "1.00" } })).rejects.toThrow();
    await expect(prisma.notaFiscal.delete({ where: { id: nota.id } })).rejects.toThrow();
    const evento = await prisma.notaFiscalEvento.findFirstOrThrow({ where: { notaId: nota.id } });
    await expect(prisma.notaFiscalEvento.update({ where: { id: evento.id }, data: { xMotivo: "outro" } })).rejects.toThrow();
    const lacuna = await prisma.fiscalLacuna.findFirstOrThrow();
    await expect(prisma.fiscalLacuna.delete({ where: { id: lacuna.id } })).rejects.toThrow();
    // Duas notas vivas na mesma conta: o índice parcial recusa.
    await expect(prisma.notaFiscal.create({
      data: { ...nota, id: uid(), chave: `${nota.chave.slice(0, 43)}${(Number(nota.chave[43]) + 1) % 10}`, xmlAutorizadoGz: null, substituiNotaId: null },
    })).rejects.toThrow();
  });

  test("nfce (d): XML para o contador, reenvio pelo Caixa e pendências de outros dias e da numeração", async () => {
    // XML: só com o fiscal (o estoque não entra), só da nota autorizada, e cada download fica na trilha.
    const autorizada = await prisma.notaFiscal.findFirstOrThrow({ where: { pedidoId: ids.pedidoComNota, estado: "AUTORIZADA" } });
    await como("estoque").get(`/pdv/fiscal/notas/${autorizada.id}/xml`).expect(403);
    // Quem só vê o fiscal abre o DANFE, mas não baixa o XML (traz o CPF inteiro): baixar é aprovar.
    await como("leitor").get(`/pdv/fiscal/notas/${autorizada.id}/xml`).expect(403);
    const baixadosAntes = await prisma.pdvAuditoria.count({ where: { acao: "PDV_NOTA_XML_BAIXADO", entidadeId: autorizada.id } });
    const xml = await como("gerente").get(`/pdv/fiscal/notas/${autorizada.id}/xml`).expect(200);
    expect(xml.headers["content-type"]).toMatch(/^application\/xml/);
    expect(xml.headers["content-disposition"]).toBe(`attachment; filename="NFCe-${autorizada.chave}.xml"`);
    expect(xml.text).toMatch(/<nfeProc/);
    expect(xml.text).toContain(autorizada.chave);
    expect(await prisma.pdvAuditoria.count({ where: { acao: "PDV_NOTA_XML_BAIXADO", entidadeId: autorizada.id } })).toBe(baixadosAntes + 1);

    modo = "rejeitar";
    const pedido = await contaPaga();
    await fechar(pedido).expect(200);
    const recusada = await prisma.notaFiscal.findFirstOrThrow({ where: { pedidoId: pedido }, include: { pedido: { select: { dataOperacional: true } } } });
    expect(recusada.estado).toBe("REJEITADA");
    await como("gerente").get(`/pdv/fiscal/notas/${recusada.id}/xml`).expect(409);

    // Pendências: a conta recusada aparece no dia dela; a lacuna do uso denegado aparece com o motivo.
    const dia = recusada.pedido.dataOperacional.toISOString().slice(0, 10);
    const pendencias = (await como("caixa").get("/pdv/turno/cupons/pendencias").expect(200)).body;
    const doDia = (p: { pendentes: Array<{ dia: string; quantidade: number }> }) => p.pendentes.find((x) => x.dia === dia)?.quantidade ?? 0;
    expect(doDia(pendencias)).toBeGreaterThanOrEqual(1);
    expect(pendencias.lacunas).toContainEqual(expect.objectContaining({ motivo: "DENEGADA", homologacao: true }));
    expect(pendencias.semExplicacao).toEqual([]);
    await como("estoque").get("/pdv/turno/cupons/pendencias").expect(403);

    // Reenvio pelo Caixa: quem só vê não reenvia; nota autorizada não se reenvia; a recusada sai autorizada, mesmo número.
    await como("leitor").post(`/pdv/turno/cupons/${recusada.id}/reenviar`, {}).expect(403);
    await como("caixa").post(`/pdv/turno/cupons/${autorizada.id}/reenviar`, {}).expect(409);
    modo = "autorizar";
    expect((await como("caixa").post(`/pdv/turno/cupons/${recusada.id}/reenviar`, {}).expect(200)).body).toEqual({ situacao: "AUTORIZADA" });
    expect((await prisma.pdvPedido.findUniqueOrThrow({ where: { id: pedido } })).status).toBe("FECHADO");
    const notas = await prisma.notaFiscal.findMany({ where: { pedidoId: pedido }, orderBy: { createdAt: "asc" } });
    expect(notas.map((n) => [n.estado, n.numero])).toEqual([["REJEITADA", recusada.numero], ["AUTORIZADA", recusada.numero]]);
    expect(doDia((await como("caixa").get("/pdv/turno/cupons/pendencias").expect(200)).body)).toBe(doDia(pendencias) - 1);

    // Número reservado sem nota e sem lacuna registrada (não deveria acontecer): aparece para o contador.
    // A numeração não se apaga (gatilho do banco): o caso roda numa transação desfeita no fim.
    const desfazer = new Error("desfazer");
    let semNota: unknown = null;
    await expect(prisma.$transaction(async (tx) => {
      await tx.fiscalNumeracao.create({ data: { modelo: 65, serie: 987, ambiente: "HOMOLOGACAO", proximoNumero: 3 } });
      semNota = await numerosSemExplicacao(tx);
      throw desfazer;
    })).rejects.toBe(desfazer);
    expect(semNota).toEqual([{ serie: 987, ambiente: "HOMOLOGACAO", numero: 1 }, { serie: 987, ambiente: "HOMOLOGACAO", numero: 2 }]);
    expect(await prisma.fiscalNumeracao.count({ where: { serie: 987 } })).toBe(0);
  });

  casosDeCancelamento({ como, contaPaga, fechar: (p) => fechar(p), modo: (m) => { modo = m; }, supervisor, sefaz, aparelho });
  casosDeContingencia({ como, contaPaga, fechar: (p) => fechar(p), modo: (m) => { modo = m; }, sefaz, supervisor });
  casosDeCancelamentoDeParte({ como, contaAberta, modo: (m) => { modo = m; }, supervisor, sefaz });
  casosDeRefazer({ como, contaAberta, fechar: (p) => fechar(p), modo: (m) => { modo = m; }, supervisor, produtoId: () => ids.prato });

  test("nfce (e): zip do mês para o contador, com XML autorizados, planilhas e trilha", async () => {
    const mes = new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 7);
    const binario = (t: Test) => t.buffer(true).parse((res, pronto) => {
      const partes: Buffer[] = [];
      res.on("data", (c: Buffer) => partes.push(c));
      res.on("end", () => pronto(null, Buffer.concat(partes)));
    });
    const antes = await prisma.pdvAuditoria.count({ where: { acao: "PDV_NOTAS_EXPORTADAS" } });
    await como("estoque").get(`/pdv/fiscal/exportacao?mes=${mes}`).expect(403);
    await como("leitor").get(`/pdv/fiscal/exportacao?mes=${mes}`).expect(403);
    await como("gerente").get("/pdv/fiscal/exportacao?mes=2026-13").expect(400);
    // Recusada não gera zip nem fica na trilha.
    expect(await prisma.pdvAuditoria.count({ where: { acao: "PDV_NOTAS_EXPORTADAS" } })).toBe(antes);

    const resposta = await binario(como("gerente").get(`/pdv/fiscal/exportacao?mes=${mes}`)).expect(200);
    expect(resposta.headers["content-type"]).toBe("application/zip");
    expect(resposta.headers["cache-control"]).toBe("no-store");
    expect(resposta.headers["content-disposition"]).toBe(`attachment; filename="nfce-${mes}.zip"`);
    const entradas = lerZip(resposta.body as Buffer);
    const nomes = entradas.map((e) => e.nome);

    // Uma XML por nota autorizada do mês (o teste roda em homologação: pasta separada, sem valor fiscal);
    // a cancelada leva também o XML do cancelamento.
    const autorizadas = await prisma.notaFiscal.findMany({ where: { estado: "AUTORIZADA" }, select: { chave: true } });
    const canceladas = await prisma.notaFiscal.findMany({ where: { estado: "CANCELADA" }, select: { chave: true } });
    expect(autorizadas.length).toBeGreaterThan(0);
    expect(canceladas.length).toBeGreaterThan(0);
    for (const { chave } of autorizadas) expect(nomes).toContain(`homologacao-sem-valor-fiscal/NFCe-${chave}.xml`);
    for (const { chave } of canceladas) {
      expect(nomes).toContain(`homologacao-sem-valor-fiscal/NFCe-${chave}.xml`);
      const evento = entradas.find((e) => e.nome === `homologacao-sem-valor-fiscal/NFCe-${chave}-cancelamento.xml`)!.dados.toString("utf8");
      expect(evento).toMatch(/^<\?xml[^>]*\?><procEventoNFe/);
      // 110111: cancelamento comum; 110112: a original duplicada cancelada por substituição.
      expect(evento).toMatch(/<tpEvento>11011[12]<\/tpEvento>/);
    }
    // A original autorizada e substituída pela contingência (o contador cancela por substituição) também vai, com o XML dela.
    const substituidas = await prisma.notaFiscal.findMany({ where: { estado: "SUBSTITUIDA", protocolo: { not: null } }, select: { chave: true } });
    for (const { chave } of substituidas) expect(nomes).toContain(`homologacao-sem-valor-fiscal/NFCe-${chave}.xml`);
    expect(nomes.filter((n) => n.endsWith(".xml"))).toHaveLength(autorizadas.length + 2 * canceladas.length + substituidas.length);
    const umXml = entradas.find((e) => e.nome.endsWith(".xml"))!.dados.toString("utf8");
    expect(umXml).toMatch(/<nfeProc/);

    // Planilha de notas: todas as do mês, inclusive a recusada e a denegada, com BOM e ";".
    const notas = entradas.find((e) => e.nome === `notas-${mes}.csv`)!.dados.toString("utf8");
    expect(notas.startsWith("﻿Série;Número;Ambiente;Chave de acesso;Situação")).toBe(true);
    expect(notas.split("\r\n").filter(Boolean)).toHaveLength(1 + await prisma.notaFiscal.count());
    expect(notas).toContain(";Denegada;");
    // Chave como texto exato no Excel (="…"), sem perder dígitos.
    expect(notas).toContain(`;"=""${autorizadas[0].chave}""";Autorizada;`);
    expect(notas).toContain(";Autorizada;");
    const lacunas = entradas.find((e) => e.nome === `lacunas-${mes}.csv`)!.dados.toString("utf8");
    expect(lacunas).toContain(";Uso denegado;");
    expect(notas).toContain(";Cancelada;");
    const ocorrencias = entradas.find((e) => e.nome === `ocorrencias-${mes}.csv`)!.dados.toString("utf8");
    expect(ocorrencias).toContain("Cancelada com o caixa ou o turno já encerrado");
    expect(ocorrencias).toContain("Pedido de cancelamento que o PDV não atendeu");

    const trilha = await prisma.pdvAuditoria.findMany({ where: { acao: "PDV_NOTAS_EXPORTADAS" }, orderBy: { em: "desc" }, take: 1 });
    expect(await prisma.pdvAuditoria.count({ where: { acao: "PDV_NOTAS_EXPORTADAS" } })).toBe(antes + 1);
    expect(trilha[0].depois).toMatchObject({ mes, autorizadas: autorizadas.length, canceladas: canceladas.length, semXml: 0 });

    // Mês sem nota: zip só com as planilhas (cabeçalho).
    const vazio = lerZip((await binario(como("gerente").get("/pdv/fiscal/exportacao?mes=2020-01")).expect(200)).body as Buffer);
    expect(vazio.map((e) => e.nome)).toEqual(["notas-2020-01.csv", "lacunas-2020-01.csv", "ocorrencias-2020-01.csv"]);
  });

  test("nfce: desligada, a conta volta a fechar sem nota", async () => {
    await como("gerente").put("/pdv/fiscal/emissao", { emitirNfce: false }).expect(200);
    const pedido = await contaPaga();
    const fechado = await fechar(pedido).expect(200);
    expect(fechado.body).toMatchObject({ status: "FECHADO", nota: null });
  });
}
