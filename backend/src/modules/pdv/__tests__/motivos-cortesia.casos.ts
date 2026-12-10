// Motivos padronizados, cortesia por item e produto esgotado. Roda DENTRO de pdv.integracao.test.ts, com o turno aberto.
import { randomUUID } from "node:crypto";

import { beforeAll, describe, expect, test } from "vitest";
import type { Test } from "supertest";

import { prisma } from "../../../config/database.js";
import { dadosDoTurno } from "../resumo.texto.js";

type Cliente = { get: (rota: string) => Test; post: (rota: string, corpo?: object) => Test; put: (rota: string, corpo: object) => Test };
type Como = (quem: "gerente" | "caixa" | "leitor" | "estoque" | null) => Cliente;
type Pedido = { id: string; itens: Array<{ id: string; produtoId: string; cortesia: boolean }>; totais: Record<string, string> };

const uid = () => randomUUID();

export function casosDeMotivosECortesia(como: Como, ids: Record<string, string>, supervisor: () => { supervisorId: string; pin: string }) {
  describe("motivos, cortesia e esgotado", () => {
    const c = () => como("caixa");
    const g = () => como("gerente");
    let sessao = "";
    let almoco = "";
    let doce = "";

    beforeAll(async () => {
      sessao = (await c().post("/pdv/sessoes", { terminalId: ids.terminal }).expect(201)).body.id;
      const produto = async (nome: string, precoBase: string) =>
        (await g().post("/pdv/cadastros/produtos", { nome: `${nome} ${uid().slice(0, 6)}`, categoriaId: ids.categoria, precoBase }).expect(201)).body.id as string;
      almoco = await produto("Almoço", "20.00");
      doce = await produto("Doce", "10.00");
    });

    const lancar = async (pedidoId: string, ...produtos: string[]) => (await c().post(`/pdv/pedidos/${pedidoId}/itens`, {
      itens: produtos.map((produtoId) => ({ clientId: uid(), produtoId, quantidade: "1" })),
    }).expect(201)).body as Pedido;
    const conta = async (...produtos: string[]) => {
      const aberta = (await c().post("/pdv/comandas", { clientId: uid(), pessoas: 1, sessaoId: sessao }).expect(201)).body;
      return lancar(aberta.pedidoId ?? aberta.id, ...produtos);
    };
    const itemDe = (p: Pedido, produtoId: string) => p.itens.find((i) => i.produtoId === produtoId)!;
    const cortesia = (itemId: string, extra: object = {}) =>
      c().post(`/pdv/itens/${itemId}/cortesia`, { clientId: uid(), cortesia: true, motivoId: "motivo_cort_aniversario", autorizacao: supervisor(), ...extra });

    test("a cortesia pede supervisor, sai da conta e o desconto vale só sobre o que sobrou", async () => {
      let pedido = await conta(almoco, doce);
      const item = itemDe(pedido, doce);
      await cortesia(item.id, { autorizacao: undefined }).expect(403);
      const antes = await dadosDoTurno((await prisma.pdvPedido.findUniqueOrThrow({ where: { id: pedido.id } })).turnoId);

      const chave = uid();
      pedido = (await cortesia(item.id, { clientId: chave }).expect(200)).body;
      expect(itemDe(pedido, doce).cortesia).toBe(true);
      expect(pedido.totais).toMatchObject({ subtotal: "30.00", desconto: "10.00", cortesia: "10.00", taxaServico: "2.00", total: "22.00" });
      await cortesia(item.id, { clientId: chave }).expect(200);
      await cortesia(item.id).expect(409);

      pedido = (await c().post(`/pdv/pedidos/${pedido.id}/desconto`, { clientId: uid(), tipo: "PERCENTUAL", valor: "10", motivoId: "motivo_desc_frequente", autorizacao: supervisor() }).expect(200)).body;
      expect(pedido.totais).toMatchObject({ desconto: "12.00", cortesia: "10.00", total: "20.00" });
      const ajuste = await prisma.pdvAjusteAuditoria.findFirstOrThrow({ where: { pedidoId: pedido.id, tipo: "DESCONTO" } });
      expect(ajuste).toMatchObject({ motivo: "Cliente frequente", motivoId: "motivo_desc_frequente" });
      expect(ajuste.valorDepois?.toFixed(2)).toBe("2.00");

      // O teto é o desconto aprovado (R$ 2,00), sem contar a cortesia: a conta cresce e ele não cresce junto.
      pedido = await lancar(pedido.id, almoco);
      expect(pedido.totais).toMatchObject({ subtotal: "50.00", desconto: "12.00", taxaServico: "4.00", total: "42.00" });

      await c().post(`/pdv/pedidos/${pedido.id}/pagamentos`, { clientId: uid(), forma: "DINHEIRO", valor: "42.00" }).expect(201);
      await c().post(`/pdv/pedidos/${pedido.id}/fechar`, { clientId: uid() }).expect(200);
      const gravados = await prisma.pdvItemPedido.findMany({ where: { pedidoId: pedido.id }, orderBy: { lancadoEm: "asc" } });
      expect(gravados.map((i) => [i.cortesia, i.descontoRateado.toFixed(2)])).toEqual(expect.arrayContaining([[true, "10.00"], [false, "1.00"]]));
      expect(gravados.reduce((s, i) => s + Number(i.descontoRateado), 0)).toBeCloseTo(12, 2);

      const depois = await dadosDoTurno((await prisma.pdvPedido.findUniqueOrThrow({ where: { id: pedido.id } })).turnoId);
      expect(depois.cortesias.qtd).toBe(antes.cortesias.qtd + 1);
      expect(depois.cortesias.valor.minus(antes.cortesias.valor).toFixed(2)).toBe("10.00");
      expect(depois.descontos.valor.minus(antes.descontos.valor).toFixed(2)).toBe("2.00");
    });

    test("voltar a cobrar não pede senha; a conta dividida fecha com a cortesia", async () => {
      let pedido = await conta(almoco, doce);
      const item = itemDe(pedido, doce);
      await cortesia(item.id).expect(200);
      const dividida = (await c().post(`/pdv/pedidos/${pedido.id}/dividir`, { clientId: uid(), pessoas: 2 }).expect(200)).body;
      const soma = dividida.divisao.partes.reduce((s: number, p: { total: string }) => s + Number(p.total), 0);
      expect(soma).toBeCloseTo(22, 2);
      await c().post(`/pdv/pedidos/${pedido.id}/divisao/desfazer`, { clientId: uid() }).expect(200);
      pedido = (await c().post(`/pdv/itens/${item.id}/cortesia`, { clientId: uid(), cortesia: false }).expect(200)).body;
      expect(pedido.totais).toMatchObject({ desconto: "0.00", cortesia: "0.00", total: "33.00" });
    });

    test("conta toda de cortesia fica em zero, sem taxa, e fecha sem pagamento", async () => {
      let pedido = await conta(doce);
      pedido = (await cortesia(itemDe(pedido, doce).id).expect(200)).body;
      expect(pedido.totais).toMatchObject({ taxaServico: "0.00", total: "0.00" });
      await c().post(`/pdv/pedidos/${pedido.id}/fechar`, { clientId: uid() }).expect(200);
    });

    test("o limite sem senha vale para a conta inteira, não item a item", async () => {
      const limite = (valor: number) => prisma.pdvConfiguracao.update({ where: { id: "unica" }, data: { descontoMaximoSemSupervisor: valor } });
      await limite(15);
      try {
        const pedido = await conta(doce, almoco);
        await cortesia(itemDe(pedido, doce).id, { autorizacao: undefined }).expect(200);
        // 10 de cortesia + 6 de desconto passam de 15, embora cada um sozinho não passe.
        await c().post(`/pdv/pedidos/${pedido.id}/desconto`, { clientId: uid(), tipo: "VALOR", valor: "6.00", motivoId: "motivo_desc_preco" }).expect(403);
        await c().post(`/pdv/pedidos/${pedido.id}/desconto`, { clientId: uid(), tipo: "VALOR", valor: "5.00", motivoId: "motivo_desc_preco" }).expect(200);
        await cortesia(itemDe(pedido, almoco).id, { autorizacao: undefined }).expect(403);
        await c().post(`/pdv/pedidos/${pedido.id}/cancelar`, { clientId: uid(), motivo: "fim do teste", autorizacao: supervisor() }).expect(200);
        await g().get(`/pdv/turno/rastreabilidade?turnoId=${ids.turno}&tipo=CORTESIA`).expect(200);
      } finally {
        await limite(0);
      }
    });

    test("cancelar com motivo padronizado guarda o nome e o complemento; sem motivo não passa", async () => {
      const pedido = await conta(almoco, doce);
      const cancelar = (itemId: string, extra: object) => c().post(`/pdv/itens/${itemId}/cancelar`, { clientId: uid(), autorizacao: supervisor(), ...extra });
      const item = itemDe(pedido, almoco);
      await cancelar(item.id, {}).expect(400);
      await cancelar(item.id, { motivoId: "motivo_cort_aniversario" }).expect(422);
      await cancelar(item.id, { motivoId: "motivo_canc_desistiu", motivo: "pediu outro prato" }).expect(200);
      expect(await prisma.pdvAjusteAuditoria.findFirstOrThrow({ where: { itemId: item.id, tipo: "CANCELAMENTO_ITEM" } }))
        .toMatchObject({ motivo: "Cliente desistiu: pediu outro prato", motivoId: "motivo_canc_desistiu" });
      await c().post(`/pdv/pedidos/${pedido.id}/cancelar`, { clientId: uid(), motivoId: "motivo_canc_errado", autorizacao: supervisor() }).expect(200);
    });

    test("quem cuida dos cadastros cria e desativa motivos; desativado sai da venda e não é mais aceito", async () => {
      const nome = `Motivo ${uid().slice(0, 8)}`;
      await como("leitor").post("/pdv/cadastros/motivos", { tipo: "CANCELAMENTO", nome }).expect(403);
      const criado = (await g().post("/pdv/cadastros/motivos", { tipo: "CANCELAMENTO", nome }).expect(201)).body;
      await g().post("/pdv/cadastros/motivos", { tipo: "CANCELAMENTO", nome }).expect(409);
      await g().put(`/pdv/cadastros/motivos/${criado.id}`, { tipo: "DESCONTO", nome }).expect(422);
      const naVenda = async () => (await c().get("/pdv/catalogo").expect(200)).body.motivos.map((m: { id: string }) => m.id);
      expect(await naVenda()).toContain(criado.id);
      await g().put(`/pdv/cadastros/motivos/${criado.id}`, { tipo: "CANCELAMENTO", nome, ativo: false }).expect(200);
      expect(await naVenda()).not.toContain(criado.id);
      const pedido = await conta(almoco);
      await c().post(`/pdv/itens/${itemDe(pedido, almoco).id}/cancelar`, { clientId: uid(), motivoId: criado.id, autorizacao: supervisor() }).expect(422);
      await c().post(`/pdv/pedidos/${pedido.id}/cancelar`, { clientId: uid(), motivo: "fim do teste", autorizacao: supervisor() }).expect(200);
    });

    test("produto esgotado continua no cardápio e não vende; quem só opera não marca", async () => {
      const marcar = (quem: "gerente" | "caixa", esgotado: boolean) => como(quem).post(`/pdv/produtos/${doce}/esgotado`, { esgotado });
      const noCardapio = async (quem: "gerente" | "caixa") => (await como(quem).get("/pdv/catalogo").expect(200)).body;
      const pedido = await conta(almoco);
      // O operador de teste tem os cadastros liberados pelo ERP: aqui ele fica só com a venda.
      const semCadastros = { pessoaId_chave: { pessoaId: "pdv-teste-caixa", chave: "pdv-cadastros" } };
      const antes = await prisma.pdvPessoaPermissao.findUnique({ where: semCadastros });
      const nada = { ver: false, criar: false, editar: false, excluir: false, aprovar: false, administrar: false };
      await prisma.pdvPessoaPermissao.upsert({ where: semCadastros, create: { pessoaId: "pdv-teste-caixa", chave: "pdv-cadastros", ...nada }, update: nada });
      await marcar("caixa", true).expect(403);
      expect((await noCardapio("caixa")).podeEsgotar).toBe(false);
      expect((await noCardapio("gerente")).podeEsgotar).toBe(true);
      await marcar("gerente", true).expect(200);
      expect((await noCardapio("caixa")).produtos.find((p: { id: string }) => p.id === doce)).toMatchObject({ esgotado: true });
      const recusa = await c().post(`/pdv/pedidos/${pedido.id}/itens`, { itens: [{ clientId: uid(), produtoId: doce, quantidade: "1" }] }).expect(409);
      expect(recusa.body.message).toMatch(/está esgotado/);
      await marcar("gerente", false).expect(200);
      await lancar(pedido.id, doce);
      await c().post(`/pdv/pedidos/${pedido.id}/cancelar`, { clientId: uid(), motivo: "fim do teste", autorizacao: supervisor() }).expect(200);
      if (antes) await prisma.pdvPessoaPermissao.update({ where: semCadastros, data: antes });
      else await prisma.pdvPessoaPermissao.delete({ where: semCadastros });
    });
  });
}
