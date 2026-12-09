// Cancelamento da NFC-e de uma parte da conta dividida (docs/PDV_CANCELAMENTO_PARTE_PLANO.md, peças A e B).
// Rodam dentro de casosDeEmissao (mesma SEFAZ simulada, emissão ligada).
import { randomUUID } from "node:crypto";

import { expect, test } from "vitest";
import type { Test } from "supertest";

import { prisma } from "../../../config/database.js";
import { reconciliarCancelamentos } from "../../fiscal/emissao/cancelamento.service.js";
import type { criarSefazSimulada, ModoSimulado } from "../../fiscal/sefaz-simulada.js";

type Cliente = { get: (rota: string) => Test; post: (rota: string, corpo?: object) => Test };
type Contexto = {
  como: (quem: "gerente" | "caixa" | "leitor" | "estoque" | null) => Cliente;
  contaAberta: () => Promise<string>;
  modo: (m: ModoSimulado) => void;
  supervisor: () => { supervisorId: string; pin: string };
  sefaz: ReturnType<typeof criarSefazSimulada>;
};

const uid = () => randomUUID();
const JUSTIFICATIVA = "CPF informado errado no cupom";

export function casosDeCancelamentoDeParte(ctx: Contexto) {
  const { como, contaAberta, modo, supervisor, sefaz } = ctx;
  const cancelar = (notaId: string, extra: object = {}) =>
    como("caixa").post(`/pdv/fiscal/notas/${notaId}/cancelar`, { clientId: uid(), justificativa: JUSTIFICATIVA, autorizacao: supervisor(), ...extra });
  const pedidoNoBanco = (id: string) => prisma.pdvPedido.findUniqueOrThrow({ where: { id }, include: { comanda: true } });
  const parteNoBanco = (id: string) => prisma.pdvParte.findUniqueOrThrow({ where: { id } });
  const notasDaParte = (parteId: string) => prisma.notaFiscal.findMany({ where: { parteId }, orderBy: { createdAt: "asc" } });
  const aprovados = (pedidoId: string) => prisma.pdvPagamento.findMany({ where: { pedidoId, status: "APROVADO" } });

  const pagar = (pedido: string, parte: { id: string; total: string }) =>
    como("caixa").post(`/pdv/pedidos/${pedido}/pagamentos`, { clientId: uid(), forma: "DINHEIRO", valor: parte.total, parteId: parte.id }).expect(201);
  const fecharParte = (pedido: string, parteId: string) => como("caixa").post(`/pdv/pedidos/${pedido}/partes/${parteId}/fechar`, { clientId: uid() }).expect(200);

  /** Conta de um prato dividida em duas; `fechadas` partes pagas e com a nota autorizada. */
  async function dividida(fechadas: number) {
    modo("autorizar");
    const pedido = await contaAberta();
    const r = await como("caixa").post(`/pdv/pedidos/${pedido}/dividir`, { clientId: uid(), pessoas: 2 }).expect(200);
    const partes = r.body.divisao.partes as Array<{ id: string; total: string; ordem: number }>;
    for (const parte of partes.slice(0, fechadas)) {
      await pagar(pedido, parte);
      await fecharParte(pedido, parte.id);
    }
    const notas = [];
    for (const parte of partes.slice(0, fechadas)) notas.push((await notasDaParte(parte.id))[0]);
    return { pedido, partes, notas };
  }

  test("cancelamento de parte: a conta fechada reabre, os pagamentos ficam e a parte emite nota nova", async () => {
    const { pedido, partes, notas } = await dividida(2);
    expect((await pedidoNoBanco(pedido)).status).toBe("FECHADO");

    // Dentro do prazo o caminho é cancelar: a ocorrência (que sairia como "depois dos 30 minutos") é recusada.
    await como("caixa").post(`/pdv/fiscal/notas/${notas[0].id}/ocorrencia`, { clientId: uid(), motivo: "CPF errado", autorizacao: supervisor() }).expect(409);

    const clientId = uid();
    const r = await cancelar(notas[0].id, { clientId }).expect(200);
    expect(r.body).toEqual({ situacao: "CANCELADA", estornados: 0, caixaEntregue: false, parteReaberta: 1 });
    expect((await cancelar(notas[0].id, { clientId }).expect(200)).body).toEqual(r.body);

    const reaberto = await pedidoNoBanco(pedido);
    expect(reaberto).toMatchObject({ status: "DIVIDIDA", fechadoEm: null });
    expect(reaberto.comanda.status).toBe("ABERTA");
    expect(await parteNoBanco(partes[0].id)).toMatchObject({ status: "ABERTA", concluidaEm: null });
    expect(await parteNoBanco(partes[1].id)).toMatchObject({ status: "CONCLUIDA" });
    expect(await aprovados(pedido)).toHaveLength(2);
    expect((await prisma.notaFiscal.findUniqueOrThrow({ where: { id: notas[1].id } })).estado).toBe("AUTORIZADA");

    // Fecha de novo a mesma parte, já paga: nota nova e a conta fecha outra vez.
    await fecharParte(pedido, partes[0].id);
    const dela = await notasDaParte(partes[0].id);
    expect(dela.map((n) => n.estado)).toEqual(["CANCELADA", "AUTORIZADA"]);
    expect(dela[1].numero).not.toBe(dela[0].numero);
    expect((await pedidoNoBanco(pedido)).status).toBe("FECHADO");
    expect(await prisma.pdvEvento.count({ where: { pedidoId: pedido, tipo: "CONTA_FECHADA" } })).toBe(2);

    // O Caixa mostra o cupom cancelado e o novo.
    const { dataOperacional } = await pedidoNoBanco(pedido);
    const lista = await como("caixa").get(`/pdv/turno/cupons?dia=${dataOperacional.toISOString().slice(0, 10)}`).expect(200);
    const naLista = (lista.body.cupons as Array<{ id: string }>).map((c) => c.id);
    expect(naLista).toContain(dela[0].id);
    expect(naLista).toContain(dela[1].id);
  });

  test("cancelamento de parte: cancelando todas e estornando, a divisão se desfaz e a conta se cancela", async () => {
    const { pedido, partes, notas } = await dividida(2);
    const desfazer = () => como("caixa").post(`/pdv/pedidos/${pedido}/divisao/desfazer`, { clientId: uid() });
    const estornar = (pagamentoId: string) =>
      como("caixa").post(`/pdv/pagamentos/${pagamentoId}/estornar`, { clientId: uid(), motivo: "Mesa lançada errada", autorizacao: supervisor() });
    const pagamentoDa = async (parteId: string) => (await aprovados(pedido)).find((p) => p.parteId === parteId)!.id;
    await cancelar(notas[0].id).expect(200);
    // O pagamento da parte ainda fechada não se estorna antes de cancelar o cupom dela.
    await estornar(await pagamentoDa(partes[1].id)).expect(409);
    await estornar(await pagamentoDa(partes[0].id)).expect(200);
    // Ainda há uma parte fechada com nota viva.
    await desfazer().expect(409);
    await cancelar(notas[1].id).expect(200);
    // Com pagamento a divisão não se desfaz.
    await desfazer().expect(409);
    await estornar(await pagamentoDa(partes[1].id)).expect(200);

    await desfazer().expect(200);
    expect((await pedidoNoBanco(pedido)).status).toBe("ABERTO");
    await como("caixa").post(`/pdv/pedidos/${pedido}/cancelar`, { clientId: uid(), motivo: "Mesa lançada errada", autorizacao: supervisor() }).expect(200);
    expect((await pedidoNoBanco(pedido)).status).toBe("CANCELADO");
  });

  test("cancelamento de parte: com o turno encerrado o PDV não reabre; vale a ocorrência", async () => {
    const { pedido, partes, notas } = await dividida(1);
    const { turnoId } = await pedidoNoBanco(pedido);
    await prisma.turnoCaixa.update({ where: { id: turnoId }, data: { status: "FECHADO" } });
    try {
      const recusa = await cancelar(notas[0].id).expect(409);
      expect(recusa.body.message).toMatch(/turno/);
      await como("caixa").post(`/pdv/fiscal/notas/${notas[0].id}/ocorrencia`, { clientId: uid(), motivo: "CPF errado no cupom", autorizacao: supervisor() }).expect(201);
    } finally {
      await prisma.turnoCaixa.update({ where: { id: turnoId }, data: { status: "ABERTO" } });
    }
    expect(sefaz.canceladas.has(notas[0].chave)).toBe(false);
    expect(await parteNoBanco(partes[0].id)).toMatchObject({ status: "CONCLUIDA" });
  });

  test("cancelamento de parte: SEFAZ registrou e o PDV não gravou: a rotina reabre só a parte", async () => {
    const { pedido, partes, notas } = await dividida(1);
    sefaz.canceladas.set(notas[0].chave,
      `<procEventoNFe versao="1.00"><evento versao="1.00"><infEvento Id="ID110111${notas[0].chave}01"><chNFe>${notas[0].chave}</chNFe><tpEvento>110111</tpEvento>`
      + `<detEvento versao="1.00"><descEvento>Cancelamento</descEvento><nProt>135260000000001</nProt><xJust>${JUSTIFICATIVA}</xJust></detEvento></infEvento></evento>`
      + `<retEvento versao="1.00"><infEvento><tpAmb>2</tpAmb><cStat>135</cStat><xMotivo>Evento registrado e vinculado a NF-e</xMotivo><chNFe>${notas[0].chave}</chNFe>`
      + `<tpEvento>110111</tpEvento><dhRegEvento>2026-12-09T12:00:00-03:00</dhRegEvento><nProt>135260099999999</nProt></infEvento></retEvento></procEventoNFe>`);
    await prisma.notaFiscalEvento.create({ data: { notaId: notas[0].id, tipo: "CANCELAMENTO", cStat: 135, xMotivo: "Evento registrado" } });
    await reconciliarCancelamentos();
    expect((await prisma.notaFiscal.findUniqueOrThrow({ where: { id: notas[0].id } })).estado).toBe("CANCELADA");
    expect(await parteNoBanco(partes[0].id)).toMatchObject({ status: "ABERTA" });
    expect((await pedidoNoBanco(pedido)).status).toBe("DIVIDIDA");
    expect(await aprovados(pedido)).toHaveLength(1);
  });
}
