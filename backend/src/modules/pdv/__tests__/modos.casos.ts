// O gestor escolhe o que a casa usa (mesa, comanda numerada, balcão). Roda DENTRO de pdv.integracao.test.ts,
// com o turno aberto. No fim volta ao padrão para não mudar os casos que vêm depois.
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Test } from "supertest";

import { prisma } from "../../../config/database.js";
import { dadosParaReabrir } from "../comanda.service.js";
import { ondeEsta } from "../producao/comanda.texto.js";

type Cliente = { get: (rota: string) => Test; post: (rota: string, corpo?: object) => Test; put: (rota: string, corpo: object) => Test };
type Como = (quem: "gerente" | "caixa" | "leitor" | "estoque" | null) => Cliente;

const uid = () => randomUUID();
const BASE = { taxaServicoPercentual: "10.00", descontoMaximoSemSupervisor: "0.00", vendaPorPesoAtiva: false };
const PADRAO = { usaMesas: true, usaComandas: false, usaBalcao: true, comandaDe: 1, comandaAte: 300, fichaNaMesa: "NAO" as const };

export function casosDosModosDeVenda(como: Como, ids: Record<string, string>) {
  describe("modos de venda: mesa, comanda numerada e balcão", () => {
    const g = () => como("gerente");
    const c = () => como("caixa");
    let antes: Record<string, unknown>;
    let sessao = "";
    const mesas: string[] = [];

    const configurar = (modos: object, status = 200) => g().put("/pdv/cadastros/configuracao", { ...antes, ...modos }).expect(status);
    const abrir = (extra: object) => c().post("/pdv/comandas", { clientId: uid(), pessoas: 1, sessaoId: sessao, ...extra });
    const mapa = async () => (await c().get("/pdv/mapa").expect(200)).body;

    beforeAll(async () => {
      const atual = await prisma.pdvConfiguracao.findUniqueOrThrow({ where: { id: "unica" } });
      antes = {
        ...BASE, taxaServicoPercentual: atual.taxaServicoPercentual.toFixed(2),
        descontoMaximoSemSupervisor: atual.descontoMaximoSemSupervisor.toFixed(2), vendaPorPesoAtiva: atual.vendaPorPesoAtiva,
      };
      sessao = (await c().post("/pdv/sessoes", { terminalId: ids.terminal }).expect(201)).body.id;
      const livres = await prisma.pdvMesa.findMany({ where: { ativa: true, comandas: { none: { status: { in: ["ABERTA", "CONTA_PEDIDA"] } } } }, orderBy: { numero: "asc" }, take: 2 });
      mesas.push(...livres.map((m) => m.id));
    });
    afterAll(async () => { await configurar(PADRAO); });

    test("o padrão é mesa e balcão: comanda numerada é recusada", async () => {
      expect((await mapa()).modos).toEqual(PADRAO);
      const recusa = await abrir({ cartao: 27 }).expect(409);
      expect(recusa.body.message).toBe("O restaurante não usa comanda numerada.");
    });

    test("é preciso ficar com algum modo, e a faixa precisa fazer sentido", async () => {
      await configurar({ usaMesas: false, usaComandas: false, usaBalcao: false }, 422);
      await configurar({ comandaDe: 50, comandaAte: 10 }, 422);
      await como("leitor").put("/pdv/cadastros/configuracao", { ...antes, usaComandas: true }).expect(403);
    });

    test("comanda numerada: abre pelo número do cartão, uma vez só, dentro da faixa", async () => {
      await configurar({ usaComandas: true, comandaDe: 1, comandaAte: 100 });
      const aberta = (await abrir({ cartao: 27 }).expect(201)).body;
      expect(aberta.comanda).toMatchObject({ numero: 27, cartao: 27, mesa: null });
      expect((await abrir({ cartao: 27 }).expect(409)).body.message).toBe("A comanda 27 já está aberta.");
      await abrir({ cartao: 101 }).expect(422);
      expect((await abrir({ cartao: 28, mesaId: mesas[0] }).expect(409)).body.message).toContain("a comanda não fica na mesa");

      const visto = await mapa();
      expect(visto.cartoes).toEqual(expect.arrayContaining([expect.objectContaining({ numero: 27, pedidoId: aberta.id })]));
      expect(visto.avulsas.map((a: { pedidoId: string }) => a.pedidoId)).not.toContain(aberta.id);
      // Cartão não vai para mesa: o cliente continua com o número dele.
      await c().post(`/pdv/comandas/${aberta.comanda.id}/transferir`, { clientId: uid(), mesaId: mesas[0], motivo: "mudou de lugar" }).expect(422);
    });

    test("o balcão não pega o número de uma comanda numerada", async () => {
      const balcao = (await abrir({}).expect(201)).body;
      expect(balcao.comanda.cartao).toBeNull();
      expect((await mapa()).avulsas.map((a: { pedidoId: string }) => a.pedidoId)).toContain(balcao.id);
    });

    test("a comanda de produção diz o número do cartão", () => {
      expect(ondeEsta(null, 27, 27)).toBe("COMANDA 27");
      expect(ondeEsta(null, 3)).toBe("BALCAO 3");
      expect(ondeEsta(12, 12, null)).toBe("MESA 12");
      expect(ondeEsta(12, 27, 27)).toBe("MESA 12 · COMANDA 27");
    });

    // Cupom cancelado reabre a conta fechada: o cartão pode já estar com outro cliente.
    test("reabrir conta de comanda numerada: mantém o cartão livre, ou volta como balcão se ele já foi reusado", async () => {
      const reabrir = (id: string) => prisma.$transaction(async (tx) => {
        const atual = await tx.pdvComanda.findUniqueOrThrow({ where: { id }, select: { mesaId: true, numero: true, cartao: true } });
        return tx.pdvComanda.update({ where: { id }, data: { status: "ABERTA", ...(await dadosParaReabrir(tx, atual)) } });
      });
      const fechar = (id: string) => prisma.pdvComanda.update({ where: { id }, data: { status: "FECHADA" } });

      const primeira = (await abrir({ cartao: 41 }).expect(201)).body.comanda.id as string;
      await fechar(primeira);
      expect(await reabrir(primeira)).toMatchObject({ cartao: 41, numero: 41 });

      await fechar(primeira);
      const outroCliente = (await abrir({ cartao: 41 }).expect(201)).body.comanda.id as string;
      const voltou = await reabrir(primeira);
      expect(voltou).toMatchObject({ cartao: null, status: "ABERTA" });
      expect((await mapa()).avulsas.map((a: { id: string }) => a.id)).toContain(primeira);
      expect((await mapa()).cartoes.map((a: { id: string }) => a.id)).toContain(outroCliente);
    });

    test("o mesmo pedido de abertura enviado duas vezes ao mesmo tempo devolve a mesma conta", async () => {
      const clientId = uid();
      const pedir = () => c().post("/pdv/comandas", { clientId, pessoas: 1, sessaoId: sessao, cartao: 42 });
      const [a, b] = await Promise.all([pedir(), pedir()]);
      expect([a.status, b.status]).toEqual([201, 201]);
      expect(a.body.id).toBe(b.body.id);
    });

    test("desligar um modo barra o que é novo e mantém à vista o que está aberto", async () => {
      await configurar({ usaMesas: false, usaComandas: true, usaBalcao: false });
      expect((await abrir({ mesaId: mesas[1] }).expect(409)).body.message).toBe("O restaurante não usa mesas.");
      expect((await abrir({}).expect(409)).body.message).toBe("O restaurante não usa venda de balcão.");
      expect((await mapa()).cartoes.length).toBeGreaterThan(0);
      expect((await c().get("/pdv/estado").expect(200)).body.configuracao.modos).toMatchObject({ usaMesas: false, usaComandas: true, usaBalcao: false });
    });

    test("a tela de Cadastros recebe os modos gravados: salvar de volta não muda nada", async () => {
      await configurar({ usaMesas: true, usaComandas: true, usaBalcao: false, comandaDe: 5, comandaAte: 90, fichaNaMesa: "CONTA_PROPRIA" });
      const lida = (await g().get("/pdv/cadastros").expect(200)).body.configuracao;
      expect(lida).toMatchObject({ usaMesas: true, usaComandas: true, usaBalcao: false, comandaDe: 5, comandaAte: 90, fichaNaMesa: "CONTA_PROPRIA" });
      await g().put("/pdv/cadastros/configuracao", lida).expect(200);
      expect((await mapa()).modos).toMatchObject({ usaComandas: true, usaBalcao: false, fichaNaMesa: "CONTA_PROPRIA" });
      await configurar(PADRAO);
    });

    describe("ficha na mesa", () => {
      const abertas: string[] = [];
      const lancar = (pedido: string, ficha?: unknown) => c().post(`/pdv/pedidos/${pedido}/itens`, { itens: [{ clientId: uid(), produtoId: ids.suco, quantidade: 1, ...(ficha === undefined ? {} : { ficha }) }] });
      const abrirNaMesa = async (extra: object) => {
        const conta = (await abrir(extra).expect(201)).body;
        abertas.push(conta.comanda.id);
        return conta;
      };
      // Os casos que vêm depois esperam as mesas livres.
      afterAll(async () => { await prisma.pdvComanda.updateMany({ where: { id: { in: abertas } }, data: { status: "FECHADA" } }); });

      test("cada forma exige os modos de que depende", async () => {
        await configurar({ usaMesas: false, usaComandas: true, fichaNaMesa: "IDENTIFICA" }, 422);
        await configurar({ usaMesas: true, usaComandas: false, fichaNaMesa: "CONTA_PROPRIA" }, 422);
        await configurar({ fichaNaMesa: "OUTRA" }, 400);
      });

      test("a mesa paga: a ficha fica anotada no item, dentro da faixa; desligada, é ignorada", async () => {
        await configurar({ usaMesas: true, usaComandas: false, usaBalcao: true, comandaDe: 1, comandaAte: 100, fichaNaMesa: "IDENTIFICA" });
        const conta = await abrirNaMesa({ mesaId: mesas[0] });
        await lancar(conta.id, 0).expect(400);
        await lancar(conta.id, 101).expect(422);
        const lancado = (await lancar(conta.id, 57).expect(201)).body;
        expect(lancado.itens.map((i: { ficha: number | null }) => i.ficha)).toEqual([57]);

        await configurar({ fichaNaMesa: "NAO" });
        const depois = (await lancar(conta.id, 58).expect(201)).body;
        expect(depois.itens.map((i: { ficha: number | null }) => i.ficha)).toEqual([57, null]);
        await prisma.pdvComanda.update({ where: { id: conta.comanda.id }, data: { status: "FECHADA" } });
      });

      test("cada ficha paga a sua: várias na mesma mesa, cada número aberto uma vez só, e a mesa pode ser trocada", async () => {
        await configurar({ usaMesas: true, usaComandas: true, comandaDe: 1, comandaAte: 100, fichaNaMesa: "CONTA_PROPRIA" });
        const um = await abrirNaMesa({ mesaId: mesas[0], cartao: 61 });
        const outro = await abrirNaMesa({ mesaId: mesas[0], cartao: 62 });
        const numeroDaMesa = um.comanda.mesa.numero as number;
        expect(um.comanda).toMatchObject({ numero: 61, cartao: 61 });
        expect((await abrir({ mesaId: mesas[1], cartao: 61 }).expect(409)).body.message).toBe("A comanda 61 já está aberta.");

        const visto = await mapa();
        const mesa = visto.mesas.find((m: { numero: number }) => m.numero === numeroDaMesa);
        expect(mesa.comandas.map((x: { numero: number }) => x.numero)).toEqual([61, 62]);
        expect(visto.cartoes.map((x: { numero: number }) => x.numero)).toEqual(expect.arrayContaining([61, 62]));

        // Na conta da ficha não se anota outra ficha.
        const lancado = (await lancar(um.id, 62).expect(201)).body;
        expect(lancado.itens[0].ficha).toBeNull();

        const movida = (await c().post(`/pdv/comandas/${outro.comanda.id}/transferir`, { clientId: uid(), mesaId: mesas[1], motivo: "mudou de lugar" }).expect(200)).body;
        expect(movida.comanda).toMatchObject({ numero: 62, cartao: 62 });
        expect(movida.comanda.mesa.numero).not.toBe(numeroDaMesa);
      });

      test("reabrir ficha de mesa cujo número já está com outro cliente: volta como conta da mesa", async () => {
        const conta = await abrirNaMesa({ mesaId: mesas[0], cartao: 63 });
        await prisma.pdvComanda.update({ where: { id: conta.comanda.id }, data: { status: "FECHADA" } });
        await abrirNaMesa({ cartao: 63 });
        const voltou = await prisma.$transaction(async (tx) => {
          const atual = await tx.pdvComanda.findUniqueOrThrow({ where: { id: conta.comanda.id }, select: { mesaId: true, numero: true, cartao: true } });
          return tx.pdvComanda.update({ where: { id: conta.comanda.id }, data: { status: "ABERTA", ...(await dadosParaReabrir(tx, atual)) } });
        });
        expect(voltou).toMatchObject({ cartao: null, mesaId: mesas[0], numero: conta.comanda.mesa.numero });
      });
    });
  });
}
