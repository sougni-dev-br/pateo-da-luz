// Casos da Fase 2 (e), cancelamento da NFC-e. Rodam dentro de casosDeEmissao (mesma SEFAZ simulada, emissão ligada).
import { randomUUID } from "node:crypto";

import { expect, test } from "vitest";
import type { Test } from "supertest";

import { prisma } from "../../../config/database.js";
import { reconciliarCancelamentos, TENTATIVAS_DA_RECONCILIACAO } from "../../fiscal/emissao/cancelamento.service.js";
import { justificativaFiscal } from "../../fiscal/nfce/evento.js";
import { usarTransporte, type criarSefazSimulada, type ModoSimulado } from "../../fiscal/sefaz-simulada.js";
import { esperadoDoCaixa } from "../caixa.service.js";

type Cliente = { get: (rota: string) => Test; post: (rota: string, corpo?: object) => Test };
type Contexto = {
  como: (quem: "gerente" | "caixa" | "leitor" | "estoque" | null) => Cliente;
  contaPaga: () => Promise<string>;
  fechar: (pedido: string) => Test;
  modo: (m: ModoSimulado) => void;
  supervisor: () => { supervisorId: string; pin: string };
  sefaz: ReturnType<typeof criarSefazSimulada>;
  aparelho: NoAparelho;
};

/** O aparelho pareado e quem se identifica nele (uma pessoa que cancela, mas não é o supervisor). */
export type NoAparelho = { ap: (token?: string) => Cliente; operadorId: string; senha: string };

const uid = () => randomUUID();
const JUSTIFICATIVA = "Cliente desistiu depois do fechamento";
const soap = (corpo: string) => `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><nfeResultMsg>${corpo}</nfeResultMsg></soap:Body></soap:Envelope>`;

/** O cancelamento como a consulta da SEFAZ mostra (procEventoNFe), para simular a tentativa anterior que o PDV não gravou. */
const procCancelado = (chave: string, xJust: string) =>
  `<procEventoNFe versao="1.00"><evento versao="1.00"><infEvento Id="ID110111${chave}01"><chNFe>${chave}</chNFe><tpEvento>110111</tpEvento>`
  + `<detEvento versao="1.00"><descEvento>Cancelamento</descEvento><nProt>135260000000001</nProt><xJust>${xJust}</xJust></detEvento></infEvento></evento>`
  + `<retEvento versao="1.00"><infEvento><tpAmb>2</tpAmb><cStat>135</cStat><xMotivo>Evento registrado e vinculado a NF-e</xMotivo><chNFe>${chave}</chNFe>`
  + `<tpEvento>110111</tpEvento><dhRegEvento>2026-12-08T12:00:00-03:00</dhRegEvento><nProt>135260099999999</nProt></infEvento></retEvento></procEventoNFe>`;

