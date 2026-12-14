// "Cancelar e refazer" a conta fechada (Entrega 2). Rodam dentro de casosDeEmissao (emissão ligada, SEFAZ simulada).
import { randomUUID } from "node:crypto";

import { expect, test } from "vitest";
import type { Test } from "supertest";

import { prisma } from "../../../config/database.js";
import type { ModoSimulado } from "../../fiscal/sefaz-simulada.js";

type Cliente = { get: (rota: string) => Test; post: (rota: string, corpo?: object) => Test };
type Contexto = {
  como: (quem: "gerente" | "caixa" | "leitor" | "estoque" | null) => Cliente;
  contaAberta: () => Promise<string>;
  fechar: (pedido: string) => Test;
  modo: (m: ModoSimulado) => void;
  supervisor: () => { supervisorId: string; pin: string };
  produtoId: () => string;
};
type Item = { id: string; descricao: string; cortesia: boolean; observacao: string | null; status: string; enviadoProducaoEm: string | null; posicao: number | null };

const uid = () => randomUUID();

export function casosDeRefazer(ctx: Contexto) {
  const { como, contaAberta, fechar, modo, supervisor } = ctx;
  const c = () => como("caixa");
  const ver = async (id: string) => (await c().get(`/pdv/pedidos/${id}`).expect(200)).body;
  const refazer = (pedidoId: string, clientId = uid()) => c().post(`/pdv/pedidos/${pedidoId}/refazer`, { clientId });
  const lancar = (pedidoId: string, extra: object = {}) =>
    c().post(`/pdv/pedidos/${pedidoId}/itens`, { itens: [{ clientId: uid(), produtoId: ctx.produtoId(), quantidade: "1", ...extra }] }).expect(201);
  const pagarEFechar = async (pedidoId: string) => {
    const { situacao } = await ver(pedidoId);
    await c().post(`/pdv/pedidos/${pedidoId}/pagamentos`, { clientId: uid(), forma: "DINHEIRO", valor: situacao.restante }).expect(201);
    await fechar(pedidoId).expect(200);
  };
  const cancelarCupom = async (pedidoId: string) => {
    const nota = await prisma.notaFiscal.findFirstOrThrow({ where: { pedidoId, estado: "AUTORIZADA" } });
    await c().post(`/pdv/fiscal/notas/${nota.id}/cancelar`, { clientId: uid(), justificativa: "Item lançado errado na conta", autorizacao: supervisor() }).expect(200);
    return nota;
  };
  const cupomDa = async (pedidoId: string, notaId: string) => {
    const { dataOperacional } = await prisma.pdvPedido.findUniqueOrThrow({ where: { id: pedidoId } });
    const lista = (await c().get(`/pdv/turno/cupons?dia=${dataOperacional.toISOString().slice(0, 10)}`).expect(200)).body;
    return lista.cupons.find((x: { id: string }) => x.id === notaId);
  };

  /** Conta com cortesia, desconto de 10% aprovado, observação e item já enviado para a produção; fechada e cancelada. */
  async function cancelada() {
    modo("autorizar");
    const id = await contaAberta();
    await lancar(id, { observacao: "sem cebola", posicao: 2 });
    const [primeiro, segundo] = (await ver(id)).itens as Item[];
    await c().post(`/pdv/pedidos/${id}/enviar`, { clientId: uid(), itemIds: [primeiro.id, segundo.id] }).expect(200);
    await c().post(`/pdv/itens/${segundo.id}/cortesia`, { clientId: uid(), cortesia: true, motivoId: "motivo_cort_aniversario", autorizacao: supervisor() }).expect(200);
    await c().post(`/pdv/pedidos/${id}/desconto`, { clientId: uid(), tipo: "PERCENTUAL", valor: "10", motivoId: "motivo_desc_frequente", autorizacao: supervisor() }).expect(200);
    await pagarEFechar(id);
    // Antes de cancelar o cupom não há o que refazer.
    await refazer(id).expect(409);
    const nota = await cancelarCupom(id);
    return { id, nota };
  }

  test("refazer: abre conta nova igual à cancelada, sem pagamento e sem mandar nada de novo à produção", async () => {
    const { id, nota } = await cancelada();
    const antiga = await ver(id);
    expect(await cupomDa(id, nota.id)).toMatchObject({ estado: "CANCELADA", podeRefazer: true, refeitaEm: null });
    await como("leitor").post(`/pdv/pedidos/${id}/refazer`, { clientId: uid() }).expect(403);

    const chave = uid();
    const nova = (await refazer(id, chave).expect(201)).body;
    expect(nova.id).not.toBe(id);
    expect(nova.status).toBe("ABERTO");
    expect(nova.comanda.id).not.toBe(antiga.comanda.id);
    expect(nova.totais).toEqual(antiga.totais);
    expect([nova.descontoTipo, nova.descontoInformado]).toEqual(["PERCENTUAL", "10.00"]);
    expect(nova.pagamentos).toEqual([]);
    const resumo = (i: Item) => [i.descricao, i.cortesia, i.observacao, i.status, i.enviadoProducaoEm, i.posicao];
    expect(antiga.itens.map((i: Item) => i.posicao)).toContain(2);
    expect(nova.itens.map(resumo)).toEqual(antiga.itens.map(resumo));
    expect(nova.refazDe).toEqual({ cupom: nota.numero });
    expect(await prisma.pdvImpressao.count({ where: { pedidoId: nova.id } })).toBe(0);

    // Reenvio devolve a mesma conta; outro pedido para a mesma conta cancelada é recusado.
    expect((await refazer(id, chave).expect(201)).body.id).toBe(nova.id);
    expect((await refazer(id).expect(409)).body.message).toMatch(/já foi refeita/);
    expect((await ver(id)).status).toBe("CANCELADO");
    expect(await cupomDa(id, nota.id)).toMatchObject({ podeRefazer: false, refeitaEm: { comanda: nova.comanda.numero } });

    const historico = async (pedidoId: string) => (await c().get(`/pdv/pedidos/${pedidoId}/historico`).expect(200)).body as Array<{ acao: string; detalhe: string }>;
    expect(JSON.stringify(await historico(id))).toContain("refez a conta");
    expect(JSON.stringify(await historico(nova.id))).toContain(`refaz o cupom ${nota.numero}`);

    // A conta nova fecha com a própria nota.
    await pagarEFechar(nova.id);
    const outra = await prisma.notaFiscal.findFirstOrThrow({ where: { pedidoId: nova.id, estado: "AUTORIZADA" } });
    expect(outra.numero).not.toBe(nota.numero);
    expect(outra.valor.toFixed(2)).toBe(nota.valor.toFixed(2));
  });

  test("refazer: item já enviado e cancelado na conta nova ainda avisa o ambiente que o preparou", async () => {
    modo("autorizar");
    const id = await contaAberta();
    const [item] = (await ver(id)).itens as Item[];
    await c().post(`/pdv/pedidos/${id}/enviar`, { clientId: uid(), itemIds: [item.id] }).expect(200);
    // A comanda que a cozinha recebeu: o produto do teste fiscal não tem ambiente, então é gravada direto.
    const ambiente = await prisma.pdvAmbienteProducao.create({ data: { nome: `Chapa ${uid().slice(0, 6)}` } });
    const comanda = await prisma.pdvImpressao.create({
      data: { chave: uid(), tipo: "PRODUCAO", status: "IMPRESSA", pedidoId: id, ambienteId: ambiente.id, itemIds: [item.id], texto: JSON.stringify({ itens: [{ id: item.id }] }) },
    });
    await pagarEFechar(id);
    await cancelarCupom(id);

    const nova = (await refazer(id).expect(201)).body;
    const [copia] = nova.itens as Item[];
    expect((await prisma.pdvImpressao.findUniqueOrThrow({ where: { id: comanda.id } })).itemIds).toEqual([copia.id]);
    await c().post(`/pdv/itens/${copia.id}/cancelar`, { clientId: uid(), motivoId: "motivo_canc_errado", autorizacao: supervisor() }).expect(200);
    const aviso = await prisma.pdvImpressao.findFirstOrThrow({ where: { pedidoId: nova.id, tipo: "CANCELAMENTO" } });
    expect(aviso.ambienteId).toBe(ambiente.id);
    await c().post(`/pdv/pedidos/${nova.id}/cancelar`, { clientId: uid(), motivoId: "motivo_canc_errado", autorizacao: supervisor() }).expect(200);
  });

  test("refazer: o desconto continua preso ao valor aprovado na conta original", async () => {
    const { id } = await cancelada();
    const aprovado = (await ver(id)).totais;
    const nova = (await refazer(id).expect(201)).body;
    await lancar(nova.id);
    const depois = (await ver(nova.id)).totais;
    expect(Number(depois.subtotal)).toBeGreaterThan(Number(aprovado.subtotal));
    expect(depois.desconto).toBe(aprovado.desconto);
    // Conta aberta não pode ficar para os outros casos.
    await c().post(`/pdv/pedidos/${nova.id}/cancelar`, { clientId: uid(), motivoId: "motivo_canc_desistiu", autorizacao: supervisor() }).expect(200);
    // Cancelada sem nota não se refaz.
    expect((await refazer(nova.id).expect(409)).body.message).toMatch(/cupom cancelado/);
  });

  test("refazer: com o caixa do pagamento já entregue, não refaz (o dinheiro entraria duas vezes)", async () => {
    modo("autorizar");
    const id = await contaAberta();
    await pagarEFechar(id);
    const pagamento = await prisma.pdvPagamento.findFirstOrThrow({ where: { pedidoId: id } });
    const caixa = await prisma.pdvCaixa.findUniqueOrThrow({ where: { id: pagamento.caixaId }, select: { status: true, entregueEm: true, entreguePorId: true } });
    await prisma.pdvCaixa.update({ where: { id: pagamento.caixaId }, data: { status: "ENTREGUE", entregueEm: new Date(), entreguePorId: supervisor().supervisorId } });
    try {
      const nota = await cancelarCupom(id);
      expect(await cupomDa(id, nota.id)).toMatchObject({ podeRefazer: false });
      expect((await refazer(id).expect(409)).body.message).toMatch(/caixa/);
    } finally {
      await prisma.pdvCaixa.update({ where: { id: pagamento.caixaId }, data: caixa });
    }
  });
}
