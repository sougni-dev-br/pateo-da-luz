import { describe, expect, test } from "vitest";
import { criarProtecao, type LinhaDeDelivery } from "../delivery-origins.js";

const linha = (parcial: Partial<LinhaDeDelivery>): LinhaDeDelivery => ({
  id: "3f0c1d2e-0000-4000-8000-000000000001",
  dia: "2026-04-10",
  sourcePlatform: "NOVENTA_NOVE",
  importBatchId: null,
  description: null,
  ...parcial
});

describe("criarProtecao", () => {
  test("integração protege o dia nos dois rótulos da mesma plataforma", () => {
    const protegido = criarProtecao([linha({ sourcePlatform: "NOVENTA_NOVE" })]);
    expect(protegido("2026-04-10", "99Food")).toBe(true);
    expect(protegido("2026-04-11", "99Food")).toBe(false);
    expect(protegido("2026-04-10", "Keeta")).toBe(false);
  });

  test("linha criada por planilha não é protegida", () => {
    const protegido = criarProtecao([linha({ sourcePlatform: "99Food", importBatchId: "lote-1" })]);
    expect(protegido("2026-04-10", "99Food")).toBe(false);
  });

  test("consolidado do mês do iFood protege o mês inteiro", () => {
    for (const consolidada of [
      linha({ id: "ifood-import-202609-214485", dia: "2026-09-30", sourcePlatform: "iFood" }),
      linha({ dia: "2026-09-30", sourcePlatform: "iFood", description: "Delivery iFood - Loja (consolidado do mes)" })
    ]) {
      const protegido = criarProtecao([consolidada]);
      expect(protegido("2026-09-02", "iFood")).toBe(true);
      expect(protegido("2026-10-02", "iFood")).toBe(false);
    }
  });

  test("lançamento sem plataforma ou de outra natureza não protege nada", () => {
    const protegido = criarProtecao([linha({ sourcePlatform: null })]);
    expect(protegido("2026-04-10", "99Food")).toBe(false);
  });
});
