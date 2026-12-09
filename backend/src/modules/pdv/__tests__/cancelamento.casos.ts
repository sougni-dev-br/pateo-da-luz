// Casos da Fase 2 (e), cancelamento da NFC-e. Rodam dentro de casosDeEmissao (mesma SEFAZ simulada, emissão ligada).
import { randomUUID } from "node:crypto";

import { expect, test } from "vitest";
import type { Test } from "supertest";

import { prisma } from "../../../config/database.js";
import type { ModoSimulado } from "../../fiscal/sefaz-simulada.js";
import { esperadoDoCaixa } from "../caixa.service.js";

type Cliente = { get: (rota: string) => Test; post: (rota: string, corpo?: object) => Test };
type Contexto = {
  como: (quem: "gerente" | "caixa" | "leitor" | "estoque" | null) => Cliente;
  contaPaga: () => Promise<string>;
  fechar: (pedido: string) => Test;
  modo: (m: ModoSimulado) => void;
  supervisor: () => { supervisorId: string; pin: string };
};

const uid = () => randomUUID();
const JUSTIFICATIVA = "Cliente desistiu depois do fechamento";

export function casosDeCancelamento(ctx: Contexto) {
  const { como, contaPaga, fechar, modo, supervisor } = ctx;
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
  });
}
