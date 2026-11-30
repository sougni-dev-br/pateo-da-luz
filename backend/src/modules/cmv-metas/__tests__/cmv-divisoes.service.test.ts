import { beforeEach, describe, expect, test, vi } from "vitest";

const tx = { cmvDivisaoRegra: { findUnique: vi.fn(), upsert: vi.fn() } };
vi.mock("../../../config/database.js", () => ({
  prisma: {
    $transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
    product: { findUnique: vi.fn() },
    subcategory: { findUnique: vi.fn() },
    category: { findUnique: vi.fn() },
    dRECategory: { findUnique: vi.fn() },
    cmvDivisaoRegra: { findUnique: vi.fn(), delete: vi.fn() },
  },
}));
vi.mock("../../cmv-real/cmv-purchase-base.service.js", () => ({ cmvPurchasePredicate: () => ({}) }));

import { prisma } from "../../../config/database.js";
import { RegraInvalidaError, removerRegra, salvarRegra, SemPermissaoParaEditarRegraError } from "../cmv-divisoes.service.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const entrada = { nivel: "CATEGORIA", referenciaId: "carnes", cotas: { BUFFET: 70, COZINHA: 30 }, userId: "u1", podeEditar: true };

beforeEach(() => {
  vi.clearAllMocks();
  db.category.findUnique.mockResolvedValue({ id: "carnes" });
  tx.cmvDivisaoRegra.findUnique.mockResolvedValue(null);
  tx.cmvDivisaoRegra.upsert.mockResolvedValue({ id: "r1" });
});

describe("salvarRegra", () => {
  test("recusa nível desconhecido, percentuais que não somam 100 e item que não existe, sem gravar", async () => {
    await expect(salvarRegra({ ...entrada, nivel: "SETOR" })).rejects.toBeInstanceOf(RegraInvalidaError);
    await expect(salvarRegra({ ...entrada, cotas: { BUFFET: 70 } })).rejects.toThrow("somam 70");
    db.category.findUnique.mockResolvedValue(null);
    await expect(salvarRegra(entrada)).rejects.toThrow("não foi encontrado");
    expect(tx.cmvDivisaoRegra.upsert).not.toHaveBeenCalled();
  });

  test("grava as cinco cotas (as que faltam como zero) e devolve a regra de antes", async () => {
    tx.cmvDivisaoRegra.findUnique.mockResolvedValue({ referenciaId: "carnes", cozinha: 50, buffet: 50, pizzaria: 0, bar: 0, delivery: 0 });
    const { anterior } = await salvarRegra(entrada);
    const { create, update, where } = tx.cmvDivisaoRegra.upsert.mock.calls[0][0];
    expect(where).toEqual({ nivel_referenciaId: { nivel: "CATEGORIA", referenciaId: "carnes" } });
    expect(update).toEqual({ cozinha: 30, buffet: 70, pizzaria: 0, bar: 0, delivery: 0, updatedById: "u1" });
    expect(create).toMatchObject({ nivel: "CATEGORIA", referenciaId: "carnes", buffet: 70 });
    expect(anterior?.cotas).toEqual({ COZINHA: 50, BUFFET: 50, PIZZARIA: 0, BAR: 0, DELIVERY: 0 });
  });

  test("sem permissão de editar, cria regra nova mas não troca a que já existe", async () => {
    await salvarRegra({ ...entrada, podeEditar: false });
    expect(tx.cmvDivisaoRegra.upsert).toHaveBeenCalledOnce();
    tx.cmvDivisaoRegra.findUnique.mockResolvedValue({ referenciaId: "carnes", cozinha: 50, buffet: 50, pizzaria: 0, bar: 0, delivery: 0 });
    await expect(salvarRegra({ ...entrada, podeEditar: false })).rejects.toBeInstanceOf(SemPermissaoParaEditarRegraError);
    expect(tx.cmvDivisaoRegra.upsert).toHaveBeenCalledOnce();
  });

  test("confere o item no cadastro certo para cada nível", async () => {
    db.product.findUnique.mockResolvedValue({ id: "p1" });
    await salvarRegra({ ...entrada, nivel: "PRODUTO", referenciaId: "p1" });
    expect(db.product.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "p1" } }));
    db.dRECategory.findUnique.mockResolvedValue({ id: "d1" });
    await salvarRegra({ ...entrada, nivel: "CATEGORIA_DRE", referenciaId: "d1", cotas: { BAR: 100 } });
    expect(db.dRECategory.findUnique).toHaveBeenCalled();
  });
});

describe("removerRegra", () => {
  test("devolve null quando não existe e, quando existe, apaga e devolve como estava", async () => {
    db.cmvDivisaoRegra.findUnique.mockResolvedValueOnce(null);
    expect(await removerRegra("x")).toBeNull();
    db.cmvDivisaoRegra.findUnique.mockResolvedValueOnce({ id: "r1", nivel: "PRODUTO", referenciaId: "p1", cozinha: 0, buffet: 0, pizzaria: 0, bar: 100, delivery: 0 });
    expect(await removerRegra("r1")).toMatchObject({ id: "r1", cotas: { BAR: 100 } });
    expect(db.cmvDivisaoRegra.delete).toHaveBeenCalledWith({ where: { id: "r1" } });
  });
});
