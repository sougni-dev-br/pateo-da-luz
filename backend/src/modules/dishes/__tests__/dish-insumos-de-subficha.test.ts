import express from "express";
import "express-async-errors";
import request from "supertest";
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../../config/database.js", () => ({
  prisma: {
    dish: { findMany: vi.fn() },
    product: { findUnique: vi.fn() },
    agileProdutoPrato: { findMany: vi.fn() },
    agileSaleItem: { groupBy: vi.fn() },
  },
}));
const referencia = vi.hoisted(() => ({ atual: new Map<string, { valor: number }>() }));
vi.mock("../dish-custo-referencia.js", async (original) => ({
  ...(await original<typeof import("../dish-custo-referencia.js")>()),
  carregarReferenciaDosItens: vi.fn(async () => referencia.atual),
}));
vi.mock("../../security/security-utils.js", () => ({ requireMenuPermission: vi.fn() }));
vi.mock("../../security/menu-permissions.js", () => ({ userHasPermission: vi.fn() }));

import { prisma } from "../../../config/database.js";
import { requireMenuPermission } from "../../security/security-utils.js";
import { userHasPermission } from "../../security/menu-permissions.js";
import { carregarPratosComCusto } from "../dish-custo-salao.js";
import { registrarRotasDeInsumos } from "../insumos-radar.routes.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;

const produto = (id: string, custo: number | null) => ({
  id, externalCode: null, name: id.toUpperCase(), unit: "KG", stockUnit: "KG",
  inventoryStock: custo == null ? null : { averageCost: custo, currentQuantity: 0 }, conversions: [],
});
const item = (id: string, quantity: number, unit: string, extra: Record<string, unknown> = {}) => ({
  id: `i-${id}`, menu: "CARDAPIO", quantity, unit, wasteFactor: 0, productId: id, componentDishId: null, product: produto(id, 10), ...extra,
});
const sub = (dishId: string, quantity: number, unit: string, extra: Record<string, unknown> = {}) => ({
  id: `i-${dishId}`, menu: "CARDAPIO", quantity, unit, wasteFactor: 0, productId: null, componentDishId: dishId, product: null, ...extra,
});
/** Molho: rende 10 KG com 5 KG de tomate (R$ 10) e 1 KG de azeite (R$ 50) → R$ 10 por KG. */
const molho = (itens = [item("tomate", 5, "KG"), item("azeite", 1, "KG", { product: produto("azeite", 50) })]) => ({
  id: "molho", name: "Molho", code: null, menu: "CARDAPIO", alsoMenu: null, yieldQty: 10, yieldUnit: "KG", portionWeightG: null, items: itens,
});
const prato = (itens: unknown[]) => ({
  id: "d1", name: "Massa ao molho", salePriceDefault: 50, yieldQty: 1, yieldUnit: "UN", menu: "CARDAPIO", alsoMenu: null, items: itens,
});

/** A consulta das fichas de baixo pede por id; a dos pratos não. */
function banco(pratos: unknown[], fichas: Array<{ id: string }>) {
  db.dish.findMany.mockImplementation(async ({ where }: { where: { id?: { in: string[] } } }) =>
    where.id ? fichas.filter((f) => where.id!.in.includes(f.id)) : pratos);
}

const app = express();
const router = express.Router();
registrarRotasDeInsumos(router);
app.use("/dishes", router);
const SIMULACAO = "/dishes/insumos/simulacao?de=tomate&para=pelado";

beforeEach(() => {
  vi.clearAllMocks();
  referencia.atual = new Map();
  vi.mocked(requireMenuPermission).mockResolvedValue({ id: "u1" } as never);
  vi.mocked(userHasPermission).mockResolvedValue(true);
  db.agileProdutoPrato.findMany.mockResolvedValue([]);
  db.product.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => produto(where.id, where.id === "tomate" ? 10 : 20));
});

