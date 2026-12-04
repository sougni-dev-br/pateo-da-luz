import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../../../../config/database.js", () => ({
  prisma: {
    noventaNoveSale: { findMany: vi.fn(), count: vi.fn(), update: vi.fn() },
    noventaNoveSaleItem: { createMany: vi.fn() },
    $transaction: vi.fn(),
  },
}));
vi.mock("../noventa-nove-http-client.js", async () => {
  const real = await vi.importActual<typeof import("../noventa-nove-http-client.js")>("../noventa-nove-http-client.js");
  return { NoventaNoveApiException: real.NoventaNoveApiException, callNoventaNoveShop: vi.fn() };
});

import { prisma } from "../../../../../config/database.js";
import { NoventaNoveApiException } from "../noventa-nove-http-client.js";
import { extrairItensDoPedido, importarItensPendentes } from "../noventa-nove-itens.service.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;

const erro = (over: Partial<ConstructorParameters<typeof NoventaNoveApiException>[0]>) =>
  new NoventaNoveApiException({ status: 200, errno: 1, message: "falhou", detail: null, isAuthError: false, isRateLimit: false, ...over });

describe("extrairItensDoPedido", () => {
  test("lê nome, quantidade, preços e adicionais, na ordem", () => {
    const itens = extrairItensDoPedido({
      order_items: [
        { app_item_id: "LP-001", name: "Salada Caesar", amount: 2, sku_price: 4990, total_price: 9980, sub_item_list: [{ name: "Bacon", content_name: "Extras", amount: 1, sku_price: 500 }] },
        { name: "Suco", amount: "1", sku_price: 1000 },
      ],
    });
    expect(itens).toEqual([
      { itemSeq: 0, appItemId: "LP-001", name: "Salada Caesar", quantity: 2, unitPriceCents: 4990, totalPriceCents: 9980, subItems: [{ name: "Bacon", group: "Extras", quantity: 1, unitPriceCents: 500 }] },
      { itemSeq: 1, appItemId: null, name: "Suco", quantity: 1, unitPriceCents: 1000, totalPriceCents: 1000, subItems: null },
    ]);
  });

  test("descarta item sem nome ou com quantidade inválida sem derrubar os outros", () => {
    const itens = extrairItensDoPedido({ order_items: [{ amount: 1, sku_price: 100 }, { name: "Zerado", amount: 0 }, { name: "Bom", amount: 1, sku_price: 100 }, null] });
    expect(itens.map((i) => i.name)).toEqual(["Bom"]);
    expect(itens[0]!.itemSeq).toBe(0);
  });

  test("pedido sem lista de itens vira lista vazia", () => {
    expect(extrairItensDoPedido(null)).toEqual([]);
    expect(extrairItensDoPedido({})).toEqual([]);
    expect(extrairItensDoPedido({ order_items: "x" })).toEqual([]);
  });

  test("preço não informado vira -1, diferente do item de graça", () => {
    const itens = extrairItensDoPedido({ order_items: [{ name: "Sem preço", amount: 2 }, { name: "Brinde", amount: 1, sku_price: 0 }] });
    expect(itens.map((i) => [i.unitPriceCents, i.totalPriceCents])).toEqual([[-1, 0], [0, 0]]);
  });

  test("não guarda dados do cliente: só o que foi vendido", () => {
    const itens = extrairItensDoPedido({ receiver: { name: "Fulano", phone: "1" }, order_items: [{ name: "Prato", amount: 1, sku_price: 100 }] });
    expect(JSON.stringify(itens)).not.toMatch(/Fulano/);
  });
});

