import "express-async-errors";
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../../config/database.js", () => ({
  prisma: {
    purchaseItem: { findMany: vi.fn() },
    product: { findUnique: vi.fn(), findMany: vi.fn() },
    dish: { findMany: vi.fn() },
    agileProdutoPrato: { findMany: vi.fn() },
    agileSaleItem: { groupBy: vi.fn() },
  },
}));
vi.mock("../../security/security-utils.js", () => ({ requireMenuPermission: vi.fn() }));
vi.mock("../../security/menu-permissions.js", () => ({ userHasPermission: vi.fn() }));

import { prisma } from "../../../config/database.js";
import { requireMenuPermission } from "../../security/security-utils.js";
import { userHasPermission } from "../../security/menu-permissions.js";
import { registrarRotasDeInsumos } from "../insumos-radar.routes.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const router = express.Router();
registrarRotasDeInsumos(router);
const app = express();
app.use("/dishes", router);
app.use((_e: unknown, _q: express.Request, res: express.Response, _n: express.NextFunction) => { res.status(500).json({ message: "erro" }); });

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requireMenuPermission).mockResolvedValue({ id: "u1" } as never);
  vi.mocked(userHasPermission).mockResolvedValue(true);
  // Sem venda ligada a prato, salvo quando o teste diz o contrário.
  db.agileProdutoPrato.findMany.mockResolvedValue([]);
  db.agileSaleItem.groupBy.mockResolvedValue([]);
});

describe("permissão de custos", () => {
  test.each(["/dishes/insumos/radar", "/dishes/insumos/simulacao?de=a&para=b", "/dishes/insumos/a/sugestoes"])(
    "%s responde 403 sem inventory-costs e não consulta o banco", async (url) => {
      vi.mocked(userHasPermission).mockResolvedValue(false);
      const res = await request(app).get(url);
      expect(res.status).toBe(403);
      expect(db.purchaseItem.findMany).not.toHaveBeenCalled();
      expect(db.product.findUnique).not.toHaveBeenCalled();
    });
  test("sem sessão, não passa", async () => {
    // O requireMenuPermission de verdade responde 401 sozinho antes de devolver null.
    vi.mocked(requireMenuPermission).mockImplementation((async (_q: unknown, res: express.Response) => {
      res.status(401).json({ message: "sem sessão" });
      return null;
    }) as never);
    const res = await request(app).get("/dishes/insumos/radar");
    expect(res.status).toBe(401);
    expect(db.purchaseItem.findMany).not.toHaveBeenCalled();
  });
});