describe("insumos de dentro da ficha de produção", () => {
  test("o ranking recebe os insumos da sub-ficha, na proporção do que o prato usa", async () => {
    banco([prato([sub("molho", 0.2, "KG")])], [molho()]);
    const [p] = await carregarPratosComCusto(db, "CARDAPIO", false);
    expect(p!.custoPorcao).toBeCloseTo(2);
    expect(p!.itens.map((i) => i.productId)).toEqual(["tomate", "azeite"]);
    expect(p!.itens[0]!.custoPorPorcao).toBeCloseTo(1);
    expect(p!.itens[1]!.custoPorPorcao).toBeCloseTo(1);
  });

  test("abre ficha dentro de ficha, converte g→kg e aplica as duas perdas", async () => {
    const base = { ...molho([item("tomate", 2, "KG", { wasteFactor: 0.5 })]), id: "base", yieldQty: 1 };
    const acima = molho([sub("base", 1, "KG")]);
    banco([prato([sub("molho", 100, "G", { wasteFactor: 0.1 })])], [acima, base]);
    const [p] = await carregarPratosComCusto(db, "CARDAPIO", false);
    // 2 KG de tomate × 1,5 = R$ 30 na base de 1 KG; o molho rende 10 KG com 1 KG dela → R$ 3/KG; 0,1 KG × 1,1.
    expect(p!.itens).toEqual([{ productId: "tomate", nome: "TOMATE", custoPorPorcao: expect.closeTo(0.33) }]);
    expect(p!.custoPorcao).toBeCloseTo(0.33);
  });

  test("sub-ficha que não dá para abrir continua como um bloco sem insumo", async () => {
    banco([prato([sub("molho", 1, "UN")])], [molho()]);
    const [p] = await carregarPratosComCusto(db, "CARDAPIO", false);
    expect(p!.custoCompleto).toBe(false);
    expect(p!.itens).toEqual([{ productId: null, nome: "Molho", custoPorPorcao: null }]);
  });

  test("o simulador acha o prato que só usa o insumo por dentro da sub-ficha", async () => {
    banco([prato([sub("molho", 0.2, "KG")])], [molho()]);
    const res = await request(app).get(SIMULACAO);
    expect(res.status).toBe(200);
    expect(res.body.fichasQueUsam).toBe(1);
    expect(res.body.fichas[0]).toMatchObject({ dishId: "d1", custoAntes: expect.closeTo(2), custoDepois: expect.closeTo(3) });
    expect(res.body.ignoradas).toEqual([]);
    const consulta = db.dish.findMany.mock.calls[0][0];
    expect(JSON.stringify(consulta.where)).toContain("componentDish");
  });

  test("soma o insumo direto com o que vem da sub-ficha", async () => {
    banco([prato([item("tomate", 0.1, "KG"), sub("molho", 0.2, "KG")])], [molho()]);
    const res = await request(app).get(SIMULACAO);
    expect(res.body.fichas[0].custoAntes).toBeCloseTo(3);
    expect(res.body.fichas[0].custoDepois).toBeCloseTo(5);
  });

  test("sub-ficha que não abre vai para as ignoradas, com o motivo", async () => {
    banco([prato([sub("molho", 1, "UN")])], [molho()]);
    const res = await request(app).get(SIMULACAO);
    expect(res.body.fichas).toEqual([]);
    expect(res.body.ignoradas[0]).toMatchObject({ dishId: "d1", motivo: expect.stringMatching(/ficha de produção/i) });
  });

  test("sub-ficha com ingrediente sem custo não vira economia falsa", async () => {
    banco([prato([sub("molho", 0.2, "KG")])], [molho([item("tomate", 5, "KG"), item("sal", 1, "KG", { product: produto("sal", null) })])]);
    const res = await request(app).get(SIMULACAO);
    expect(res.body.fichas).toEqual([]);
    expect(res.body.ignoradas).toHaveLength(1);
  });

  test("lista que não usa o insumo não entra nas ignoradas, mesmo com sub-ficha que não abre", async () => {
    const creme = { ...molho([item("leite", 1, "KG")]), id: "creme", name: "Creme" };
    const dois = { ...prato([item("tomate", 0.1, "KG"), item("bacon", 0.1, "KG", { menu: "DELIVERY" }), sub("creme", 1, "UN", { menu: "DELIVERY" })]), alsoMenu: "DELIVERY" };
    banco([dois], [creme]);
    const res = await request(app).get(SIMULACAO);
    expect(res.body.ignoradas).toEqual([]);
    expect(res.body.fichas).toHaveLength(1);
    expect(res.body.fichasQueUsam).toBe(1);
  });

  test("com custo de referência, o insumo aberto soma o mesmo que o bloco", async () => {
    referencia.atual = new Map([["tomate", { valor: 20 }]]);
    banco([prato([sub("molho", 0.2, "KG")])], [molho()]);
    const [p] = await carregarPratosComCusto(db, "CARDAPIO", true);
    expect(p!.custoPorcao).toBeCloseTo(3);
    expect(p!.itens.reduce((s, i) => s + i.custoPorPorcao!, 0)).toBeCloseTo(3);
    const res = await request(app).get(SIMULACAO);
    expect(res.body.fichas[0].custoAntes).toBeCloseTo(3);
    expect(res.body.fichas[0].custoDepois).toBeCloseTo(3);
  });

  test("usa em gramas uma sub-ficha que rende em UN com peso, num prato de 4 porções", async () => {
    const massa = { ...molho([item("tomate", 1.6, "KG")]), id: "massa", yieldQty: 10, yieldUnit: "UN", portionWeightG: 160 };
    banco([{ ...prato([sub("massa", 640, "G")]), yieldQty: 4 }], [massa]);
    const [p] = await carregarPratosComCusto(db, "CARDAPIO", false);
    // 640 g = 4 porções de massa × R$ 1,60 = R$ 6,40 na receita de 4 → R$ 1,60 por porção.
    expect(p!.custoPorcao).toBeCloseTo(1.6);
    expect(p!.itens).toEqual([{ productId: "tomate", nome: "TOMATE", custoPorPorcao: expect.closeTo(1.6) }]);
  });

  test("a busca do simulador desce os três níveis de ficha", async () => {
    banco([], []);
    await request(app).get(SIMULACAO);
    const where = JSON.stringify(db.dish.findMany.mock.calls[0][0].where);
    expect(where.match(/componentDish/g)).toHaveLength(3);
  });
});
