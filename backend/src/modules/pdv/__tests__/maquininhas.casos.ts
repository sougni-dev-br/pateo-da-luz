// Relatórios, PR 3 (docs/pdv/PLANO_RELATORIOS.md §3.7, P5 e P6): cada aparelho de cartão cadastrado, e o pagamento
// grava em qual passou, com NSU e autorização. Roda DENTRO de pdv.integracao.test.ts, com o turno aberto.
// Dados fictícios.
import { randomUUID } from "node:crypto";

import { beforeAll, describe, expect, test } from "vitest";
import type { Test } from "supertest";

import { prisma } from "../../../config/database.js";

type Cliente = { get: (rota: string) => Test; post: (rota: string, corpo?: object) => Test; put: (rota: string, corpo: object) => Test };
type Como = (quem: "gerente" | "caixa" | "leitor" | "estoque" | null) => Cliente;

const uid = () => randomUUID();
const CNPJ_ALFA = "11222333000181";
const CNPJ_BETA = "11444777000161";

export function casosDasMaquininhas(como: Como, ids: Record<string, string>) {
  describe("maquininhas, NSU e autorização", () => {
    const g = () => como("gerente");
    const c = () => como("caixa");
    const marca = uid().slice(0, 6);
    let sessao = "";
    let produtoId = "";
    let alfa = "";
    let beta = "";
    let salao = "";
    let balcao = "";

    const conta = async () => {
      const pedido = (await c().post("/pdv/comandas", { clientId: uid(), sessaoId: sessao }).expect(201)).body.id as string;
      await c().post(`/pdv/pedidos/${pedido}/itens`, { itens: [{ clientId: uid(), produtoId, quantidade: "3" }] }).expect(201);
      return pedido;
    };
    const pagar = (pedido: string, clientId: string, extra: object) =>
      c().post(`/pdv/pedidos/${pedido}/pagamentos`, { clientId, valor: "10.00", forma: "CREDITO", ...extra });
    const gravado = (clientId: string) =>
      prisma.pdvPagamento.findUniqueOrThrow({
        where: { clientId },
        select: { maquininhaId: true, cnpjCredenciadora: true, nsu: true, autorizacao: true },
      });
    const salvar = (id: string, nome: string, credenciadoraId: string, ativo = true) =>
      g().put(`/pdv/fiscal/maquininhas/${id}`, { nome, credenciadoraId, ativo });

    beforeAll(async () => {
      sessao = (await c().post("/pdv/sessoes", { terminalId: ids.terminal }).expect(201)).body.id;
      const grupo = (await g().post("/pdv/cadastros/categorias", { nome: `Cartão ${marca}` }).expect(201)).body.id;
      produtoId = (await g().post("/pdv/cadastros/produtos", { nome: `Item ${marca}`, categoriaId: grupo, precoBase: "30.00" }).expect(201)).body.id;
      alfa = (await g().post("/pdv/fiscal/credenciadoras", { nome: "Adquirente Alfa", cnpj: CNPJ_ALFA }).expect(201)).body.id;
      beta = (await g().post("/pdv/fiscal/credenciadoras", { nome: "Adquirente Beta", cnpj: CNPJ_BETA }).expect(201)).body.id;
    });

    test("cadastra os aparelhos, sem repetir o nome e só com credenciadora que existe", async () => {
      await como("leitor").post("/pdv/fiscal/maquininhas", { nome: "X1", credenciadoraId: alfa }).expect(403);
      salao = (await g().post("/pdv/fiscal/maquininhas", { nome: "Salão", credenciadoraId: alfa }).expect(201)).body.id;
      await g().post("/pdv/fiscal/maquininhas", { nome: "Salão", credenciadoraId: beta }).expect(409);
      await g().post("/pdv/fiscal/maquininhas", { nome: "Fantasma", credenciadoraId: "nao-existe" }).expect(422);
      const cadastros = (await g().get("/pdv/fiscal/cadastros").expect(200)).body;
      expect(cadastros.maquininhas).toEqual([expect.objectContaining({ id: salao, nome: "Salão", credenciadoraId: alfa, ativo: true })]);
    });

    test("com um aparelho só, o cartão vai nele sem ninguém escolher", async () => {
      const clientId = uid();
      await pagar(await conta(), clientId, {}).expect(201);
      expect(await gravado(clientId)).toMatchObject({ maquininhaId: salao, cnpjCredenciadora: CNPJ_ALFA });
    });

    test("grava o aparelho escolhido, o CNPJ dele, o NSU e a autorização", async () => {
      balcao = (await g().post("/pdv/fiscal/maquininhas", { nome: "Balcão", credenciadoraId: beta }).expect(201)).body.id;
      const clientId = uid();
      await pagar(await conta(), clientId, { maquininhaId: balcao, nsu: "000123", autorizacao: "A9F3" }).expect(201);
      expect(await gravado(clientId)).toEqual({ maquininhaId: balcao, cnpjCredenciadora: CNPJ_BETA, nsu: "000123", autorizacao: "A9F3" });
    });

    test("com dois aparelhos e sem escolha, o pagamento entra sem aparelho", async () => {
      const clientId = uid();
      await pagar(await conta(), clientId, {}).expect(201);
      expect((await gravado(clientId)).maquininhaId).toBeNull();
    });

    test("vale passa no aparelho, mas não muda o que a nota leva", async () => {
      const clientId = uid();
      await pagar(await conta(), clientId, { forma: "VALE_REFEICAO", maquininhaId: balcao, nsu: "77" }).expect(201);
      expect(await gravado(clientId)).toMatchObject({ maquininhaId: balcao, cnpjCredenciadora: null, nsu: "77" });
    });

    test("dinheiro não tem aparelho", async () => {
      await pagar(await conta(), uid(), { forma: "DINHEIRO", maquininhaId: balcao }).expect(400);
    });

    test("o catálogo da venda leva só id e nome dos aparelhos ativos", async () => {
      const { maquininhas } = (await c().get("/pdv/catalogo").expect(200)).body;
      expect(maquininhas).toEqual([{ id: balcao, nome: "Balcão" }, { id: salao, nome: "Salão" }]);
    });

    test("aparelho desativado some do catálogo e não recebe pagamento", async () => {
      await salvar(salao, "Salão", alfa, false).expect(200);
      const { maquininhas } = (await c().get("/pdv/catalogo").expect(200)).body;
      expect(maquininhas).toEqual([{ id: balcao, nome: "Balcão" }]);
      await pagar(await conta(), uid(), { maquininhaId: salao }).expect(422);
    });

    test("credenciadora desativada leva junto os aparelhos dela", async () => {
      await g().put(`/pdv/fiscal/credenciadoras/${beta}`, { nome: "Adquirente Beta", cnpj: CNPJ_BETA, ativo: false }).expect(200);
      expect((await c().get("/pdv/catalogo").expect(200)).body.maquininhas).toEqual([]);
      await pagar(await conta(), uid(), { maquininhaId: balcao }).expect(422);
    });

    test("não deixa em uso um aparelho de credenciadora desativada", async () => {
      await salvar(balcao, "Balcão", beta).expect(422);
      await g().post("/pdv/fiscal/maquininhas", { nome: "Terraço", credenciadoraId: beta }).expect(422);
      await salvar(balcao, "Balcão", beta, false).expect(200);
    });
  });
}
