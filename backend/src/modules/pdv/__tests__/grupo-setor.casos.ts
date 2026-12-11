// Relatórios, PR 1 (docs/pdv/PLANO_RELATORIOS.md §3.4 e §3.5): o item vendido guarda o grupo e o setor (Bar, Cozinha,
// Outros) do momento da venda. Roda DENTRO de pdv.integracao.test.ts, com o turno aberto. Dados fictícios.
import { randomUUID } from "node:crypto";

import { beforeAll, describe, expect, test } from "vitest";
import type { Test } from "supertest";

import { prisma } from "../../../config/database.js";

type Cliente = { get: (rota: string) => Test; post: (rota: string, corpo?: object) => Test; put: (rota: string, corpo: object) => Test };
type Como = (quem: "gerente" | "caixa" | "leitor" | "estoque" | null) => Cliente;

const uid = () => randomUUID();

export function casosDoGrupoESetorNoItem(como: Como, ids: Record<string, string>) {
  describe("grupo e setor gravados no item vendido", () => {
    const g = () => como("gerente");
    const c = () => como("caixa");
    const marca = uid().slice(0, 6);
    let sessao = "";

    const grupo = async (nome: string, extra: object = {}) =>
      (await g().post("/pdv/cadastros/categorias", { nome: `${nome} ${marca}`, ...extra }).expect(201)).body as { id: string; setor: string | null };
    const produto = async (nome: string, categoriaId: string) =>
      (await g().post("/pdv/cadastros/produtos", { nome: `${nome} ${marca}`, categoriaId, precoBase: "10.00" }).expect(201)).body.id as string;
    /** Lança um item numa conta de balcão nova e devolve o que ficou gravado. */
    const vender = async (produtoId: string) => {
      const conta = (await c().post("/pdv/comandas", { clientId: uid(), pessoas: 1, sessaoId: sessao }).expect(201)).body.id as string;
      const clientId = uid();
      await c().post(`/pdv/pedidos/${conta}/itens`, { itens: [{ clientId, produtoId, quantidade: "1" }] }).expect(201);
      return prisma.pdvItemPedido.findUniqueOrThrow({ where: { clientId }, select: { id: true, categoriaId: true, setor: true } });
    };

    beforeAll(async () => {
      sessao = (await c().post("/pdv/sessoes", { terminalId: ids.terminal }).expect(201)).body.id;
    });

    test("o setor do grupo vale para os subgrupos, e o item guarda grupo e setor", async () => {
      const bebidas = await grupo("Bebidas", { setor: "BAR" });
      const cervejas = await grupo("Cervejas", { paiId: bebidas.id });
      expect([bebidas.setor, cervejas.setor]).toEqual(["BAR", null]);
      expect(await vender(await produto("Pilsen", cervejas.id))).toMatchObject({ categoriaId: cervejas.id, setor: "BAR" });
    });

    test("subgrupo com setor próprio vence o do grupo de cima", async () => {
      const casa = await grupo("Casa", { setor: "COZINHA" });
      const loja = await grupo("Loja", { paiId: casa.id, setor: "OUTROS" });
      expect(await vender(await produto("Camiseta", loja.id))).toMatchObject({ categoriaId: loja.id, setor: "OUTROS" });
    });

    test("grupo sem setor: o item fica sem setor, nunca é jogado num deles", async () => {
      const solto = await grupo("Sem setor");
      expect(await vender(await produto("Avulso", solto.id))).toMatchObject({ categoriaId: solto.id, setor: null });
    });

    test("mudar o produto de grupo ou o setor do grupo não muda o que já foi vendido", async () => {
      const antes = await grupo("Antes", { setor: "BAR" });
      const depois = await grupo("Depois", { setor: "COZINHA" });
      const produtoId = await produto("Mudança", antes.id);
      const vendido = await vender(produtoId);

      await g().put(`/pdv/cadastros/produtos/${produtoId}`, { nome: `Mudança ${marca}`, categoriaId: depois.id, precoBase: "10.00" }).expect(200);
      await g().put(`/pdv/cadastros/categorias/${antes.id}`, { nome: `Antes ${marca}`, setor: "OUTROS" }).expect(200);

      expect(await prisma.pdvItemPedido.findUnique({ where: { id: vendido.id }, select: { categoriaId: true, setor: true } }))
        .toEqual({ categoriaId: antes.id, setor: "BAR" });
      expect(await vender(produtoId)).toMatchObject({ categoriaId: depois.id, setor: "COZINHA" });
    });

    // Tela antiga ainda aberta não conhece o campo: mudar a ordem ou a cor não pode apagar o setor.
    test("alterar o grupo sem mandar o setor mantém o que estava", async () => {
      const chas = await grupo("Chás", { setor: "BAR" });
      const salvo = (await g().put(`/pdv/cadastros/categorias/${chas.id}`, { nome: `Chás ${marca}`, ordem: 9 }).expect(200)).body;
      expect(salvo.setor).toBe("BAR");
      expect(await prisma.pdvCategoria.findUnique({ where: { id: chas.id }, select: { setor: true, ordem: true } })).toEqual({ setor: "BAR", ordem: 9 });
    });

    test("transferir o item para outra conta leva o grupo e o setor", async () => {
      const sucos = await grupo("Sucos", { setor: "BAR" });
      const vendido = await vender(await produto("Laranja", sucos.id));
      const outra = (await c().post("/pdv/comandas", { clientId: uid(), pessoas: 1, sessaoId: sessao }).expect(201)).body.comanda.id as string;
      await c().post(`/pdv/itens/${vendido.id}/transferir`, { clientId: uid(), comandaDestinoId: outra, motivo: "conta errada" }).expect(200);
      expect(await prisma.pdvItemPedido.findUnique({ where: { id: vendido.id }, select: { categoriaId: true, setor: true } }))
        .toEqual({ categoriaId: sucos.id, setor: "BAR" });
    });

    test("o cadastro devolve o setor, recusa valor desconhecido e a trilha guarda a troca", async () => {
      const doces = await grupo("Doces", { setor: "COZINHA" });
      await g().post("/pdv/cadastros/categorias", { nome: `Ruim ${marca}`, setor: "PIZZARIA" }).expect(400);
      await g().put(`/pdv/cadastros/categorias/${doces.id}`, { nome: `Doces ${marca}`, setor: null }).expect(200);

      const { categoriasDoPdv } = (await g().get("/pdv/cadastros").expect(200)).body as { categoriasDoPdv: Array<{ id: string; setor: string | null }> };
      expect(categoriasDoPdv.find((x) => x.id === doces.id)?.setor).toBeNull();

      const alterada = await prisma.pdvAuditoria.findFirst({ where: { entidadeId: doces.id, acao: "PDV_CATEGORIA_ALTERADA" } });
      expect(alterada?.antes).toMatchObject({ setor: "COZINHA" });
      expect(alterada?.depois).toMatchObject({ setor: null });
    });
  });
}
