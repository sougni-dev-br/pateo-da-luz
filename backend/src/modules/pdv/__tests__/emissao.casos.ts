// Casos da Fase 2 (c), NFC-e no fechamento da conta. Rodam DENTRO da suíte pdv.integracao.test.ts (mesmo banco de
// teste, turno aberto e cadastros fiscais dos casos da Fase 2a). A SEFAZ é a simulada, injetada: nada sai da máquina.
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, expect, test } from "vitest";
import type { Test } from "supertest";

import { prisma } from "../../../config/database.js";
import { criarSefazSimulada, usarTransporte, type ModoSimulado } from "../../fiscal/sefaz-simulada.js";
import { campoDaResposta, FalhaDeComunicacao, type Transporte } from "../../fiscal/sefaz.js";
import { recuperarNotasPendentes } from "../../fiscal/emissao/emissao.service.js";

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

export function casosDeEmissao(como: Como, ids: Record<string, string>) {
  let modo: ModoSimulado = "autorizar";
  const sefaz = criarSefazSimulada(() => modo);

  beforeAll(() => usarTransporte(sefaz));
  afterAll(async () => {
    usarTransporte(null);
    await prisma.pdvConfiguracao.update({ where: { id: "unica" }, data: { emitirNfce: false } });
  });

  /** Conta nova com um prato (R$ 25,00 + 10% de serviço fora da nota), paga em dinheiro com troco. */
  async function contaPaga() {
    const c = como("caixa");
    const sessao = (await c.post("/pdv/sessoes", { terminalId: ids.terminal }).expect(201)).body.id;
    const pedido = (await c.post("/pdv/comandas", { clientId: uid(), pessoas: 1, sessaoId: sessao }).expect(201)).body.id as string;
    await c.post(`/pdv/pedidos/${pedido}/itens`, { itens: [{ clientId: uid(), produtoId: ids.prato, quantidade: 1 }] }).expect(201);
    await c.post(`/pdv/pedidos/${pedido}/pagamentos`, { clientId: uid(), forma: "DINHEIRO", valor: "30.00" }).expect(201);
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
    usarTransporte(async () => { throw new FalhaDeComunicacao("sem rede"); });
    let pedido = "";
    try {
      pedido = await contaPaga();
      expect((await fechar(pedido).expect(200)).body).toMatchObject({ status: "AGUARDANDO_NOTA", nota: { estado: "ENVIADA" } });
    } finally {
      usarTransporte(sefaz);
    }
    const primeira = await prisma.notaFiscal.findFirstOrThrow({ where: { pedidoId: pedido } });
    await envelhecer(primeira.id);

    // 1ª consulta "não consta": ainda não descarta.
    await rodadaDaRecuperacao(1);
    expect((await prisma.notaFiscal.findUniqueOrThrow({ where: { id: primeira.id } })).estado).toBe("ENVIADA");
    // 2ª consulta, em outra rodada: descarta e a conta sai com outra nota, mesmo número.
    await rodadaDaRecuperacao(2);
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

  test("nfce: desligada, a conta volta a fechar sem nota", async () => {
    await como("gerente").put("/pdv/fiscal/emissao", { emitirNfce: false }).expect(200);
    const pedido = await contaPaga();
    const fechado = await fechar(pedido).expect(200);
    expect(fechado.body).toMatchObject({ status: "FECHADO", nota: null });
  });
}
