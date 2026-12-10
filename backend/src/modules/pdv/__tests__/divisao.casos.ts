// Casos da conta dividida (docs/PDV_CONTA_DIVIDIDA_PLANO.md §8). Rodam DENTRO da suíte pdv.integracao.test.ts,
// depois dos casos de emissão (cadastros fiscais prontos, turno aberto). A SEFAZ é a simulada: nada sai da máquina.
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Test } from "supertest";

import { prisma } from "../../../config/database.js";
import { criarSefazSimulada, usarTransporte, type ModoSimulado } from "../../fiscal/sefaz-simulada.js";

type Cliente = { get: (rota: string) => Test; post: (rota: string, corpo?: object) => Test; put: (rota: string, corpo: object) => Test };
type Como = (quem: "gerente" | "caixa" | "leitor" | "estoque" | null) => Cliente;
type Parte = { id: string; ordem: number; status: string; total: string; taxaServico: string; situacao: { restante: string; troco: string }; consumidorFinal: string | null; nota: { estado: string; numero: number; chave: string } | null };

const uid = () => randomUUID();
/** CPF fictício com dígitos válidos (exemplo público de documentação). */
const CPF_FICTICIO = "529.982.247-25";
const centavos = (v: string) => Math.round(Number(v) * 100);

export function casosDaDivisao(como: Como, ids: Record<string, string>, supervisor: () => { supervisorId: string; pin: string }) {
  describe("conta dividida", () => {
    let modo: ModoSimulado = "autorizar";
    const sefaz = criarSefazSimulada(() => modo);
    beforeAll(() => usarTransporte(sefaz));
    afterAll(async () => {
      usarTransporte(null);
      await prisma.pdvConfiguracao.update({ where: { id: "unica" }, data: { emitirNfce: false } });
    });

    const c = () => como("caixa");
    const emissao = (ligar: boolean) => como("gerente").put("/pdv/fiscal/emissao", { emitirNfce: ligar }).expect(200);

    /** Conta com 2 pratos e 1 suco: R$ 59,50 de produtos + 10% de serviço = R$ 65,45. */
    async function contaAberta() {
      const sessao = (await c().post("/pdv/sessoes", { terminalId: ids.terminal }).expect(201)).body.id;
      const pedido = (await c().post("/pdv/comandas", { clientId: uid(), sessaoId: sessao }).expect(201)).body.id as string;
      await c().post(`/pdv/pedidos/${pedido}/itens`, {
        itens: [{ clientId: uid(), produtoId: ids.prato, quantidade: 2 }, { clientId: uid(), produtoId: ids.suco, quantidade: 1 }],
      }).expect(201);
      return pedido;
    }
    const dividir = (pedido: string, pessoas: number, clientId = uid()) => c().post(`/pdv/pedidos/${pedido}/dividir`, { clientId, pessoas });
    const pagar = (pedido: string, parteId: string, valor: string, forma = "DINHEIRO") =>
      c().post(`/pdv/pedidos/${pedido}/pagamentos`, { clientId: uid(), forma, valor, parteId });
    const fecharParte = (pedido: string, parteId: string) => c().post(`/pdv/pedidos/${pedido}/partes/${parteId}/fechar`, { clientId: uid() });
    const partesDe = (corpo: { divisao: { partes: Parte[] } }) => corpo.divisao.partes;

    test("divisão: abre sem pessoas, divide em 3 partes que somam a conta e congela a conta", async () => {
      const pedido = await contaAberta();
      await dividir(pedido, 1).expect(400);
      await dividir(pedido, 21).expect(400);
      const clientId = uid();
      const r = await dividir(pedido, 3, clientId).expect(200);
      expect(r.body).toMatchObject({ status: "DIVIDIDA", totais: { total: "65.45" }, divisao: { pessoas: 3, concluidas: 0 } });
      const partes = partesDe(r.body);
      expect(partes.map((p) => p.ordem)).toEqual([1, 2, 3]);
      expect(partes.reduce((s, p) => s + centavos(p.total), 0)).toBe(6545);
      for (const p of partes) expect(Math.abs(centavos(p.total) - 6545 / 3)).toBeLessThanOrEqual(2);
      expect(partes.reduce((s, p) => s + centavos(p.taxaServico), 0)).toBe(595);
      // Reenvio com o mesmo clientId: a mesma divisão, sem outra.
      await dividir(pedido, 3, clientId).expect(200);
      expect(await prisma.pdvDivisao.count({ where: { pedidoId: pedido } })).toBe(1);
      // Conta de balcão: vale 1 pessoa (informada); partes não são clientes.
      expect((await prisma.pdvComanda.findFirstOrThrow({ where: { pedidos: { some: { id: pedido } } } })).pessoas).toBe(1);

      // Conta congelada: nada de item novo, desconto, pagamento sem parte nem dividir de novo.
      await c().post(`/pdv/pedidos/${pedido}/itens`, { itens: [{ clientId: uid(), produtoId: ids.suco, quantidade: 1 }] }).expect(409);
      await c().post(`/pdv/pedidos/${pedido}/pagamentos`, { clientId: uid(), forma: "DINHEIRO", valor: "10.00" }).expect(409);
      await dividir(pedido, 2).expect(409);
      await c().post(`/pdv/pedidos/${pedido}/fechar`, { clientId: uid() }).expect(409);
      const mapa = await c().get("/pdv/mapa").expect(200);
      expect(mapa.body.avulsas.find((x: { pedidoId: string }) => x.pedidoId === pedido)).toMatchObject({ divisao: { partes: 3, concluidas: 0 } });

      // Desfazer: só sem pagamento.
      await pagar(pedido, partes[0].id, "5.00").expect(201);
      await c().post(`/pdv/pedidos/${pedido}/divisao/desfazer`, { clientId: uid() }).expect(409);
      const pg = (await prisma.pdvPagamento.findFirstOrThrow({ where: { pedidoId: pedido, status: "APROVADO" } })).id;
      await c().post(`/pdv/pagamentos/${pg}/estornar`, { clientId: uid(), motivo: "lançado na parte errada", autorizacao: supervisor() }).expect(200);
      const desfeita = await c().post(`/pdv/pedidos/${pedido}/divisao/desfazer`, { clientId: uid() }).expect(200);
      expect(desfeita.body).toMatchObject({ status: "ABERTO", divisao: null });
      expect(await prisma.pdvParte.count({ where: { pedidoId: pedido, status: "SUBSTITUIDA" } })).toBe(3);
      // Desfeita, pode dividir de novo: a numeração volta a 1 (as substituídas liberam a ordem).
      const outraVez = await dividir(pedido, 2).expect(200);
      expect(partesDe(outraVez.body).map((p) => p.ordem)).toEqual([1, 2]);
      await c().post(`/pdv/pedidos/${pedido}/divisao/desfazer`, { clientId: uid() }).expect(200);
      expect(await prisma.pdvParte.count({ where: { pedidoId: pedido, status: "SUBSTITUIDA" } })).toBe(5);
      // Desfeita, a conta volta a aceitar item e fecha inteira.
      await c().post(`/pdv/pedidos/${pedido}/itens`, { itens: [{ clientId: uid(), produtoId: ids.suco, quantidade: 1 }] }).expect(201);
      await c().post(`/pdv/pedidos/${pedido}/pagamentos`, { clientId: uid(), forma: "PIX_ESTATICO", valor: "75.90" }).expect(201);
      expect((await c().post(`/pdv/pedidos/${pedido}/fechar`, { clientId: uid() }).expect(200)).body.status).toBe("FECHADO");
    });

    test("divisão: conta com pagamento não divide", async () => {
      const pedido = await contaAberta();
      await c().post(`/pdv/pedidos/${pedido}/pagamentos`, { clientId: uid(), forma: "DINHEIRO", valor: "10.00" }).expect(201);
      await dividir(pedido, 2).expect(409);
    });

    test("divisão com NFC-e: cada parte paga, informa o CPF e tem a sua nota; a última fecha a conta", async () => {
      await emissao(true);
      modo = "autorizar";
      const pedido = await contaAberta();
      const partes = partesDe((await dividir(pedido, 3).expect(200)).body);
      const [p1, p2, p3] = partes;

      await c().post(`/pdv/pedidos/${pedido}/partes/${p1.id}/consumidor`, { clientId: uid(), documento: "123" }).expect(422);
      const comCpf = await c().post(`/pdv/pedidos/${pedido}/partes/${p1.id}/consumidor`, { clientId: uid(), documento: CPF_FICTICIO }).expect(200);
      expect(partesDe(comCpf.body)[0].consumidorFinal).toBe("25");
      expect(JSON.stringify(comCpf.body)).not.toContain("52998224725");

      await fecharParte(pedido, p1.id).expect(409); // sem pagamento
      const pago = await pagar(pedido, p1.id, "30.00").expect(201);
      expect(partesDe(pago.body)[0].situacao.restante).toBe("0.00");
      await pagar(pedido, p1.id, "1.00").expect(409); // parte já paga
      const fechada = await fecharParte(pedido, p1.id).expect(200);
      expect(fechada.body.status).toBe("DIVIDIDA");
      const f1 = partesDe(fechada.body)[0];
      expect(f1).toMatchObject({ status: "CONCLUIDA", nota: { estado: "AUTORIZADA" } });
      expect(f1.situacao.troco).toBe(((3000 - centavos(p1.total)) / 100).toFixed(2));
      // Reenvio do fechamento não emite outra nota.
      await fecharParte(pedido, p1.id).expect(200);
      expect(await prisma.notaFiscal.count({ where: { parteId: p1.id } })).toBe(1);

      // O cupom da parte: só os produtos dela (serviço fora da nota) e o CPF mascarado.
      const danfe = await c().get(`/pdv/pedidos/${pedido}/partes/${p1.id}/nota/danfe`).expect(200);
      expect(centavos(danfe.body.totais.total)).toBe(centavos(p1.total) - centavos(p1.taxaServico));
      expect(danfe.body.consumidor).toMatchObject({ tipo: "CPF", texto: "***.***.***-25" });
      expect(danfe.body.itens).toHaveLength(2);
      await c().get(`/pdv/pedidos/${pedido}/partes/${p2.id}/nota/danfe`).expect(409);

      // Parte fechada não aceita estorno nem CPF novo.
      const pg1 = (await prisma.pdvPagamento.findFirstOrThrow({ where: { parteId: p1.id } })).id;
      await c().post(`/pdv/pagamentos/${pg1}/estornar`, { clientId: uid(), motivo: "teste de parte fechada", autorizacao: supervisor() }).expect(409);
      await c().post(`/pdv/pedidos/${pedido}/partes/${p1.id}/consumidor`, { clientId: uid(), documento: null }).expect(409);

      await pagar(pedido, p2.id, p2.total, "DEBITO").expect(201);
      await fecharParte(pedido, p2.id).expect(200);
      await pagar(pedido, p3.id, p3.total, "PIX_ESTATICO").expect(201);
      const final = await fecharParte(pedido, p3.id).expect(200);
      expect(final.body).toMatchObject({ status: "FECHADO", divisao: { concluidas: 3 } });

      const notas = await prisma.notaFiscal.findMany({ where: { pedidoId: pedido }, orderBy: { numero: "asc" } });
      expect(notas.map((n) => n.estado)).toEqual(["AUTORIZADA", "AUTORIZADA", "AUTORIZADA"]);
      expect(new Set(notas.map((n) => n.numero)).size).toBe(3);
      // As três notas somam os produtos da conta (59,50); o serviço (5,95) fica fora delas.
      expect(notas.reduce((s, n) => s + centavos(n.valor.toFixed(2)), 0)).toBe(5950);
      const eventos = await prisma.pdvEvento.findMany({ where: { pedidoId: pedido, tipo: { in: ["CONTA_DIVIDIDA", "PARTE_FECHADA", "NOTA_AUTORIZADA", "CONTA_FECHADA"] } } });
      expect(eventos.map((e) => e.tipo).sort()).toEqual([
        "CONTA_DIVIDIDA", "CONTA_FECHADA", "NOTA_AUTORIZADA", "NOTA_AUTORIZADA", "NOTA_AUTORIZADA", "PARTE_FECHADA", "PARTE_FECHADA", "PARTE_FECHADA",
      ]);
      // O banco recusa mudar a parte depois de gravada.
      await expect(prisma.pdvParte.update({ where: { id: p1.id }, data: { total: "1.00" } })).rejects.toThrow();
      await expect(prisma.notaFiscal.update({ where: { id: notas[0].id }, data: { parteId: p2.id } })).rejects.toThrow();
    });

    test("divisão com NFC-e: nota da parte recusada espera, e o reenviar da parte mantém o número", async () => {
      await emissao(true);
      const pedido = await contaAberta();
      const [p1, p2] = partesDe((await dividir(pedido, 2).expect(200)).body);
      await pagar(pedido, p1.id, p1.total).expect(201);
      modo = "rejeitar";
      const recusada = partesDe((await fecharParte(pedido, p1.id).expect(200)).body)[0];
      expect(recusada).toMatchObject({ status: "AGUARDANDO_NOTA", nota: { estado: "REJEITADA" } });
      // Reenviar da conta inteira não vale para conta dividida.
      await c().post(`/pdv/pedidos/${pedido}/nota/reenviar`, {}).expect(409);
      await c().post(`/pdv/pedidos/${pedido}/partes/${p2.id}/nota/reenviar`, {}).expect(409);
      modo = "autorizar";
      const reenviada = partesDe((await c().post(`/pdv/pedidos/${pedido}/partes/${p1.id}/nota/reenviar`, {}).expect(200)).body)[0];
      expect(reenviada).toMatchObject({ status: "CONCLUIDA", nota: { estado: "AUTORIZADA", numero: recusada.nota!.numero } });
      await pagar(pedido, p2.id, p2.total).expect(201);
      expect((await fecharParte(pedido, p2.id).expect(200)).body.status).toBe("FECHADO");
    });

    test("Caixa › Cupons: as notas do dia, uma por conta ou parte, com CPF mascarado e reimpressão", async () => {
      const recusada = await prisma.notaFiscal.findFirstOrThrow({ where: { estado: "REJEITADA", parteId: { not: null } }, orderBy: { createdAt: "desc" }, include: { pedido: true } });
      const dia = recusada.pedido.dataOperacional.toISOString().slice(0, 10);
      await como("estoque").get(`/pdv/turno/cupons?dia=${dia}`).expect(403);
      await como("gerente").get("/pdv/turno/cupons?dia=2026-13-40").expect(400);
      const r = await como("gerente").get(`/pdv/turno/cupons?dia=${dia}`).expect(200);
      type Cupom = { id: string; serie: number; numero: number; estado: string; valor: string; parte: number | null; consumidor: { tipo: string; final: string } | null };
      const cupons = r.body.cupons as Cupom[];
      // A parte recusada e reenviada aparece uma vez só, com a nota autorizada.
      expect(cupons.filter((x) => x.serie === recusada.serie && x.numero === recusada.numero)).toMatchObject([{ estado: "AUTORIZADA", parte: 1 }]);
      expect(new Set(cupons.map((x) => `${x.serie}-${x.numero}`)).size).toBe(cupons.length);
      // Conta que já tinha nota autorizada e depois teve uma tentativa recusada: o cupom é a autorizada.
      const contasComAutorizada = await prisma.notaFiscal.findMany({ where: { estado: "AUTORIZADA", pedido: { dataOperacional: recusada.pedido.dataOperacional } }, select: { pedidoId: true, parteId: true }, distinct: ["pedidoId", "parteId"] });
      expect(autorizadasNaLista()).toBe(contasComAutorizada.length);
      expect(cupons.some((x) => x.consumidor?.tipo === "CPF" && x.consumidor.final === "25")).toBe(true);
      expect(JSON.stringify(r.body)).not.toContain("52998224725");
      function autorizadasNaLista() { return cupons.filter((x) => x.estado === "AUTORIZADA").length; }
      const autorizadas = cupons.filter((x) => x.estado === "AUTORIZADA");
      expect(r.body.totais.autorizadas).toBe(autorizadas.length);
      expect(centavos(r.body.totais.valorAutorizado)).toBe(autorizadas.reduce((s, x) => s + centavos(x.valor), 0));
      expect(r.body.limiteAtingido).toBe(false);
      // Dia sem venda: lista vazia.
      expect((await como("gerente").get("/pdv/turno/cupons?dia=2001-01-01").expect(200)).body).toMatchObject({ cupons: [], totais: { autorizadas: 0, valorAutorizado: "0.00" } });

      // Reimpressão: só nota autorizada.
      const danfe = await como("gerente").get(`/pdv/turno/cupons/${autorizadas[0].id}/danfe`).expect(200);
      expect(danfe.body.chave).toHaveLength(44);
      await como("gerente").get(`/pdv/turno/cupons/${recusada.id}/danfe`).expect(409);
      await como("gerente").get("/pdv/turno/cupons/naoexiste123/danfe").expect(404);
      await como("estoque").get(`/pdv/turno/cupons/${autorizadas[0].id}/danfe`).expect(403);
    });

    test("divisão: refazer o que falta pede supervisor e reparte só o restante", async () => {
      await emissao(false);
      const pedido = await contaAberta();
      const [p1, p2] = partesDe((await dividir(pedido, 3).expect(200)).body);
      await pagar(pedido, p1.id, p1.total).expect(201);
      const sem = await fecharParte(pedido, p1.id).expect(200);
      expect(partesDe(sem.body)[0]).toMatchObject({ status: "CONCLUIDA", nota: null });
      await pagar(pedido, p2.id, "1.00").expect(201);
      const corpo = (extra: object = {}) => ({ clientId: uid(), pessoas: 1, motivo: "um foi embora antes", autorizacao: supervisor(), ...extra });
      await c().post(`/pdv/pedidos/${pedido}/divisao/redividir`, { clientId: uid(), pessoas: 1, motivo: "sem pin" }).expect(400);
      // Parte aberta com pagamento: estorna antes.
      await c().post(`/pdv/pedidos/${pedido}/divisao/redividir`, corpo()).expect(409);
      const pg = (await prisma.pdvPagamento.findFirstOrThrow({ where: { parteId: p2.id, status: "APROVADO" } })).id;
      await c().post(`/pdv/pagamentos/${pg}/estornar`, { clientId: uid(), motivo: "vai pagar tudo junto", autorizacao: supervisor() }).expect(200);
      const refeita = await c().post(`/pdv/pedidos/${pedido}/divisao/redividir`, corpo()).expect(200);
      const partes = partesDe(refeita.body);
      expect(partes.map((p) => [p.ordem, p.status])).toEqual([[1, "CONCLUIDA"], [2, "ABERTA"]]);
      expect(centavos(partes[0].total) + centavos(partes[1].total)).toBe(6545);
      expect(await prisma.pdvDivisao.count({ where: { pedidoId: pedido } })).toBe(2);
      // Não dá para desfazer com parte fechada.
      await c().post(`/pdv/pedidos/${pedido}/divisao/desfazer`, { clientId: uid() }).expect(409);
      await pagar(pedido, partes[1].id, partes[1].total).expect(201);
      // Tudo pago, mas a conta dividida só fecha por parte: o fechamento da conta inteira recusa.
      await c().post(`/pdv/pedidos/${pedido}/fechar`, { clientId: uid() }).expect(409);
      expect(await prisma.pdvParte.count({ where: { pedidoId: pedido, status: "ABERTA" } })).toBe(1);
      expect((await fecharParte(pedido, partes[1].id).expect(200)).body.status).toBe("FECHADO");
      const refazer = await prisma.pdvEvento.findFirstOrThrow({ where: { pedidoId: pedido, tipo: "DIVISAO_REFEITA" } });
      expect(refazer.supervisorId).toBe(supervisor().supervisorId);
    });
  });
}
