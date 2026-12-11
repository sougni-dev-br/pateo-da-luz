// Relatórios, PR 2 (docs/pdv/PLANO_RELATORIOS.md §3.3): o número de pessoas só vale como número de clientes quando
// alguém o informou. Roda DENTRO de pdv.integracao.test.ts, com o turno aberto. Dados fictícios.
import { randomUUID } from "node:crypto";

import { beforeAll, describe, expect, test } from "vitest";
import type { Test } from "supertest";

import { prisma } from "../../../config/database.js";

type Cliente = { get: (rota: string) => Test; post: (rota: string, corpo?: object) => Test; put: (rota: string, corpo: object) => Test };
type Como = (quem: "gerente" | "caixa" | "leitor" | "estoque" | null) => Cliente;
type Conta = { id: string; comanda: { id: string; pessoas: number; pessoasInformadas: boolean } };

const uid = () => randomUUID();

export function casosDasPessoasNaMesa(como: Como, ids: Record<string, string>) {
  describe("pessoas na mesa: informadas ou não", () => {
    const g = () => como("gerente");
    const c = () => como("caixa");
    const marca = uid().slice(0, 6);
    let sessao = "";
    let produtoId = "";

    const abrir = async (extra: object = {}) =>
      (await c().post("/pdv/comandas", { clientId: uid(), sessaoId: sessao, ...extra }).expect(201)).body as Conta;
    const informar = async (conta: Conta, pessoas: number) =>
      (await c().post(`/pdv/comandas/${conta.comanda.id}/pessoas`, { clientId: uid(), pessoas }).expect(200)).body as Conta;
    const lancar = (conta: Conta) =>
      c().post(`/pdv/pedidos/${conta.id}/itens`, { itens: [{ clientId: uid(), produtoId, quantidade: "3" }] }).expect(201);
    const dividir = (conta: Conta, pessoas: number) =>
      c().post(`/pdv/pedidos/${conta.id}/dividir`, { clientId: uid(), pessoas }).expect(200);
    const gravado = (conta: Conta) =>
      prisma.pdvComanda.findUniqueOrThrow({ where: { id: conta.comanda.id }, select: { pessoas: true, pessoasInformadas: true } });
    const mesa = async (numero: number) =>
      (await g().post("/pdv/cadastros/mesas", { numero }).expect(201)).body.id as string;

    beforeAll(async () => {
      sessao = (await c().post("/pdv/sessoes", { terminalId: ids.terminal }).expect(201)).body.id;
      const grupo = (await g().post("/pdv/cadastros/categorias", { nome: `Pessoas ${marca}` }).expect(201)).body.id;
      produtoId = (await g().post("/pdv/cadastros/produtos", { nome: `Prato ${marca}`, categoriaId: grupo, precoBase: "30.00" }).expect(201)).body.id;
    });

    test("mesa aberta sem perguntar fica com 1 pessoa não informada", async () => {
      const conta = await abrir({ mesaId: await mesa(801) });
      expect(conta.comanda).toMatchObject({ pessoas: 1, pessoasInformadas: false });
    });

    test("no balcão conta 1 pessoa já informada", async () => {
      expect((await abrir()).comanda).toMatchObject({ pessoas: 1, pessoasInformadas: true });
    });

    test("informar vale mesmo quando o número é o que já estava", async () => {
      const conta = await abrir({ mesaId: await mesa(802) });
      expect((await informar(conta, 1)).comanda).toMatchObject({ pessoas: 1, pessoasInformadas: true });
    });

    test("dividir a conta não troca o número já informado", async () => {
      const conta = await abrir({ mesaId: await mesa(803) });
      await informar(conta, 3);
      await lancar(conta);
      await dividir(conta, 2);
      expect(await gravado(conta)).toEqual({ pessoas: 3, pessoasInformadas: true });
    });

    test("dividir sem ter informado não transforma partes em clientes informados", async () => {
      const conta = await abrir({ mesaId: await mesa(804) });
      await lancar(conta);
      await dividir(conta, 2);
      expect(await gravado(conta)).toEqual({ pessoas: 2, pessoasInformadas: false });
    });

    test("juntar soma as pessoas; só fica informado se as duas estavam", async () => {
      const juntar = (destino: Conta, origem: Conta) =>
        g().post(`/pdv/comandas/${destino.comanda.id}/juntar`, { clientId: uid(), origemId: origem.comanda.id, motivo: "mesma família" }).expect(200);

      const a = await abrir({ mesaId: await mesa(805) });
      const b = await abrir({ mesaId: await mesa(806) });
      await informar(a, 2);
      await informar(b, 3);
      await juntar(a, b);
      expect(await gravado(a)).toEqual({ pessoas: 5, pessoasInformadas: true });

      const d = await abrir({ mesaId: await mesa(807) });
      const e = await abrir({ mesaId: await mesa(808) });
      await informar(d, 2);
      await juntar(d, e);
      expect(await gravado(d)).toEqual({ pessoas: 3, pessoasInformadas: false });
    });
  });
}