describe("GET /insumos/simulacao", () => {
  test("fator inválido é 400", async () => {
    expect((await request(app).get("/dishes/insumos/simulacao?de=a&para=b&fator=99")).status).toBe(400);
  });
  test("o mesmo insumo nos dois lados é 400", async () => {
    const res = await request(app).get("/dishes/insumos/simulacao?de=a&para=a");
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/diferente/);
  });
  test("responde o custo de cada lado, a fonte do custo e quantas fichas usam o insumo", async () => {
    const produto = (id: string, custo: number) => ({ id, name: id.toUpperCase(), unit: "KG", stockUnit: "KG", inventoryStock: { averageCost: custo }, conversions: [] });
    db.product.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => produto(where.id, where.id === "a" ? 50 : 30));
    db.dish.findMany.mockResolvedValue([]);
    const res = await request(app).get("/dishes/insumos/simulacao?de=a&para=b");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ de: { custo: 50, unit: "KG" }, para: { custo: 30 }, fonteDoCusto: "ESTOQUE", fichasQueUsam: 0, fichas: [] });
  });
  test("produto inexistente é 404", async () => {
    db.product.findUnique.mockResolvedValue(null);
    expect((await request(app).get("/dishes/insumos/simulacao?de=a&para=b")).status).toBe(404);
  });

  describe("economia por mês", () => {
    const produto = (id: string, custo: number) => ({ id, name: id.toUpperCase(), unit: "KG", stockUnit: "KG", inventoryStock: { averageCost: custo }, conversions: [] });
    const prato = (id: string, menu: string) => ({
      id, name: `Prato ${id}`, yieldQty: 1, menu, alsoMenu: null,
      items: [{ productId: "a", quantity: 0.2, unit: "KG", wasteFactor: 0, menu, product: produto("a", 50) }],
    });
    beforeEach(() => {
      db.product.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => produto(where.id, where.id === "a" ? 50 : 30));
    });

    test("multiplica a diferença por porção pelas porções vendidas no salão nos últimos 30 dias", async () => {
      db.dish.findMany.mockResolvedValue([prato("d1", "CARDAPIO")]);
      db.agileProdutoPrato.findMany.mockResolvedValue([{ productCode: "10", dishId: "d1" }]);
      db.agileSaleItem.groupBy.mockResolvedValue([{ productCode: "10", _sum: { quantity: 25 } }]);
      const res = await request(app).get("/dishes/insumos/simulacao?de=a&para=b");
      expect(res.status).toBe(200);
      expect(res.body.fichas[0]).toMatchObject({ dishId: "d1", porcoesNoMes: 25 });
      expect(res.body.fichas[0].diferenca).toBeCloseTo(-4);
      expect(res.body.fichas[0].efeitoNoMes).toBeCloseTo(-100);
      expect(res.body.volume).toMatchObject({ dias: 30, efeitoNoMes: expect.closeTo(-100), fichasComVolume: 1, fichasSemVolume: 0 });
    });

    test("conta só venda RECEBIDA, só dos produtos vinculados e só até ontem (hoje está incompleto)", async () => {
      db.dish.findMany.mockResolvedValue([prato("d1", "CARDAPIO")]);
      db.agileProdutoPrato.findMany.mockResolvedValue([{ productCode: "10", dishId: "d1" }]);
      db.agileSaleItem.groupBy.mockResolvedValue([]);
      const res = await request(app).get("/dishes/insumos/simulacao?de=a&para=b");
      const consulta = db.agileSaleItem.groupBy.mock.calls[0][0];
      expect(consulta.where).toMatchObject({ saleStatus: "RECEBIDA", productCode: { in: ["10"] } });
      expect(consulta.where.movementDate.lt.toISOString().slice(0, 10)).toBe(res.body.volume.hoje);
      const dias = (consulta.where.movementDate.lt.getTime() - consulta.where.movementDate.gte.getTime()) / 86_400_000;
      expect(dias).toBe(30);
      expect(res.body.volume.ate < res.body.volume.hoje).toBe(true);
    });

    test("ficha do delivery e prato sem venda ligada ficam sem volume, e a tela é avisada", async () => {
      db.dish.findMany.mockResolvedValue([prato("d1", "DELIVERY"), prato("d2", "CARDAPIO")]);
      db.agileProdutoPrato.findMany.mockResolvedValue([{ productCode: "10", dishId: "d1" }]);
      db.agileSaleItem.groupBy.mockResolvedValue([{ productCode: "10", _sum: { quantity: 25 } }]);
      const res = await request(app).get("/dishes/insumos/simulacao?de=a&para=b");
      expect(res.body.fichas.map((f: { porcoesNoMes: number | null }) => f.porcoesNoMes)).toEqual([null, null]);
      expect(res.body.volume).toMatchObject({ efeitoNoMes: 0, fichasComVolume: 0, fichasSemVolume: 2 });
    });

    test("só ficha de delivery: não consulta vínculo nem vendas", async () => {
      db.dish.findMany.mockResolvedValue([prato("d1", "DELIVERY")]);
      const res = await request(app).get("/dishes/insumos/simulacao?de=a&para=b");
      expect(res.status).toBe(200);
      expect(db.agileProdutoPrato.findMany).not.toHaveBeenCalled();
      expect(res.body.volume).toMatchObject({ fichasComVolume: 0, fichasSemVolume: 1 });
    });

    test("sem nenhum vínculo não consulta as vendas", async () => {
      db.dish.findMany.mockResolvedValue([prato("d1", "CARDAPIO")]);
      db.agileProdutoPrato.findMany.mockResolvedValue([]);
      const res = await request(app).get("/dishes/insumos/simulacao?de=a&para=b");
      expect(res.status).toBe(200);
      expect(db.agileSaleItem.groupBy).not.toHaveBeenCalled();
    });
  });
});

describe("GET /insumos/radar", () => {
  test("usa o preço convertido para a unidade do estoque quando a compra foi convertida", async () => {
    const hoje = new Date();
    const dias = (n: number) => new Date(hoje.getTime() - n * 86_400_000);
    const item = (n: number, preco: number) => ({
      productId: "p1", unit: "CX", quantity: 1, unitPrice: preco * 10, convertedUnit: "KG", convertedQuantity: 10,
      convertedUnitPrice: preco, conversionMissing: false,
      purchase: { purchaseDate: dias(n) }, product: { name: "ALCATRA", category: { name: "CARNES E AVES" } },
    });
    db.purchaseItem.findMany.mockResolvedValue([item(80, 50), item(60, 50), item(5, 60)]);
    const res = await request(app).get("/dishes/insumos/radar");
    expect(res.status).toBe(200);
    expect(res.body.linhas[0]).toMatchObject({ unit: "KG", situacao: "SUBIU" });
    expect(res.body.linhas[0].precoRecente).toBeCloseTo(60);
    expect(res.body.periodo.recente.ate).toBe(res.body.hoje);
    expect(res.body.periodo.base.ate < res.body.periodo.recente.de).toBe(true);
  });
});
