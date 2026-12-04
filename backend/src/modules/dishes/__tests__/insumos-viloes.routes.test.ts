import "express-async-errors";
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../../config/database.js", () => ({
  prisma: {
    purchaseItem: { findMany: vi.fn() },
    agileProdutoPrato: { findMany: vi.fn() },
    agileSaleItem: { groupBy: vi.fn() },
    noventaNoveSaleItem: { findMany: vi.fn() },
    noventaNoveSale: { count: vi.fn() },
    dishListing: { findMany: vi.fn() },
    $queryRaw: vi.fn(),
  },
}));
vi.mock("../../security/security-utils.js", () => ({ requireMenuPermission: vi.fn() }));
vi.mock("../../security/menu-permissions.js", () => ({ userHasPermission: vi.fn() }));
vi.mock("../dish-custo-salao.js", () => ({ MENU_DO_DELIVERY: "DELIVERY", carregarPratosDoSalaoComCusto: vi.fn(), carregarPratosComCusto: vi.fn() }));

import { prisma } from "../../../config/database.js";
import { requireMenuPermission } from "../../security/security-utils.js";
import { userHasPermission } from "../../security/menu-permissions.js";
import { carregarPratosComCusto, carregarPratosDoSalaoComCusto } from "../dish-custo-salao.js";
import { registrarRotasDeInsumos } from "../insumos-radar.routes.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const router = express.Router();
registrarRotasDeInsumos(router);
const app = express();
app.use("/dishes", router);
app.use((_e: unknown, _q: express.Request, res: express.Response, _n: express.NextFunction) => { res.status(500).json({ message: "erro" }); });

const URL = "/dishes/insumos/viloes";
const dias = (n: number) => new Date(Date.now() - n * 86_400_000);
const compra = (n: number, preco: number) => ({
  productId: "carne", unit: "KG", quantity: 10, unitPrice: preco, convertedUnit: null, convertedQuantity: null, convertedUnitPrice: null,
  conversionMissing: false, purchase: { purchaseDate: dias(n) }, product: { name: "CARNE", category: { name: "CARNES E AVES" } },
});

const prato = (over: Record<string, unknown> = {}) => ({
  id: "d1", nome: "Carne acebolada", precoFicha: 50, custoPorcao: 15, itensNaFicha: 2, custoCompleto: true,
  itens: [{ productId: "carne", nome: "CARNE", custoPorPorcao: 12 }, { productId: "arroz", nome: "ARROZ", custoPorPorcao: 3 }],
  ...over,
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requireMenuPermission).mockResolvedValue({ id: "u1" } as never);
  vi.mocked(userHasPermission).mockResolvedValue(true);
  // Carne: duas compras a R$ 50 na base e uma a R$ 60 no mês → SUBIU.
  db.purchaseItem.findMany.mockResolvedValue([compra(80, 50), compra(60, 50), compra(5, 60)]);
  db.agileProdutoPrato.findMany.mockResolvedValue([{ productCode: "10", dishId: "d1" }]);
  db.agileSaleItem.groupBy.mockResolvedValue([{ productCode: "10", _sum: { quantity: 100 } }]);
  vi.mocked(carregarPratosDoSalaoComCusto).mockResolvedValue([prato()] as never);
});

describe("GET /insumos/viloes", () => {
  test("exige a permissão de custos e não consulta nada sem ela", async () => {
    vi.mocked(userHasPermission).mockResolvedValue(false);
    const res = await request(app).get(URL);
    expect(res.status).toBe(403);
    expect(carregarPratosDoSalaoComCusto).not.toHaveBeenCalled();
    expect(db.purchaseItem.findMany).not.toHaveBeenCalled();
  });

  test("cruza radar, fichas do salão e vendas: insumos, pratos, média e cobertura", async () => {
    const res = await request(app).get(URL);
    expect(res.status).toBe(200);
    const carne = res.body.insumos.find((i: { productId: string }) => i.productId === "carne");
    expect(carne).toMatchObject({ gastoNoMes: 1200, fichas: 1, situacao: "SUBIU" });
    expect(carne.efeitoNoMes).toBeCloseTo(1200 * (1 - 50 / 60)); // a alta já custou ~R$ 200 no mês
    expect(res.body.pratos[0]).toMatchObject({ dishId: "d1", porcoesNoMes: 100, receitaNoMes: 5000, custoNoMes: 1500 });
    expect(res.body.pratos[0].principalCausa).toMatchObject({ productId: "carne" });
    expect(res.body.cmvMedioPct).toBeCloseTo(30);
    expect(res.body.cobertura).toMatchObject({ fichasDoSalao: 1, analisadas: 1, semVenda: 0, insumosSemHistorico: 1 });
  });

  test("diz o período do volume (30 dias fechados, até ontem) e o do radar", async () => {
    const res = await request(app).get(URL);
    expect(res.body.periodoDoVolume.dias).toBe(30);
    expect(res.body.periodoDoVolume.ate < res.body.hoje).toBe(true);
    expect(res.body.periodoDoRadar.recente.ate).toBe(res.body.hoje);
  });

  test("prato sem produto do PDV ligado fica de fora e é contado como sem venda", async () => {
    db.agileProdutoPrato.findMany.mockResolvedValue([]);
    const res = await request(app).get(URL);
    expect(res.status).toBe(200);
    expect(res.body.pratos).toEqual([]);
    expect(res.body.insumos).toEqual([]);
    expect(res.body.cobertura).toMatchObject({ fichasDoSalao: 1, analisadas: 0, semVenda: 1 });
  });

  test("ficha com custo incompleto não entra na análise", async () => {
    vi.mocked(carregarPratosDoSalaoComCusto).mockResolvedValue([prato({ custoCompleto: false })] as never);
    const res = await request(app).get(URL);
    expect(res.body.cobertura).toMatchObject({ analisadas: 0, custoIncompleto: 1 });
  });
});

