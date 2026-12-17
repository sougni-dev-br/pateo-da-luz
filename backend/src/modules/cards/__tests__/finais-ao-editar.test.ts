import { describe, expect, test, vi } from "vitest";

vi.mock("../../../config/database.js", () => ({ prisma: {} }));
import { finaisAoEditar } from "../cards.service.js";

describe("finaisAoEditar", () => {
  test("cada parcela volta para o cartão que tinha", () => {
    expect(finaisAoEditar({ "1": "fisico", "2": "virtual", "3": "fisico" }, "fisico", 3, 3)).toEqual({ "1": "fisico", "2": "virtual", "3": "fisico" });
  });
  test("parcelas novas herdam o cartão da primeira", () => {
    expect(finaisAoEditar({ "1": "virtual", "2": "fisico" }, "virtual", 2, 4)).toEqual({ "1": "virtual", "2": "fisico", "3": "virtual", "4": "virtual" });
  });
  test("menos parcelas: sobra só o que existe (o sync ignora o excedente)", () => {
    expect(Object.keys(finaisAoEditar({ "1": "a", "2": "b", "3": "c" }, "a", 3, 2)).length).toBe(3);
  });
  test("sem cartão anterior, nada é inventado", () => {
    expect(finaisAoEditar({}, null, 0, 3)).toEqual({});
  });
});
