import "express-async-errors";
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../../config/database.js", () => ({
  prisma: {
    purchaseItem: { findMany: vi.fn() },
    product: { findUnique: vi.fn(), findMany: vi.fn() },
    dish: { findMany: vi.fn() },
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