describe("GET /insumos/viloes?canal=delivery", () => {
  beforeEach(() => {
    vi.mocked(carregarPratosComCusto).mockResolvedValue([prato()] as never);
    db.noventaNoveSaleItem.findMany.mockResolvedValue([
      { deliveryStoreId: "lp", externalOrderId: "o1", appItemId: "A1", name: "Carne acebolada", quantity: 20, unitPriceCents: 6000 },
      { deliveryStoreId: "lp", externalOrderId: "o1", appItemId: "ZZ", name: "Suco", quantity: 4, unitPriceCents: 900 },
      { deliveryStoreId: "lp", externalOrderId: "o2", appItemId: "B1", name: "Prato do salão", quantity: 3, unitPriceCents: 900 },
    ]);
    db.dishListing.findMany.mockResolvedValue([
      { dishId: "d1", deliveryStoreId: "lp", externalItemId: "A1", externalName: "Carne acebolada", price: 60 },
      { dishId: "sem-delivery", deliveryStoreId: "lp", externalItemId: "B1", externalName: "Prato do salão", price: 9 },
    ]);
    db.noventaNoveSale.count.mockResolvedValue(30);
    db.$queryRaw.mockResolvedValue([{ id: "lp", nickname: "LP", tabela: 1000, liquido: 500, pedidos: 40 }]);
  });

  test("usa as fichas do delivery, o volume da 99 e o preço que entra no caixa", async () => {
    const res = await request(app).get(`${URL}?canal=delivery`);
    expect(res.status).toBe(200);
    expect(res.body.canal).toBe("delivery");
    expect(carregarPratosComCusto).toHaveBeenCalledWith(expect.anything(), "DELIVERY");
    expect(carregarPratosDoSalaoComCusto).not.toHaveBeenCalled();
    expect(db.agileSaleItem.groupBy).not.toHaveBeenCalled();
    // R$ 60 no pedido × 50% que chega ao caixa = R$ 30 por unidade; custo R$ 15 → CMV 50%.
    expect(res.body.pratos[0]).toMatchObject({ dishId: "d1", porcoesNoMes: 20, precoVenda: 30, receitaNoMes: 600 });
    expect(res.body.cmvMedioPct).toBeCloseTo(50);
  });

  test("diz o quanto dos pedidos já tem itens e o que ficou sem prato ou sem ficha", async () => {
    const res = await request(app).get(`${URL}?canal=delivery`);
    expect(res.body.delivery).toMatchObject({
      pedidosNoPeriodo: 30, pedidosComItens: 2, unidadesVendidas: 27, unidadesSemPrato: 4, unidadesSemFicha: 3, razaoLiquida: 0.5,
      itensSemPrato: [{ name: "Suco", quantity: 4 }],
    });
  });

  test("o período dos itens são 30 dias fechados no relógio que a 99 grava", async () => {
    const res = await request(app).get(`${URL}?canal=delivery`);
    const { where } = db.noventaNoveSaleItem.findMany.mock.calls[0][0];
    expect(where.orderDate.gte.toISOString()).toBe(`${res.body.periodoDoVolume.de}T00:00:00.000Z`);
    expect(where.orderDate.lt.toISOString()).toBe(`${res.body.hoje}T00:00:00.000Z`);
  });

  test("sem permissão de custos não consulta o delivery", async () => {
    vi.mocked(userHasPermission).mockResolvedValue(false);
    const res = await request(app).get(`${URL}?canal=delivery`);
    expect(res.status).toBe(403);
    expect(db.noventaNoveSaleItem.findMany).not.toHaveBeenCalled();
  });

  test("canal desconhecido cai no salão", async () => {
    const res = await request(app).get(`${URL}?canal=ifood`);
    expect(res.body.canal).toBe("salao");
    expect(res.body.delivery).toBeUndefined();
  });
});
