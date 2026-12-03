import { describe, expect, test, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { definirColigacao } from "../eventos-coligacao.js";

// Coligação marcada à mão. Nomes fictícios: o repositório é público.
const ed = (id: string, datas: string[], coalitionId: string | null = null) => ({ id, title: `Evento ${id}`, coalitionId, days: datas.map((d) => ({ date: new Date(`${d}T00:00:00Z`) })) });

function bancoCom(escolhidas: unknown[]) {
  const tx = { eventEdition: { updateMany: vi.fn() } };
  const db = { eventEdition: { findMany: vi.fn().mockResolvedValue(escolhidas) }, $transaction: vi.fn(async (f: (t: unknown) => unknown) => f(tx)) };
  return { db: db as unknown as PrismaClient, tx };
}

describe("definir coligação", () => {
  test("dá o mesmo identificador aos escolhidos", async () => {
    const { db, tx } = bancoCom([ed("a", ["2025-10-01"]), ed("b", ["2025-10-01"])]);
    expect((await definirColigacao(db, "a", ["b"])).ok).toBe(true);
    const gravado = tx.eventEdition.updateMany.mock.calls[0][0];
    expect(gravado.where).toEqual({ id: { in: ["a", "b"] } });
    expect(gravado.data.coalitionId).toEqual(expect.any(String));
  });

  test("lista vazia desfaz a coligação inteira desta edição", async () => {
    const { db, tx } = bancoCom([ed("a", ["2025-10-01"], "col")]);
    await definirColigacao(db, "a", []);
    expect(tx.eventEdition.updateMany).toHaveBeenCalledWith({ where: { coalitionId: "col", id: { notIn: ["a"] } }, data: { coalitionId: null } });
    expect(tx.eventEdition.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["a"] } }, data: { coalitionId: null } });
  });

  test("aceita ligação indireta: A cruza B, e B cruza C", async () => {
    const { db } = bancoCom([ed("a", ["2025-10-01"]), ed("b", ["2025-10-01", "2025-10-02"]), ed("c", ["2025-10-02"])]);
    expect((await definirColigacao(db, "a", ["b", "c"])).ok).toBe(true);
  });

  test("não desfaz outra coligação por tabela", async () => {
    const { db, tx } = bancoCom([ed("a", ["2025-10-01"]), ed("c", ["2025-10-01"], "outra")]);
    vi.mocked(db.eventEdition.findMany).mockResolvedValueOnce([ed("a", ["2025-10-01"]), ed("c", ["2025-10-01"], "outra")] as never).mockResolvedValueOnce([{ title: "Evento d" }] as never);
    expect(await definirColigacao(db, "a", ["c"])).toMatchObject({ ok: false, status: 409, message: expect.stringContaining("Evento d") });
    expect(tx.eventEdition.updateMany).not.toHaveBeenCalled();
  });

  test("recusa evento sem dia em comum", async () => {
    const { db, tx } = bancoCom([ed("a", ["2025-10-01"]), ed("b", ["2025-11-01"])]);
    expect(await definirColigacao(db, "a", ["b"])).toMatchObject({ ok: false, status: 400 });
    expect(tx.eventEdition.updateMany).not.toHaveBeenCalled();
  });

  test("recusa edição que não existe", async () => {
    const { db } = bancoCom([ed("a", ["2025-10-01"])]);
    expect(await definirColigacao(db, "a", ["x"])).toMatchObject({ ok: false, status: 404 });
  });
});
