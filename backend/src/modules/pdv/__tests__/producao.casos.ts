// Comandas de produção (Cozinha, Bar…): rodam DENTRO da suíte pdv.integracao.test.ts, com o turno aberto.
// A impressora é trocada por uma de teste: nada sai pela rede.
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { Test } from "supertest";

import { prisma } from "../../../config/database.js";
import { usarImpressora, type Destino } from "../producao/impressora.js";
import { imprimirPendentes, imprimirUma } from "../producao/producao.service.js";

type Cliente = { get: (rota: string) => Test; post: (rota: string, corpo?: object) => Test; put: (rota: string, corpo: object) => Test };
type Como = (quem: "gerente" | "caixa" | "leitor" | "estoque" | null) => Cliente;

const uid = () => randomUUID();

export function casosDaProducao(como: Como, ids: Record<string, string>, supervisor: () => { supervisorId: string; pin: string }) {
  describe("comandas de produção", () => {
    const impressas: Array<{ destino: Destino; texto: string; bytes: Buffer }> = [];
    let falhar: string | null = null;
    beforeAll(() => usarImpressora(async (destino, bytes, texto) => {
      if (falhar) throw new Error(falhar);
      impressas.push({ destino, texto, bytes });
    }));
    afterAll(() => usarImpressora(null));

    const g = () => como("gerente");
    const c = () => como("caixa");
    const local: Record<string, string> = {};
    const fila = (pedidoId: string) => prisma.pdvImpressao.findMany({ where: { pedidoId }, orderBy: { createdAt: "asc" }, include: { ambiente: true } });
    /** O envio sai depois do commit, sem segurar a resposta: espera a fila assentar. */
    const assentar = (pedidoId: string) => vi.waitFor(async () => {
      expect((await fila(pedidoId)).every((i) => i.status !== "PENDENTE" && i.status !== "IMPRIMINDO")).toBe(true);
    }, { timeout: 5_000, interval: 50 });
    async function abrir(mesaId?: string) {
      const sessao = (await c().post("/pdv/sessoes", { terminalId: ids.terminal }).expect(201)).body.id;
      const corpo = (await c().post("/pdv/comandas", { clientId: uid(), pessoas: 2, sessaoId: sessao, ...(mesaId ? { mesaId } : {}) }).expect(201)).body;
      return { pedido: corpo.id as string, comanda: corpo.comanda.id as string, numero: corpo.comanda.numero as number };
    }
    async function contaAberta() {
      return (await abrir()).pedido;
    }

    test("produção: ambiente com IP da rede local; produto com produção pede o ambiente", async () => {
      await g().post("/pdv/cadastros/ambientes", { nome: "Cozinha", impressoraHost: "8.8.8.8" }).expect(422);
      await g().post("/pdv/cadastros/ambientes", { nome: "Cozinha", impressoraHost: "cozinha.local" }).expect(422);
      await como("leitor").post("/pdv/cadastros/ambientes", { nome: "Cozinha" }).expect(403);
      const cozinha = await g().post("/pdv/cadastros/ambientes", { nome: "Cozinha", impressoraHost: "127.0.0.1", impressoraPorta: 9100 }).expect(201);
      await g().post("/pdv/cadastros/ambientes", { nome: "Cozinha" }).expect(409);
      // Bar sem impressora ainda: a comanda fica na fila como "sem impressora".
      const bar = await g().post("/pdv/cadastros/ambientes", { nome: "Bar" }).expect(201);
      local.cozinha = cozinha.body.id;
      local.bar = bar.body.id;

      await g().post("/pdv/cadastros/produtos", { nome: "Risoto", categoriaId: ids.categoria, precoBase: "48.00", producaoAtiva: true }).expect(400);
      local.risoto = (await g().post("/pdv/cadastros/produtos", {
        nome: "Risoto de cogumelos", categoriaId: ids.categoria, precoBase: "48.00", producaoAtiva: true, ambienteProducaoId: local.cozinha,
      }).expect(201)).body.id;
      local.caipirinha = (await g().post("/pdv/cadastros/produtos", {
        nome: "Caipirinha", categoriaId: ids.categoria, precoBase: "22.00", producaoAtiva: true, ambienteProducaoId: local.bar,
      }).expect(201)).body.id;
      local.cogumelo = (await g().post("/pdv/cadastros/modificadores", { produtoId: local.risoto, descricao: "Cogumelo extra", precoAdicional: "6.00" }).expect(201)).body.id;

      const cadastros = (await g().get("/pdv/cadastros").expect(200)).body;
      expect(cadastros.ambientes.map((a: { nome: string }) => a.nome)).toEqual(expect.arrayContaining(["Bar", "Cozinha"]));
      expect(cadastros.produtos.find((p: { id: string }) => p.id === local.risoto)).toMatchObject({ producaoAtiva: true, ambienteProducaoId: local.cozinha });
    });

    test("produção: lançar é enviar; sai uma comanda por ambiente, e repetir o envio não duplica", async () => {
      const pedido = await contaAberta();
      local.pedido = pedido;
      const itens = [
        { clientId: uid(), produtoId: local.risoto, quantidade: 2, modificadorIds: [local.cogumelo], observacao: "sem queijo" },
        { clientId: uid(), produtoId: local.caipirinha, quantidade: 1 },
        { clientId: uid(), produtoId: ids.suco, quantidade: 1 },
      ];
      const antes = impressas.length;
      const lancado = (await c().post(`/pdv/pedidos/${pedido}/itens`, { itens }).expect(201)).body;
      await assentar(pedido);

      const porDescricao = (d: string) => lancado.itens.find((i: { descricao: string }) => i.descricao === d);
      expect(porDescricao("Risoto de cogumelos").enviadoProducaoEm).not.toBeNull();
      expect(porDescricao("Caipirinha").enviadoProducaoEm).not.toBeNull();
      // Sem produção: continua "não enviado".
      expect(porDescricao("Suco natural").enviadoProducaoEm).toBeNull();

      const comandas = await fila(pedido);
      expect(comandas.map((i) => [i.ambiente.nome, i.tipo, i.status]).sort()).toEqual([["Bar", "PRODUCAO", "SEM_IMPRESSORA"], ["Cozinha", "PRODUCAO", "IMPRESSA"]]);
      expect(impressas.length).toBe(antes + 1);
      const saida = impressas.at(-1)!;
      expect(saida.destino).toEqual({ host: "127.0.0.1", porta: 9100 });
      expect(saida.texto).toContain("COZINHA");
      expect(saida.texto).toMatch(/BALCAO \d+/);
      expect(saida.texto).toContain("2 x Risoto de cogumelos");
      expect(saida.texto).toContain("+ Cogumelo extra");
      expect(saida.texto).toContain("Obs: sem queijo");
      expect(saida.texto).not.toContain("Suco");
      // ESC/POS: inicializa, sem acento, corta o papel.
      expect([...saida.bytes.subarray(0, 2)]).toEqual([0x1b, 0x40]);
      expect([...saida.bytes.subarray(-4)]).toEqual([0x1d, 0x56, 0x42, 0]);

      // Rede caiu na volta: o mesmo envio de novo não gera outra comanda.
      await c().post(`/pdv/pedidos/${pedido}/itens`, { itens }).expect(201);
      await assentar(pedido);
      expect(await prisma.pdvImpressao.count({ where: { pedidoId: pedido } })).toBe(2);

      // A conta mostra a do Bar, que não saiu.
      const conta = (await c().get(`/pdv/pedidos/${pedido}`).expect(200)).body;
      expect(conta.impressoesPendentes).toEqual([expect.objectContaining({ ambiente: "Bar", tipo: "PRODUCAO", status: "SEM_IMPRESSORA" })]);
    });

    test("posição na mesa: vai no item e na comanda de produção; transferir para outra conta apaga", async () => {
      const pedido = await contaAberta();
      for (const posicao of [0, 100, 1.5, "2"]) {
        await c().post(`/pdv/pedidos/${pedido}/itens`, { itens: [{ clientId: uid(), produtoId: local.risoto, quantidade: 1, posicao }] }).expect(400);
      }
      const lancado = (await c().post(`/pdv/pedidos/${pedido}/itens`, { itens: [
        { clientId: uid(), produtoId: local.risoto, quantidade: 1, posicao: 1 },
        { clientId: uid(), produtoId: local.risoto, quantidade: 1, posicao: 3, observacao: "sem queijo" },
        { clientId: uid(), produtoId: ids.suco, quantidade: 1 },
      ] }).expect(201)).body;
      await assentar(pedido);
      expect(lancado.itens.map((i: { posicao: number | null }) => i.posicao)).toEqual([1, 3, null]);
      const saida = impressas.at(-1)!.texto;
      expect(saida).toContain("Posição 1");
      expect(saida).toContain("Posição 3");

      const destino = await contaAberta();
      const { comanda } = (await c().get(`/pdv/pedidos/${destino}`).expect(200)).body;
      await c().post(`/pdv/itens/${lancado.itens[1].id}/transferir`, { clientId: uid(), comandaDestinoId: comanda.id, motivo: "mudou de lugar" }).expect(200);
      await assentar(destino);
      const movido = await prisma.pdvItemPedido.findUniqueOrThrow({ where: { id: lancado.itens[1].id }, select: { pedidoId: true, posicao: true } });
      expect(movido).toEqual({ pedidoId: destino, posicao: null });
      expect(impressas.at(-1)!.texto).not.toContain("Posição");

      // Juntar contas também apaga: as posições de uma mesa não valem na outra.
      const daOrigem = (await c().get(`/pdv/pedidos/${pedido}`).expect(200)).body;
      await c().post(`/pdv/comandas/${comanda.id}/juntar`, { clientId: uid(), origemId: daOrigem.comanda.id, motivo: "sentaram juntos" }).expect(200);
      await assentar(destino);
      expect(await prisma.pdvItemPedido.count({ where: { pedidoId: destino, posicao: { not: null } } })).toBe(0);
    });

    test("produção: cancelar item já enviado vira perda e sai a comanda de cancelamento; item sem produção não imprime", async () => {
      const pedido = local.pedido;
      const conta = (await c().get(`/pdv/pedidos/${pedido}`).expect(200)).body;
      const risoto = conta.itens.find((i: { descricao: string }) => i.descricao === "Risoto de cogumelos");
      const suco = conta.itens.find((i: { descricao: string }) => i.descricao === "Suco natural");
      const antes = impressas.length;
      await c().post(`/pdv/itens/${risoto.id}/cancelar`, { clientId: uid(), motivo: "cliente desistiu", autorizacao: supervisor() }).expect(200);
      await c().post(`/pdv/itens/${suco.id}/cancelar`, { clientId: uid(), motivo: "lançado errado", autorizacao: supervisor() }).expect(200);
      await assentar(pedido);

      expect(impressas.length).toBe(antes + 1);
      const saida = impressas.at(-1)!.texto;
      expect(saida).toContain("*** CANCELAMENTO ***");
      expect(saida).toContain("2 x Risoto de cogumelos");
      expect(saida).toContain("Motivo: cliente desistiu");
      const itens = await prisma.pdvItemPedido.findMany({ where: { pedidoId: pedido }, select: { descricaoVendida: true, status: true } });
      expect(itens).toEqual(expect.arrayContaining([
        { descricaoVendida: "Risoto de cogumelos", status: "PERDA" }, { descricaoVendida: "Suco natural", status: "CANCELADO" },
      ]));
    });

    test("produção: impressora sem resposta → falhou; a rotina tenta de novo; reimprimir sai como 2ª via", async () => {
      const pedido = await contaAberta();
      falhar = "a impressora não respondeu";
      await c().post(`/pdv/pedidos/${pedido}/itens`, { itens: [{ clientId: uid(), produtoId: local.risoto, quantidade: 1 }] }).expect(201);
      await assentar(pedido);
      const [falhou] = await fila(pedido);
      expect(falhou).toMatchObject({ status: "FALHOU", ultimoErro: "a impressora não respondeu", tentativas: 1 });
      expect((await c().get(`/pdv/pedidos/${pedido}`).expect(200)).body.impressoesPendentes).toEqual([
        expect.objectContaining({ id: falhou.id, ambiente: "Cozinha", status: "FALHOU", ultimoErro: "a impressora não respondeu" }),
      ]);

      // A rotina não tenta de novo antes da espera; depois, sim.
      const noMapa = (await c().get("/pdv/mapa").expect(200)).body;
      expect(noMapa.avulsas.find((x: { pedidoId: string }) => x.pedidoId === pedido)).toMatchObject({ producaoParada: true });
      falhar = null;
      await imprimirPendentes(Date.now());
      expect((await prisma.pdvImpressao.findUniqueOrThrow({ where: { id: falhou.id } })).status).toBe("FALHOU");
      await imprimirPendentes(Date.now() + 60_000);
      expect((await prisma.pdvImpressao.findUniqueOrThrow({ where: { id: falhou.id } })).status).toBe("IMPRESSA");
      expect((await c().get(`/pdv/pedidos/${pedido}`).expect(200)).body.impressoesPendentes).toEqual([]);

      const segunda = await c().post(`/pdv/impressoes/${falhou.id}/reimprimir`).expect(200);
      expect(segunda.body).toMatchObject({ resultado: "IMPRESSA", status: "IMPRESSA" });
      expect(impressas.at(-1)!.texto.startsWith("** 2a VIA **")).toBe(true);

      // Sem impressora no ambiente, reimprimir explica.
      const doBar = (await fila(local.pedido)).find((i) => i.ambiente.nome === "Bar")!;
      const semImpressora = await c().post(`/pdv/impressoes/${doBar.id}/reimprimir`).expect(409);
      expect(semImpressora.body.message).toContain("Bar");
      // Cadastrou o IP: reimprimir manda a comanda que estava esperando.
      await g().put(`/pdv/cadastros/ambientes/${local.bar}`, { nome: "Bar", impressoraHost: "192.168.0.51" }).expect(200);
      const agora = await c().post(`/pdv/impressoes/${doBar.id}/reimprimir`).expect(200);
      expect(agora.body).toMatchObject({ resultado: "IMPRESSA" });
      expect(impressas.at(-1)!.destino).toEqual({ host: "192.168.0.51", porta: 9100 });
      expect(impressas.at(-1)!.texto.startsWith("** 2a VIA **")).toBe(false);
    });

    test("produção: cancelar a conta inteira manda o cancelamento a cada ambiente com item enviado", async () => {
      const pedido = await contaAberta();
      await c().post(`/pdv/pedidos/${pedido}/itens`, { itens: [
        { clientId: uid(), produtoId: local.risoto, quantidade: 1 }, { clientId: uid(), produtoId: local.caipirinha, quantidade: 3 },
      ] }).expect(201);
      await assentar(pedido);
      await c().post(`/pdv/pedidos/${pedido}/cancelar`, { clientId: uid(), motivo: "mesa foi embora", autorizacao: supervisor() }).expect(200);
      await assentar(pedido);
      const cancelamentos = (await fila(pedido)).filter((i) => i.tipo === "CANCELAMENTO");
      expect(cancelamentos.map((i) => [i.ambiente.nome, i.status]).sort()).toEqual([["Bar", "IMPRESSA"], ["Cozinha", "IMPRESSA"]]);
      expect(impressas.at(-1)!.texto).toContain("Motivo: mesa foi embora");
    });

    test("produção: cancelar item cuja comanda não saiu tira o item dela (não é perda nem gera cancelamento)", async () => {
      const pedido = await contaAberta();
      falhar = "a impressora não respondeu";
      const lancado = (await c().post(`/pdv/pedidos/${pedido}/itens`, { itens: [
        { clientId: uid(), produtoId: local.risoto, quantidade: 1 }, { clientId: uid(), produtoId: local.risoto, quantidade: 2, observacao: "bem passado" },
      ] }).expect(201)).body;
      await assentar(pedido);
      const [comanda] = await fila(pedido);
      expect(comanda).toMatchObject({ status: "FALHOU" });
      const [primeiro, segundo] = lancado.itens;

      await c().post(`/pdv/itens/${primeiro.id}/cancelar`, { clientId: uid(), motivo: "lançado errado", autorizacao: supervisor() }).expect(200);
      let depois = await fila(pedido);
      expect(depois).toHaveLength(1);
      expect(depois[0].itemIds).toEqual([segundo.id]);
      expect(await prisma.pdvItemPedido.findUniqueOrThrow({ where: { id: primeiro.id }, select: { status: true } })).toEqual({ status: "CANCELADO" });

      // A térmica voltou: sai só o que ficou na conta.
      falhar = null;
      await imprimirPendentes(Date.now() + 60_000);
      expect(impressas.at(-1)!.texto).toContain("2 x Risoto de cogumelos");
      expect(impressas.at(-1)!.texto).not.toContain("1 x Risoto");

      // Agora saiu: cancelar o restante é perda, com comanda de cancelamento.
      await c().post(`/pdv/itens/${segundo.id}/cancelar`, { clientId: uid(), motivo: "cliente desistiu", autorizacao: supervisor() }).expect(200);
      await assentar(pedido);
      depois = await fila(pedido);
      expect(depois.map((i) => [i.tipo, i.status])).toEqual([["PRODUCAO", "IMPRESSA"], ["CANCELAMENTO", "IMPRESSA"]]);
      expect(await prisma.pdvItemPedido.findUniqueOrThrow({ where: { id: segundo.id }, select: { status: true } })).toEqual({ status: "PERDA" });
    });

    test("produção: comanda inteira cancelada antes de sair é descartada e some da conta", async () => {
      const pedido = await contaAberta();
      falhar = "a impressora não respondeu";
      await c().post(`/pdv/pedidos/${pedido}/itens`, { itens: [{ clientId: uid(), produtoId: local.risoto, quantidade: 1 }] }).expect(201);
      await assentar(pedido);
      falhar = null;
      await c().post(`/pdv/pedidos/${pedido}/cancelar`, { clientId: uid(), motivo: "mesa foi embora", autorizacao: supervisor() }).expect(200);
      expect((await fila(pedido)).map((i) => [i.tipo, i.status])).toEqual([["PRODUCAO", "DESCARTADA"]]);
      expect((await c().get(`/pdv/pedidos/${pedido}`).expect(200)).body.impressoesPendentes).toEqual([]);
      expect(await prisma.pdvItemPedido.findFirstOrThrow({ where: { pedidoId: pedido }, select: { status: true } })).toEqual({ status: "CANCELADO" });
    });

    test("produção: duas tentativas ao mesmo tempo imprimem uma vez só", async () => {
      const pedido = await contaAberta();
      falhar = "a impressora não respondeu";
      await c().post(`/pdv/pedidos/${pedido}/itens`, { itens: [{ clientId: uid(), produtoId: local.risoto, quantidade: 1 }] }).expect(201);
      await assentar(pedido);
      falhar = null;
      const [comanda] = await fila(pedido);
      const antes = impressas.length;
      const resultados = await Promise.all([imprimirUma(comanda.id), imprimirUma(comanda.id), imprimirUma(comanda.id)]);
      expect(resultados.filter((r) => r === "IMPRESSA")).toHaveLength(1);
      expect(impressas.length).toBe(antes + 1);
    });

    test("produção: o cancelamento espera a comanda de produção que está saindo; envio interrompido volta à fila", async () => {
      const pedido = await contaAberta();
      falhar = "a impressora não respondeu";
      const item = (await c().post(`/pdv/pedidos/${pedido}/itens`, { itens: [{ clientId: uid(), produtoId: local.risoto, quantidade: 1 }] }).expect(201)).body.itens[0];
      await assentar(pedido);
      falhar = null;
      // Simula o envio da produção em andamento (outro processo pegou a comanda).
      const [producao] = await fila(pedido);
      await prisma.pdvImpressao.update({ where: { id: producao.id }, data: { status: "IMPRIMINDO" } });
      await c().post(`/pdv/itens/${item.id}/cancelar`, { clientId: uid(), motivo: "cliente desistiu", autorizacao: supervisor() }).expect(200);
      const cancelamento = (await fila(pedido)).find((i) => i.tipo === "CANCELAMENTO")!;
      expect(await imprimirUma(cancelamento.id)).toBe("IGNORADA");
      await c().post(`/pdv/impressoes/${producao.id}/reimprimir`).expect(409);

      // O processo caiu: a rotina devolve a produção à fila e imprime produção antes do cancelamento.
      const antes = impressas.length;
      await imprimirPendentes(Date.now() + 60_000);
      await imprimirPendentes(Date.now() + 120_000);
      const saidas = impressas.slice(antes).map((s) => s.texto);
      expect(saidas).toHaveLength(2);
      expect(saidas[0]).not.toContain("CANCELAMENTO");
      expect(saidas[1]).toContain("*** CANCELAMENTO ***");
    });

    test("produção: IP fora do formato canônico, porta que não é de térmica e desativar ambiente em uso são recusados", async () => {
      await g().post("/pdv/cadastros/ambientes", { nome: "Pizzaria", impressoraHost: "010.1.2.3" }).expect(422);
      await g().post("/pdv/cadastros/ambientes", { nome: "Pizzaria", impressoraHost: "192.168.0.60", impressoraPorta: 22 }).expect(400);
      const recusa = await g().put(`/pdv/cadastros/ambientes/${local.cozinha}`, { nome: "Cozinha", impressoraHost: "127.0.0.1", ativo: false }).expect(409);
      expect(recusa.body.message).toContain("produto");
    });

    test("produção: item já impresso que muda de conta gera a comanda de transferência (de … para …)", async () => {
      const origem = await abrir();
      const destino = await abrir();
      const item = (await c().post(`/pdv/pedidos/${origem.pedido}/itens`, { itens: [{ clientId: uid(), produtoId: local.risoto, quantidade: 1 }] }).expect(201)).body.itens[0];
      await assentar(origem.pedido);
      // O cadastro muda depois do lançamento: o aviso vai para quem recebeu a comanda (Cozinha), não para o Bar.
      const risotoAgora = (await g().get("/pdv/cadastros").expect(200)).body.produtos.find((p: { id: string }) => p.id === local.risoto);
      const { id: _id, codigo: _codigo, categoria: _categoria, ...corpo } = risotoAgora;
      await g().put(`/pdv/cadastros/produtos/${local.risoto}`, { ...corpo, ambienteProducaoId: local.bar }).expect(200);
      const antes = impressas.length;
      const transferencia = { clientId: uid(), comandaDestinoId: destino.comanda, motivo: "sentou na outra mesa" };
      await c().post(`/pdv/itens/${item.id}/transferir`, transferencia).expect(200);
      await assentar(destino.pedido);
      await g().put(`/pdv/cadastros/produtos/${local.risoto}`, { ...corpo, ambienteProducaoId: local.cozinha }).expect(200);
      // Rede caiu na volta: o mesmo pedido de novo não imprime outra vez.
      await c().post(`/pdv/itens/${item.id}/transferir`, transferencia).expect(200);
      await assentar(destino.pedido);
      expect(impressas.length).toBe(antes + 1);
      expect(impressas.at(-1)!.destino.host).toBe("127.0.0.1");
      const saida = impressas.at(-1)!.texto;
      expect(saida).toContain("Motivo: sentou na outra mesa");
      expect(saida).toContain("*** TRANSFERENCIA ***");
      expect(saida).toContain(`DE BALCAO ${origem.numero}`);
      expect(saida).toContain(`PARA BALCAO ${destino.numero}`);
      expect(saida).toContain("1 x Risoto de cogumelos");
      expect((await fila(destino.pedido)).map((i) => [i.tipo, i.status])).toEqual([["TRANSFERENCIA", "IMPRESSA"]]);
    });

    test("produção: item cuja comanda não saiu muda de conta e a comanda é refeita no destino (sem transferência)", async () => {
      const origem = await abrir();
      const destino = await abrir();
      falhar = "a impressora não respondeu";
      const item = (await c().post(`/pdv/pedidos/${origem.pedido}/itens`, { itens: [{ clientId: uid(), produtoId: local.risoto, quantidade: 3 }] }).expect(201)).body.itens[0];
      await assentar(origem.pedido);
      await c().post(`/pdv/itens/${item.id}/transferir`, { clientId: uid(), comandaDestinoId: destino.comanda, motivo: "lançado na conta errada" }).expect(200);
      await assentar(destino.pedido);
      expect((await fila(origem.pedido)).map((i) => i.status)).toEqual(["DESCARTADA"]);
      falhar = null;
      await imprimirPendentes(Date.now() + 60_000);
      const refeita = await fila(destino.pedido);
      expect(refeita.map((i) => [i.tipo, i.status])).toEqual([["PRODUCAO", "IMPRESSA"]]);
      expect(impressas.at(-1)!.texto).toContain(`BALCAO ${destino.numero}`);
      expect(impressas.at(-1)!.texto).toContain("3 x Risoto de cogumelos");
    });

    test("produção: mudar de mesa e juntar contas avisam a cozinha", async () => {
      const m77 = (await g().post("/pdv/cadastros/mesas", { numero: 77 }).expect(201)).body.id;
      const m78 = (await g().post("/pdv/cadastros/mesas", { numero: 78 }).expect(201)).body.id;
      const conta = await abrir(m77);
      await c().post(`/pdv/pedidos/${conta.pedido}/itens`, { itens: [{ clientId: uid(), produtoId: local.risoto, quantidade: 1 }] }).expect(201);
      await assentar(conta.pedido);
      await c().post(`/pdv/comandas/${conta.comanda}/transferir`, { clientId: uid(), mesaId: m78, motivo: "pediu mesa na janela" }).expect(200);
      await assentar(conta.pedido);
      expect(impressas.at(-1)!.texto).toContain("DE MESA 77");
      expect(impressas.at(-1)!.texto).toContain("PARA MESA 78");

      const outra = await abrir();
      await c().post(`/pdv/pedidos/${outra.pedido}/itens`, { itens: [{ clientId: uid(), produtoId: local.risoto, quantidade: 2 }] }).expect(201);
      await assentar(outra.pedido);
      await c().post(`/pdv/comandas/${conta.comanda}/juntar`, { clientId: uid(), origemId: outra.comanda, motivo: "mesma família" }).expect(200);
      await assentar(conta.pedido);
      expect(impressas.at(-1)!.texto).toContain(`DE BALCAO ${outra.numero}`);
      expect(impressas.at(-1)!.texto).toContain("PARA MESA 78");
      expect(impressas.at(-1)!.texto).toContain("2 x Risoto de cogumelos");
      // Item sem produção não gera nada.
      const antes = impressas.length;
      const suco = await abrir();
      const itemSuco = (await c().post(`/pdv/pedidos/${suco.pedido}/itens`, { itens: [{ clientId: uid(), produtoId: ids.suco, quantidade: 1 }] }).expect(201)).body.itens[0];
      await c().post(`/pdv/itens/${itemSuco.id}/transferir`, { clientId: uid(), comandaDestinoId: conta.comanda, motivo: "outra mesa" }).expect(200);
      expect(impressas.length).toBe(antes);
    });

    test("produção: testar a impressora do ambiente responde na hora", async () => {
      expect((await g().post(`/pdv/cadastros/ambientes/${local.cozinha}/teste`).expect(200)).body).toEqual({ ok: true });
      expect(impressas.at(-1)!.texto).toContain("TESTE DE IMPRESSAO");
      falhar = "a impressora recusou a conexão";
      expect((await g().post(`/pdv/cadastros/ambientes/${local.cozinha}/teste`).expect(200)).body).toEqual({ ok: false, erro: "a impressora recusou a conexão" });
      falhar = null;
    });
  });
}