describe("importarItensPendentes", () => {
  const pedido = (n: number) => ({ id: `s${n}`, deliveryStoreId: "loja1", externalOrderId: `o${n}`, orderDate: new Date("2026-11-20T15:00:00Z"), deliveryStore: { externalId: "app-1" } });
  let pendentes: ReturnType<typeof pedido>[];
  const opcoes = (extra = {}) => ({ orcamentoMs: 60_000, desdeDias: 90, intervaloMs: 0, dormir: async () => {}, ...extra });

  beforeEach(() => {
    vi.resetAllMocks();
    pendentes = [pedido(1), pedido(2)];
    // Cada gravação marca o pedido como lido: ele sai da fila.
    db.noventaNoveSale.findMany.mockImplementation(async ({ where }: { where: { id: { notIn: string[] }; deliveryStoreId: { notIn: string[] } } }) =>
      pendentes.filter((p) => !where.id.notIn.includes(p.id) && !where.deliveryStoreId.notIn.includes(p.deliveryStoreId)));
    db.noventaNoveSale.count.mockImplementation(async () => pendentes.length);
    db.noventaNoveSale.update.mockImplementation(({ where }: { where: { id: string } }) => { pendentes = pendentes.filter((p) => p.id !== where.id); return {}; });
    db.noventaNoveSaleItem.createMany.mockResolvedValue({ count: 1 });
    db.$transaction.mockImplementation(async (ops: unknown[]) => Promise.all(ops));
  });

  test("grava os itens, marca o pedido como lido e acaba quando a fila esvazia", async () => {
    const buscarDetalhe = vi.fn().mockResolvedValue({ order_items: [{ name: "Prato", amount: 2, sku_price: 5000 }] });
    const r = await importarItensPendentes(opcoes({ buscarDetalhe }));
    expect(r).toMatchObject({ pedidosLidos: 2, itensGravados: 2, falhas: 0, pendentesRestantes: 0, parouPor: "ACABOU" });
    expect(buscarDetalhe).toHaveBeenCalledWith(expect.objectContaining({ externalOrderId: "o1", appShopId: "app-1" }));
    expect(db.noventaNoveSaleItem.createMany).toHaveBeenCalledWith(expect.objectContaining({ skipDuplicates: true, data: [expect.objectContaining({ externalOrderId: "o1", name: "Prato", quantity: 2 })] }));
  });

  test("pedido sem itens também fica marcado como lido (não volta toda rodada)", async () => {
    const r = await importarItensPendentes(opcoes({ buscarDetalhe: vi.fn().mockResolvedValue({ order_items: [] }) }));
    expect(r).toMatchObject({ pedidosLidos: 2, itensGravados: 0, pendentesRestantes: 0 });
  });

  test("detalhe em formato inesperado não marca o pedido como lido", async () => {
    const buscarDetalhe = vi.fn().mockResolvedValueOnce({ itens: [] }).mockResolvedValueOnce({ order_items: [{ titulo: "x" }] });
    const r = await importarItensPendentes(opcoes({ buscarDetalhe }));
    expect(r).toMatchObject({ pedidosLidos: 0, falhas: 2, pendentesRestantes: 2 });
    expect(db.noventaNoveSale.update).not.toHaveBeenCalled();
  });

  test("falha em um pedido não pára os outros e ele continua pendente", async () => {
    const buscarDetalhe = vi.fn().mockRejectedValueOnce(erro({})).mockResolvedValue({ order_items: [{ name: "Prato", amount: 1, sku_price: 100 }] });
    const r = await importarItensPendentes(opcoes({ buscarDetalhe }));
    expect(r).toMatchObject({ pedidosLidos: 1, falhas: 1, pendentesRestantes: 1, parouPor: "ACABOU" });
  });

  test("limite da 99: espera e tenta de novo; se persistir, pára sem marcar nada", async () => {
    const dormir = vi.fn().mockResolvedValue(undefined);
    const buscarDetalhe = vi.fn().mockRejectedValue(erro({ isRateLimit: true, errno: 10005 }));
    const r = await importarItensPendentes(opcoes({ buscarDetalhe, dormir }));
    expect(r).toMatchObject({ pedidosLidos: 0, parouPor: "LIMITE_DA_99", pendentesRestantes: 2 });
    expect(buscarDetalhe).toHaveBeenCalledTimes(3);
    expect(dormir).toHaveBeenCalled();
  });

  test("espera a janela de 20 s da 99 antes de tentar de novo", async () => {
    const dormir = vi.fn().mockResolvedValue(undefined);
    const buscarDetalhe = vi.fn().mockRejectedValue(erro({ isRateLimit: true, errno: 10005 }));
    await importarItensPendentes(opcoes({ buscarDetalhe, dormir }));
    expect(dormir).toHaveBeenCalledWith(21_000);
  });

  test("loja sem autorização é pulada e as outras seguem; a rodada não passa por limpa", async () => {
    pendentes = [{ ...pedido(1), deliveryStoreId: "ruim" }, pedido(2), pedido(3)];
    const buscarDetalhe = vi.fn().mockImplementation(async (p: { deliveryStoreId: string }) => {
      if (p.deliveryStoreId === "ruim") throw erro({ isAuthError: true });
      return { order_items: [{ name: "Prato", amount: 1, sku_price: 100 }] };
    });
    const r = await importarItensPendentes(opcoes({ buscarDetalhe }));
    expect(r).toMatchObject({ pedidosLidos: 2, parouPor: "AUTENTICACAO", pendentesRestantes: 1 });
  });

  test("pedidos que sempre falham não escondem os que vêm depois deles", async () => {
    pendentes = Array.from({ length: 5 }, (_, i) => pedido(i + 1));
    const buscarDetalhe = vi.fn().mockImplementation(async (p: { externalOrderId: string }) => {
      if (["o1", "o2", "o3"].includes(p.externalOrderId)) throw erro({});
      return { order_items: [] };
    });
    const r = await importarItensPendentes(opcoes({ buscarDetalhe }));
    expect(r).toMatchObject({ pedidosLidos: 2, falhas: 3, pendentesRestantes: 3, parouPor: "ACABOU" });
  });

  test("cede a vez quando um sync está rodando", async () => {
    const buscarDetalhe = vi.fn();
    const r = await importarItensPendentes(opcoes({ buscarDetalhe, sincronizando: () => true }));
    expect(r.parouPor).toBe("SYNC");
    expect(buscarDetalhe).not.toHaveBeenCalled();
  });

  test("respeita o orçamento de tempo", async () => {
    let agora = 0;
    pendentes = [pedido(1), pedido(2), pedido(3)];
    const buscarDetalhe = vi.fn().mockImplementation(async () => { agora += 1000; return { order_items: [] }; });
    const r = await importarItensPendentes(opcoes({ orcamentoMs: 1500, buscarDetalhe, agora: () => agora }));
    expect(r.parouPor).toBe("TEMPO");
    expect(r.pedidosLidos).toBe(2);
    expect(r.pendentesRestantes).toBe(1);
  });
});

describe("importarItensGuardado", () => {
  test("só roda uma importação por vez e libera a trava ao terminar", async () => {
    const { importarItensGuardado, importacaoDeItensEmAndamento } = await import("../noventa-nove-itens.service.js");
    db.noventaNoveSale.findMany.mockResolvedValue([]);
    db.noventaNoveSale.count.mockResolvedValue(0);
    const base = { orcamentoMs: 1000, desdeDias: 90, intervaloMs: 0, dormir: async () => {} };
    const primeira = importarItensGuardado(base);
    expect(importacaoDeItensEmAndamento()).toBe(true);
    expect(await importarItensGuardado(base)).toBeNull();
    expect(await primeira).toMatchObject({ parouPor: "ACABOU" });
    expect(importacaoDeItensEmAndamento()).toBe(false);
  });
});
