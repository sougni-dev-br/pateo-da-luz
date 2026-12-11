// Correção do pagamento de conta já fechada. Roda DENTRO de pdv.integracao.test.ts, com o turno aberto. Dados fictícios.
import { randomUUID } from "node:crypto";

import { beforeAll, describe, expect, test } from "vitest";
import type { Test } from "supertest";

import { prisma } from "../../../config/database.js";
import { dadosDoTurno } from "../resumo.texto.js";

type Cliente = { get: (rota: string) => Test; post: (rota: string, corpo?: object) => Test; put: (rota: string, corpo: object) => Test };
type Como = (quem: "gerente" | "caixa" | "leitor" | "estoque" | null) => Cliente;
type Linha = { id: string; forma: string; valor: string; nsu: string | null; caixaAberto: boolean };

const uid = () => randomUUID();

export function casosDaCorrecaoDePagamento(como: Como, ids: Record<string, string>, supervisor: () => { supervisorId: string; pin: string }) {
  describe("correção do pagamento de conta fechada", () => {
    const c = () => como("caixa");
    let sessao = "";
    let produtoId = "";

    beforeAll(async () => {
      sessao = (await c().post("/pdv/sessoes", { terminalId: ids.terminal }).expect(201)).body.id;
      const g = como("gerente");
      produtoId = (await g.post("/pdv/cadastros/produtos", { nome: `Corrigir ${uid().slice(0, 6)}`, categoriaId: ids.categoria, precoBase: "40.00" }).expect(201)).body.id;
    });

    const aberta = async () => {
      const id = (await c().post("/pdv/comandas", { clientId: uid(), sessaoId: sessao }).expect(201)).body.id as string;
      await c().post(`/pdv/pedidos/${id}/itens`, { itens: [{ clientId: uid(), produtoId, quantidade: "1" }] }).expect(201);
      return id;
    };
    /** R$ 40,00 + 10% = R$ 44,00. */
    const fechada = async (pagamento: object = { forma: "DINHEIRO", valor: "50.00" }) => {
      const id = await aberta();
      await c().post(`/pdv/pedidos/${id}/pagamentos`, { clientId: uid(), ...pagamento }).expect(201);
      await c().post(`/pdv/pedidos/${id}/fechar`, { clientId: uid() }).expect(200);
      return id;
    };
    const aprovado = (pedidoId: string) => prisma.pdvPagamento.findFirstOrThrow({ where: { pedidoId, status: "APROVADO" } });
    const corrigir = (pagamentoId: string, extra: object = {}) =>
      c().post(`/pdv/turno/pagamentos/${pagamentoId}/corrigir`, { clientId: uid(), forma: "DEBITO", motivoId: "motivo_corr_forma", autorizacao: supervisor(), ...extra });
    const listar = async () => (await c().get("/pdv/turno/pagamentos").expect(200)).body as { contas: Array<{ pedidoId: string }>; motivos: Array<{ id: string }> };
    const daConta = async (pedidoId: string) => (await c().get(`/pdv/turno/pagamentos/${pedidoId}`).expect(200)).body.pagamentos as Linha[];

    test("dinheiro com troco vira débito: o total não muda e o dinheiro esperado cai o que foi vendido", async () => {
      const pedidoId = await fechada();
      const antigo = await aprovado(pedidoId);
      const { turnoId } = await prisma.pdvPedido.findUniqueOrThrow({ where: { id: pedidoId } });
      const antes = await dadosDoTurno(turnoId);
      const lista = await listar();
      expect(lista.contas.map((x) => x.pedidoId)).toContain(pedidoId);
      // A lista não diz a forma: somar o dinheiro antes da entrega furaria a contagem às cegas.
      expect(JSON.stringify(lista)).not.toContain("DINHEIRO");
      expect((await daConta(pedidoId)).find((p) => p.id === antigo.id)).toMatchObject({ forma: "DINHEIRO", valor: "44.00", caixaAberto: true });
      expect(lista.motivos.map((m) => m.id)).toContain("motivo_corr_forma");

      const chave = uid();
      expect((await corrigir(antigo.id, { clientId: chave, nsu: "123456" }).expect(200)).body).toEqual({ aplicada: true });
      expect((await corrigir(antigo.id, { clientId: chave, nsu: "123456" }).expect(200)).body).toEqual({ aplicada: true });

      const todos = await prisma.pdvPagamento.findMany({ where: { pedidoId }, orderBy: { lancadoEm: "asc" } });
      expect(todos.map((p) => [p.forma, p.status, p.valor.toFixed(2), p.trocoValor.toFixed(2)])).toEqual([
        ["DINHEIRO", "CANCELADO", "50.00", "0.00"],
        ["DEBITO", "APROVADO", "44.00", "0.00"],
      ]);
      expect(todos[1]).toMatchObject({ nsu: "123456", caixaId: antigo.caixaId });
      const pedido = await prisma.pdvPedido.findUniqueOrThrow({ where: { id: pedidoId } });
      expect([pedido.status, pedido.total.toFixed(2), pedido.trocoValor.toFixed(2)]).toEqual(["FECHADO", "44.00", "0.00"]);
      const ajuste = await prisma.pdvAjusteAuditoria.findFirstOrThrow({ where: { pedidoId, tipo: "CORRECAO_PAGAMENTO" } });
      expect(ajuste).toMatchObject({ motivo: "Forma escolhida errada", supervisorId: supervisor().supervisorId });
      const depois = await dadosDoTurno(turnoId);
      expect(depois.estornos.qtd).toBe(antes.estornos.qtd);
      expect(depois.correcoes.aplicadas).toBe(antes.correcoes.aplicadas + 1);
      const trilha = (await como("gerente").get(`/pdv/turno/rastreabilidade?turnoId=${turnoId}&tipo=CORRECAO_PAGAMENTO`).expect(200)).body;
      expect(JSON.stringify(trilha)).toContain("Dinheiro → Débito");
      expect((await daConta(pedidoId)).some((p) => p.id === antigo.id)).toBe(false);
    });

    test("pede supervisor, motivo e mudança de verdade", async () => {
      const antigo = await aprovado(await fechada({ forma: "CREDITO", valor: "44.00" }));
      await corrigir(antigo.id, { autorizacao: undefined }).expect(400);
      await corrigir(antigo.id, { motivoId: undefined }).expect(400);
      await corrigir(antigo.id, { forma: "CREDITO" }).expect(422);
      await corrigir(antigo.id, { forma: "OUTRO" }).expect(400);
      await corrigir(antigo.id, { forma: "DINHEIRO" }).expect(200);
      await corrigir(antigo.id).expect(409);
    });

    test("conta ainda aberta se resolve no estorno, não aqui", async () => {
      const pedidoId = await aberta();
      await c().post(`/pdv/pedidos/${pedidoId}/pagamentos`, { clientId: uid(), forma: "CREDITO", valor: "10.00" }).expect(201);
      const pagamento = await aprovado(pedidoId);
      await corrigir(pagamento.id).expect(409);
      expect((await listar()).contas.some((x) => x.pedidoId === pedidoId)).toBe(false);
      await c().get(`/pdv/turno/pagamentos/${pedidoId}`).expect(404);
    });

    test("na conta ainda dividida, corrigir o dinheiro com troco de uma parte paga", async () => {
      const pedidoId = await aberta();
      const dividida = (await c().post(`/pdv/pedidos/${pedidoId}/dividir`, { clientId: uid(), pessoas: 2 }).expect(200)).body;
      const parteId = dividida.divisao.partes[0].id as string;
      await c().post(`/pdv/pedidos/${pedidoId}/pagamentos`, { clientId: uid(), forma: "DINHEIRO", valor: "30.00", parteId }).expect(201);
      await c().post(`/pdv/pedidos/${pedidoId}/partes/${parteId}/fechar`, { clientId: uid() }).expect(200);
      const pagamento = await aprovado(pedidoId);
      await corrigir(pagamento.id).expect(200);
      const parte = await prisma.pdvParte.findUniqueOrThrow({ where: { id: parteId } });
      expect([(await aprovado(pedidoId)).valor.toFixed(2), parte.trocoValor.toFixed(2)]).toEqual(["22.00", "0.00"]);
    });

    test("o envio de outra ação não passa por correção feita", async () => {
      const antigo = await aprovado(await fechada({ forma: "CREDITO", valor: "44.00" }));
      const chave = uid();
      await corrigir(antigo.id, { clientId: chave }).expect(200);
      const outro = await aprovado(await fechada({ forma: "CREDITO", valor: "44.00" }));
      await corrigir(outro.id, { clientId: chave }).expect(409);
    });

    test("com o caixa entregue nada muda: o pedido fica anotado para quem confere", async () => {
      const pedidoId = await fechada({ forma: "CREDITO", valor: "44.00" });
      const antigo = await aprovado(pedidoId);
      await prisma.pdvCaixa.update({ where: { id: antigo.caixaId }, data: { status: "ENTREGUE", entregueEm: new Date(), entreguePorId: antigo.operadorId } });
      try {
        expect((await daConta(pedidoId)).find((p) => p.id === antigo.id)).toMatchObject({ caixaAberto: false });
        expect((await corrigir(antigo.id).expect(200)).body).toEqual({ aplicada: false });
        expect(await prisma.pdvPagamento.count({ where: { pedidoId } })).toBe(1);
        expect((await aprovado(pedidoId)).forma).toBe("CREDITO");
        const ajuste = await prisma.pdvAjusteAuditoria.findFirstOrThrow({ where: { pedidoId, tipo: "CORRECAO_PAGAMENTO" } });
        expect(ajuste.detalhe).toMatchObject({ aplicada: false });
      } finally {
        await prisma.pdvCaixa.update({ where: { id: antigo.caixaId }, data: { status: "ABERTO", entregueEm: null, entreguePorId: null } });
      }
    });
  });
}