export function casosDeCancelamento(ctx: Contexto) {
  const { como, contaPaga, fechar, modo, supervisor, sefaz, aparelho } = ctx;
  const notaDa = (pedido: string) => prisma.notaFiscal.findFirstOrThrow({ where: { pedidoId: pedido, estado: { in: ["AUTORIZADA", "CANCELADA"] } } });
  // Quem cancela é o caixa (com pdv-fiscal aprovar no teste); o supervisor é o gerente (ninguém autoriza a si mesmo).
  const cancelar = (quem: "gerente" | "caixa" | "leitor" | "estoque", notaId: string, extra: object = {}) =>
    como(quem).post(`/pdv/fiscal/notas/${notaId}/cancelar`, { clientId: uid(), justificativa: JUSTIFICATIVA, autorizacao: supervisor(), ...extra });

  test("cancelamento (e): em 30 min, com supervisor, cancela a nota, a conta e estorna o pagamento do caixa aberto", async () => {
    modo("autorizar");
    const pedido = await contaPaga();
    await fechar(pedido).expect(200);
    const nota = await notaDa(pedido);
    const pagamento = await prisma.pdvPagamento.findFirstOrThrow({ where: { pedidoId: pedido } });
    const esperadoAntes = (await esperadoDoCaixa(prisma, pagamento.caixaId)).esperado.DINHEIRO;

    // Permissão: só quem aprova o fiscal; PIN errado e justificativa curta são recusados antes da SEFAZ.
    await cancelar("estoque", nota.id).expect(403);
    await cancelar("leitor", nota.id).expect(403);
    // O gerente não autoriza o próprio cancelamento.
    await cancelar("gerente", nota.id).expect(403);
    await cancelar("caixa", nota.id, { justificativa: "curta" }).expect(400);
    await cancelar("caixa", nota.id, { autorizacao: { ...supervisor(), pin: "000001" } }).expect((r) => expect(r.status).toBeGreaterThanOrEqual(400));
    expect((await prisma.notaFiscal.findUniqueOrThrow({ where: { id: nota.id } })).estado).toBe("AUTORIZADA");

    const clientId = uid();
    const r = await cancelar("caixa", nota.id, { clientId }).expect(200);
    expect(r.body).toEqual({ situacao: "CANCELADA", estornados: 1, caixaEntregue: false });
    // Repetir o mesmo pedido (a rede caiu na volta) devolve o que já foi feito, sem ir de novo à SEFAZ.
    expect((await cancelar("caixa", nota.id, { clientId }).expect(200)).body).toEqual(r.body);
    // Outro pedido para a mesma nota: já cancelada.
    await cancelar("caixa", nota.id).expect(409);

    const cancelada = await prisma.notaFiscal.findUniqueOrThrow({ where: { id: nota.id } });
    expect(cancelada).toMatchObject({ estado: "CANCELADA", xJust: JUSTIFICATIVA, cancelamentoSupervisorId: supervisor().supervisorId });
    expect(cancelada.protocoloCancelamento).toMatch(/^\d{15}$/);
    expect(cancelada.canceladaEm).toBeInstanceOf(Date);
    expect(cancelada.xmlCancelamentoGz).not.toBeNull();
    expect((await prisma.pdvPedido.findUniqueOrThrow({ where: { id: pedido } })).status).toBe("CANCELADO");
    expect((await prisma.pdvPagamento.findUniqueOrThrow({ where: { id: pagamento.id } })).status).toBe("CANCELADO");
    // O esperado do caixa deixa de contar a venda (R$ 27,50 em dinheiro, já descontado o troco).
    const esperadoDepois = (await esperadoDoCaixa(prisma, pagamento.caixaId)).esperado.DINHEIRO;
    expect(esperadoAntes!.minus(esperadoDepois ?? 0).toFixed(2)).toBe("27.50");

    const ajuste = await prisma.pdvAjusteAuditoria.findFirstOrThrow({ where: { clientId } });
    expect(ajuste).toMatchObject({ tipo: "CANCELAMENTO_NOTA", pedidoId: pedido, supervisorId: supervisor().supervisorId });
    expect(await prisma.pdvEvento.count({ where: { pedidoId: pedido, tipo: "NOTA_CANCELADA" } })).toBe(1);
    const eventos = await prisma.notaFiscalEvento.findMany({ where: { notaId: nota.id, tipo: "CANCELAMENTO" } });
    expect(eventos.map((e) => e.cStat)).toEqual([135]);
    expect(await prisma.fiscalOcorrencia.count({ where: { notaId: nota.id } })).toBe(0);
    // O banco não desfaz o cancelamento.
    await expect(prisma.notaFiscal.update({ where: { id: nota.id }, data: { estado: "AUTORIZADA" } })).rejects.toThrow();
  });

  test("cancelamento (e): recusa ou falta de resposta da SEFAZ não mudam nada no PDV", async () => {
    modo("autorizar");
    const pedido = await contaPaga();
    await fechar(pedido).expect(200);
    const nota = await notaDa(pedido);

    modo("rejeitar");
    const recusa = await cancelar("caixa", nota.id).expect(409);
    expect(recusa.body.message).toMatch(/501/);
    modo("sem-resposta");
    await cancelar("caixa", nota.id).expect(503);

    expect((await prisma.notaFiscal.findUniqueOrThrow({ where: { id: nota.id } })).estado).toBe("AUTORIZADA");
    expect((await prisma.pdvPedido.findUniqueOrThrow({ where: { id: pedido } })).status).toBe("FECHADO");
    expect(await prisma.pdvPagamento.count({ where: { pedidoId: pedido, status: "APROVADO" } })).toBe(1);
    const eventos = await prisma.notaFiscalEvento.findMany({ where: { notaId: nota.id, tipo: { in: ["CANCELAMENTO", "ERRO_COMUNICACAO"] } }, orderBy: { em: "asc" } });
    expect(eventos.map((e) => [e.tipo, e.cStat])).toEqual([["CANCELAMENTO", 501], ["ERRO_COMUNICACAO", null]]);

    // Passada a falha, cancela normalmente.
    modo("autorizar");
    expect((await cancelar("caixa", nota.id).expect(200)).body.situacao).toBe("CANCELADA");
  });

  test("cancelamento (e): caixa já entregue: cancela sem estorno e registra a ocorrência para a conferência", async () => {
    modo("autorizar");
    const pedido = await contaPaga();
    await fechar(pedido).expect(200);
    const nota = await notaDa(pedido);
    const pagamento = await prisma.pdvPagamento.findFirstOrThrow({ where: { pedidoId: pedido } });
    const caixa = await prisma.pdvCaixa.findUniqueOrThrow({ where: { id: pagamento.caixaId }, select: { status: true, entregueEm: true, entreguePorId: true } });
    // Simula a entrega só durante o caso (o caixa do turno de teste continua aberto para os casos seguintes).
    await prisma.pdvCaixa.update({ where: { id: pagamento.caixaId }, data: { status: "ENTREGUE", entregueEm: new Date(), entreguePorId: supervisor().supervisorId } });
    try {
      const r = await cancelar("caixa", nota.id).expect(200);
      expect(r.body).toEqual({ situacao: "CANCELADA", estornados: 0, caixaEntregue: true });
    } finally {
      await prisma.pdvCaixa.update({ where: { id: pagamento.caixaId }, data: { status: caixa.status, entregueEm: caixa.entregueEm, entreguePorId: caixa.entreguePorId } });
    }
    expect((await prisma.pdvPagamento.findUniqueOrThrow({ where: { id: pagamento.id } })).status).toBe("APROVADO");
    const ocorrencia = await prisma.fiscalOcorrencia.findFirstOrThrow({ where: { notaId: nota.id } });
    expect(ocorrencia).toMatchObject({ tipo: "CANCELAMENTO_COM_CAIXA_ENTREGUE", supervisorId: supervisor().supervisorId });
    expect(ocorrencia.detalhe).toMatchObject({ pagamentos: [expect.objectContaining({ pagamentoId: pagamento.id, valor: "30.00" })] });
    // Ocorrência só se inclui.
    await expect(prisma.fiscalOcorrencia.update({ where: { id: ocorrencia.id }, data: { motivo: "outro motivo" } })).rejects.toThrow();
    await expect(prisma.fiscalOcorrencia.delete({ where: { id: ocorrencia.id } })).rejects.toThrow();
  });

  test("A3 (d) no aparelho: a pessoa identificada lista os cupons, cancela com a senha de outra e registra a ocorrência", async () => {
    const terminal = (await como("gerente").post("/pdv/cadastros/terminais", { nome: "Tablet do cancelamento", tipo: "CAIXA" }).expect(201)).body.id;
    const codigo = (await como("gerente").post(`/pdv/cadastros/terminais/${terminal}/pareamento`).expect(201)).body.codigo;
    const token = (await aparelho.ap().post("/parear", { codigo }).expect(201)).body.token;
    const eu = () => aparelho.ap(token);
    const noAparelho = await notaNova();
    const vencida = await notaNova({ vencida: true });
    const pedir = (extra: object = {}) => ({ clientId: uid(), justificativa: JUSTIFICATIVA, autorizacao: supervisor(), ...extra });

    // Sem se identificar, nada.
    await eu().post(`/fiscal/notas/${noAparelho.nota.id}/cancelar`, pedir()).expect(428);
    await eu().post("/identificar", { operadorId: aparelho.operadorId, senha: aparelho.senha }).expect(200);
    expect((await eu().get("/pessoa").expect(200)).body.permissoes["pdv-fiscal"].approve).toBe(true);

    const { dataOperacional } = await prisma.pdvPedido.findUniqueOrThrow({ where: { id: noAparelho.pedido }, select: { dataOperacional: true } });
    const lista = await eu().get(`/turno/cupons?dia=${dataOperacional.toISOString().slice(0, 10)}`).expect(200);
    expect(lista.body.cupons.map((c: { id: string }) => c.id)).toContain(noAparelho.nota.id);
    await eu().get("/turno/cupons/pendencias").expect(200);
    await eu().get(`/turno/cupons/${noAparelho.nota.id}/danfe`).expect(200);
    expect((await eu().get("/supervisores").expect(200)).body.map((s: { id: string }) => s.id)).toContain(supervisor().supervisorId);

    // Quem opera não autoriza o próprio cancelamento.
    await eu().post(`/fiscal/notas/${noAparelho.nota.id}/cancelar`, pedir({ autorizacao: { supervisorId: aparelho.operadorId, pin: aparelho.senha } })).expect(403);
    expect((await eu().post(`/fiscal/notas/${noAparelho.nota.id}/cancelar`, pedir()).expect(200)).body.situacao).toBe("CANCELADA");
    const cancelada = await prisma.notaFiscal.findUniqueOrThrow({ where: { id: noAparelho.nota.id } });
    expect(cancelada).toMatchObject({ canceladaPorId: aparelho.operadorId, cancelamentoSupervisorId: supervisor().supervisorId });

    await eu().post(`/fiscal/notas/${vencida.nota.id}/ocorrencia`, { clientId: uid(), motivo: "Cliente pediu depois", autorizacao: supervisor() }).expect(201);
    // A substituição existe no aparelho e a regra é a mesma: sem tentativa anterior, o serviço recusa.
    expect((await eu().post(`/fiscal/notas/${vencida.nota.id}/cancelar-substituicao`, { autorizacao: supervisor() })).status).toBeOneOf([404, 409]);
    // O que não é da A3 (d) continua fora do aparelho: XML e o resto do fiscal.
    await eu().get(`/fiscal/notas/${vencida.nota.id}/xml`).expect(404);
    await eu().get("/turno/rastreabilidade?dia=2026-12-08").expect((r) => expect(r.status).toBeOneOf([403, 404]));
  });

  test("cancelamento (e): depois dos 30 min o PDV não cancela; registra a ocorrência para o contador", async () => {
    modo("autorizar");
    const pedido = await contaPaga();
    await fechar(pedido).expect(200);
    const nota = await notaDa(pedido);
    const ocorrencia = (extra: object = {}) => ({ clientId: uid(), motivo: "Cliente pediu o cancelamento no dia seguinte", autorizacao: supervisor(), ...extra });

    // Dentro do prazo, a ocorrência é recusada (o caminho é cancelar).
    await como("caixa").post(`/pdv/fiscal/notas/${nota.id}/ocorrencia`, ocorrencia()).expect(409);
    await prisma.notaFiscal.update({ where: { id: nota.id }, data: { prazoCancelamentoAte: new Date(Date.now() - 60_000) } });

    await cancelar("caixa", nota.id).expect(409);
    await como("leitor").post(`/pdv/fiscal/notas/${nota.id}/ocorrencia`, ocorrencia()).expect(403);
    await como("caixa").post(`/pdv/fiscal/notas/${nota.id}/ocorrencia`, ocorrencia({ motivo: "x" })).expect(400);
    const corpo = ocorrencia();
    const criada = await como("caixa").post(`/pdv/fiscal/notas/${nota.id}/ocorrencia`, corpo).expect(201);
    expect(criada.body).toMatchObject({ tipo: "CANCELAMENTO_FORA_DO_PRAZO" });
    expect((await como("caixa").post(`/pdv/fiscal/notas/${nota.id}/ocorrencia`, corpo).expect(201)).body.id).toBe(criada.body.id);
    expect(await prisma.fiscalOcorrencia.count({ where: { notaId: nota.id } })).toBe(1);
    expect(await prisma.pdvAuditoria.count({ where: { acao: "PDV_OCORRENCIA_FISCAL", entidadeId: criada.body.id } })).toBe(1);
    // Nada muda na nota nem na conta.
    expect((await prisma.notaFiscal.findUniqueOrThrow({ where: { id: nota.id } })).estado).toBe("AUTORIZADA");
    expect((await prisma.pdvPedido.findUniqueOrThrow({ where: { id: pedido } })).status).toBe("FECHADO");
    // A lista do caixa marca a linha: a tela não oferece registrar de novo.
    const { dataOperacional } = await prisma.pdvPedido.findUniqueOrThrow({ where: { id: pedido }, select: { dataOperacional: true } });
    const lista = await como("caixa").get(`/pdv/turno/cupons?dia=${dataOperacional.toISOString().slice(0, 10)}`).expect(200);
    expect(lista.body.cupons.find((c: { id: string }) => c.id === nota.id).ocorrenciaRegistrada).toBe(true);
  });

  /** Conta fechada com nota autorizada; com `naSefaz`, a SEFAZ já tem o cancelamento (e, com `evento`, o PDV recebeu o 135 e caiu). */
  async function notaNova(opcoes: { naSefaz?: boolean; evento?: boolean; vencida?: boolean } = {}) {
    modo("autorizar");
    const pedido = await contaPaga();
    await fechar(pedido).expect(200);
    const nota = await notaDa(pedido);
    if (opcoes.naSefaz) sefaz.canceladas.set(nota.chave, procCancelado(nota.chave, "Justificativa que foi a SEFAZ"));
    if (opcoes.evento) await prisma.notaFiscalEvento.create({ data: { notaId: nota.id, tipo: "CANCELAMENTO", cStat: 135, xMotivo: "Evento registrado" } });
    if (opcoes.vencida) await prisma.notaFiscal.update({ where: { id: nota.id }, data: { prazoCancelamentoAte: new Date(Date.now() - 60_000) } });
    return { pedido, nota };
  }

  async function confereCancelada(pedido: string, notaId: string) {
    const n = await prisma.notaFiscal.findUniqueOrThrow({ where: { id: notaId } });
    expect(n).toMatchObject({ estado: "CANCELADA", protocoloCancelamento: "135260099999999", xJust: "Justificativa que foi a SEFAZ" });
    expect((await prisma.pdvPedido.findUniqueOrThrow({ where: { id: pedido } })).status).toBe("CANCELADO");
    expect(await prisma.pdvPagamento.count({ where: { pedidoId: pedido, status: "APROVADO" } })).toBe(0);
    const ajuste = await prisma.pdvAjusteAuditoria.findFirstOrThrow({ where: { pedidoId: pedido, tipo: "CANCELAMENTO_NOTA" } });
    expect(ajuste.detalhe).toMatchObject({ notaId, reconciliado: true });
    return n;
  }

  test("cancelamento (e): a SEFAZ registrou e o PDV caiu antes de gravar: depois do prazo, a ocorrência conclui o cancelamento", async () => {
    const { pedido, nota } = await notaNova({ naSefaz: true, evento: true, vencida: true });
    const r = await como("caixa").post(`/pdv/fiscal/notas/${nota.id}/ocorrencia`, { clientId: uid(), motivo: "Cliente pediu o cancelamento", autorizacao: supervisor() }).expect(409);
    expect(r.body.message).toMatch(/A SEFAZ já tinha cancelado/);
    await confereCancelada(pedido, nota.id);
    // Nenhuma ocorrência "não cancelada" contradizendo o cancelamento.
    expect(await prisma.fiscalOcorrencia.count({ where: { notaId: nota.id } })).toBe(0);
  });

  test("cancelamento (e): a rotina em segundo plano conclui o cancelamento registrado e não gravado", async () => {
    const { pedido, nota } = await notaNova({ naSefaz: true, evento: true, vencida: true });
    await reconciliarCancelamentos();
    const n = await confereCancelada(pedido, nota.id);
    expect(n.cancelamentoSupervisorId).toBeNull();
    // Rodar de novo não faz nada.
    await reconciliarCancelamentos();
    expect(await prisma.pdvAjusteAuditoria.count({ where: { pedidoId: pedido, tipo: "CANCELAMENTO_NOTA" } })).toBe(1);
  });

  test("cancelamento (e): duplicidade (573) se resolve pela consulta; sem confirmação na consulta, 503 e nada muda", async () => {
    // A SEFAZ já tem o cancelamento (sem o 135 ter chegado ao PDV): o envio responde 573 e a consulta traz o registro.
    const a = await notaNova({ naSefaz: true });
    expect((await cancelar("caixa", a.nota.id).expect(200)).body).toMatchObject({ situacao: "CANCELADA", estornados: 1 });
    await confereCancelada(a.pedido, a.nota.id);

    // 573 e a consulta ainda sem o cancelamento: 503, a nota segue autorizada.
    const b = await notaNova({ naSefaz: true });
    usarTransporte(async (chamada) => (chamada.acao.endsWith("nfeConsultaNF")
      ? soap(`<retConsSitNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><tpAmb>2</tpAmb><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></retConsSitNFe>`)
      : sefaz(chamada)));
    try {
      await cancelar("caixa", b.nota.id).expect(503);
    } finally {
      usarTransporte(sefaz);
    }
    expect((await prisma.notaFiscal.findUniqueOrThrow({ where: { id: b.nota.id } })).estado).toBe("AUTORIZADA");
    // Com a consulta de volta, a nova tentativa conclui (mesmo depois do prazo, porque a SEFAZ já respondeu 573).
    await prisma.notaFiscal.update({ where: { id: b.nota.id }, data: { prazoCancelamentoAte: new Date(Date.now() - 60_000) } });
    expect((await cancelar("caixa", b.nota.id).expect(200)).body.situacao).toBe("CANCELADA");
    await confereCancelada(b.pedido, b.nota.id);
  });

  test("cancelamento (e): dois pedidos ao mesmo tempo: um cancela, o outro recebe 409, um só evento na SEFAZ", async () => {
    const { nota } = await notaNova();
    const respostas = await Promise.all([cancelar("caixa", nota.id), cancelar("caixa", nota.id)]);
    expect(respostas.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await prisma.notaFiscalEvento.count({ where: { notaId: nota.id, tipo: "CANCELAMENTO" } })).toBe(1);
  });

  test("cancelamento (e): clientId de outra ação ou de outra nota não passa por cancelamento feito", async () => {
    const a = await notaNova();
    const clientId = uid();
    await cancelar("caixa", a.nota.id, { clientId }).expect(200);
    const b = await notaNova();
    await cancelar("caixa", b.nota.id, { clientId }).expect(409);
    expect((await prisma.notaFiscal.findUniqueOrThrow({ where: { id: b.nota.id } })).estado).toBe("AUTORIZADA");
    const ocorrencia = { clientId: uid(), motivo: "Pedido depois do prazo", autorizacao: supervisor() };
    await prisma.notaFiscal.update({ where: { id: b.nota.id }, data: { prazoCancelamentoAte: new Date(Date.now() - 60_000) } });
    await como("caixa").post(`/pdv/fiscal/notas/${b.nota.id}/ocorrencia`, ocorrencia).expect(201);
    await como("caixa").post(`/pdv/fiscal/notas/${a.nota.id}/ocorrencia`, ocorrencia).expect(409);
  });

  test("cancelamento (e): a SEFAZ recusou por prazo (501) antes do nosso relógio: a ocorrência já vale", async () => {
    const { nota } = await notaNova();
    modo("rejeitar");
    await cancelar("caixa", nota.id).expect(409);
    modo("autorizar");
    // A tela deixa de oferecer o Cancelar para esta nota.
    const pedido = await prisma.pdvPedido.findUniqueOrThrow({ where: { id: nota.pedidoId }, select: { dataOperacional: true } });
    const lista = await como("caixa").get(`/pdv/turno/cupons?dia=${pedido.dataOperacional.toISOString().slice(0, 10)}`).expect(200);
    expect(lista.body.cupons.find((c: { id: string }) => c.id === nota.id).cancelavelAte).toBeNull();
    await como("caixa").post(`/pdv/fiscal/notas/${nota.id}/ocorrencia`, { clientId: uid(), motivo: "A SEFAZ recusou por prazo", autorizacao: supervisor() }).expect(201);
  });

  test("cancelamento (e): a justificativa com & e apóstrofo fica gravada como a pessoa escreveu", async () => {
    const { nota } = await notaNova();
    const justificativa = "Troca d'agua & prato servido errado";
    await cancelar("caixa", nota.id, { justificativa }).expect(200);
    const n = await prisma.notaFiscal.findUniqueOrThrow({ where: { id: nota.id } });
    expect(n.xJust).toBe(justificativaFiscal(justificativa));
    expect(n.xJust).not.toMatch(/&amp;|&#39;/);
  });

  test("cancelamento (e): a SEFAZ disse que registrou, mas a consulta não mostra: a ocorrência não é registrada", async () => {
    // O PDV recebeu o 135 e caiu; a SEFAZ (simulada) não tem o cancelamento na consulta.
    const { nota } = await notaNova({ evento: true, vencida: true });
    const r = await como("caixa").post(`/pdv/fiscal/notas/${nota.id}/ocorrencia`, { clientId: uid(), motivo: "Cliente pediu o cancelamento", autorizacao: supervisor() }).expect(409);
    expect(r.body.message).toMatch(/a consulta ainda não o mostra/);
    expect(await prisma.fiscalOcorrencia.count({ where: { notaId: nota.id } })).toBe(0);
    expect((await prisma.notaFiscal.findUniqueOrThrow({ where: { id: nota.id } })).estado).toBe("AUTORIZADA");
  });

  test("cancelamento (e): a consulta nunca confirma: a rotina desiste uma vez e entrega ao contador", async () => {
    const { nota } = await notaNova({ evento: true, vencida: true });
    // As tentativas já feitas (antigas, para não esperar a pausa entre consultas).
    for (let i = 0; i < TENTATIVAS_DA_RECONCILIACAO; i += 1) {
      await prisma.notaFiscalEvento.create({ data: { notaId: nota.id, tipo: "CONSULTA", cStat: 100, xMotivo: "Autorizado", em: new Date(Date.now() + 1000 + i) } });
    }
    const consultasAntes = await prisma.notaFiscalEvento.count({ where: { notaId: nota.id, tipo: "CONSULTA" } });
    await reconciliarCancelamentos(Date.now() + 7 * 60 * 60_000);
    await reconciliarCancelamentos(Date.now() + 14 * 60 * 60_000);
    const ocorrencias = await prisma.fiscalOcorrencia.findMany({ where: { notaId: nota.id } });
    expect(ocorrencias.map((o) => o.tipo)).toEqual(["CANCELAMENTO_NAO_CONFIRMADO"]);
    // Desistiu sem consultar de novo; a nota segue autorizada.
    expect(await prisma.notaFiscalEvento.count({ where: { notaId: nota.id, tipo: "CONSULTA" } })).toBe(consultasAntes);
    expect((await prisma.notaFiscal.findUniqueOrThrow({ where: { id: nota.id } })).estado).toBe("AUTORIZADA");
    const r = await como("caixa").post(`/pdv/fiscal/notas/${nota.id}/ocorrencia`, { clientId: uid(), motivo: "Cliente pediu o cancelamento", autorizacao: supervisor() }).expect(409);
    expect(r.body.message).toMatch(/já está nas ocorrências do contador/);
  });
}
