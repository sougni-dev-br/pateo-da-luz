import { describe, expect, test } from "vitest";
import { montarVolumeDoDelivery, type ItemVendido, type ListagemDa99 } from "../insumos-viloes-delivery.js";

const listagem = (over: Partial<ListagemDa99> = {}): ListagemDa99 => ({
  dishId: "d1", deliveryStoreId: "lp", externalItemId: "A1", externalName: "Salada Caesar", price: 40, isActive: true, ...over,
});
const item = (over: Partial<ItemVendido> = {}): ItemVendido => ({
  deliveryStoreId: "lp", appItemId: "A1", name: "Salada Caesar", quantity: 1, unitPriceCents: 5000, ...over,
});
const razoes = { porLoja: new Map<string, number | null>([["lp", 0.6], ["pz", 0.5]]), plataforma: 0.55 };

describe("montarVolumeDoDelivery", () => {
  test("soma as unidades e usa o preço do pedido vezes o que a loja de fato recebe", () => {
    const r = montarVolumeDoDelivery([item({ quantity: 2 }), item({ quantity: 1, unitPriceCents: 4000 })], [listagem()], razoes);
    const d1 = r.porPrato.get("d1")!;
    expect(d1.unidades).toBe(3);
    // (2 × 50 + 1 × 40) × 0,6 ÷ 3
    expect(d1.precoRecebido).toBeCloseTo(28);
    expect(r.unidadesVendidas).toBe(3);
    expect(r.itensSemPrato).toEqual([]);
  });

  test("o mesmo prato em duas lojas pondera cada uma pela sua razão", () => {
    const r = montarVolumeDoDelivery(
      [item(), item({ deliveryStoreId: "pz", appItemId: "B1" })],
      [listagem(), listagem({ deliveryStoreId: "pz", externalItemId: "B1" })],
      razoes,
    );
    expect(r.porPrato.get("d1")!.precoRecebido).toBeCloseTo((50 * 0.6 + 50 * 0.5) / 2);
  });

  test("pedido sem preço no item usa o preço da listagem da loja e avisa", () => {
    const r = montarVolumeDoDelivery([item({ unitPriceCents: -1 })], [listagem()], razoes);
    expect(r.porPrato.get("d1")!.precoRecebido).toBeCloseTo(40 * 0.6);
    expect(r.unidadesComPrecoDoCardapio).toBe(1);
  });

  test("item de graça entra como receita zero, não pelo preço cheio", () => {
    const r = montarVolumeDoDelivery([item(), item({ unitPriceCents: 0 })], [listagem()], razoes);
    expect(r.porPrato.get("d1")!.precoRecebido).toBeCloseTo((50 * 0.6) / 2);
    expect(r.unidadesComPrecoDoCardapio).toBe(0);
  });

  test("listagem fora do cardápio não disputa com a que está no ar", () => {
    const r = montarVolumeDoDelivery(
      [item({ appItemId: null })],
      [listagem({ dishId: "velho", externalItemId: "A0", isActive: false }), listagem()],
      razoes,
    );
    expect([...r.porPrato.keys()]).toEqual(["d1"]);
  });

  test("o nome na própria loja vence o código de outra loja", () => {
    const r = montarVolumeDoDelivery(
      [item({ deliveryStoreId: "pz", appItemId: "A1", name: "Lasanha." })],
      [listagem(), listagem({ dishId: "lasanha", deliveryStoreId: "pz", externalItemId: "B9", externalName: "Lasanha" })],
      razoes,
    );
    expect([...r.porPrato.keys()]).toEqual(["lasanha"]);
  });

  test("loja sem razão própria usa a da plataforma; sem nenhuma, o preço fica desconhecido", () => {
    const semLoja = montarVolumeDoDelivery([item()], [listagem()], { porLoja: new Map(), plataforma: 0.55 });
    expect(semLoja.porPrato.get("d1")!.precoRecebido).toBeCloseTo(27.5);
    const semNada = montarVolumeDoDelivery([item()], [listagem()], { porLoja: new Map(), plataforma: null });
    expect(semNada.porPrato.get("d1")).toEqual({ unidades: 1, precoRecebido: null });
  });

  test("casa pelo código em outra loja quando todas apontam para o mesmo prato", () => {
    const r = montarVolumeDoDelivery([item({ deliveryStoreId: "nova" })], [listagem(), listagem({ deliveryStoreId: "pz" })], razoes);
    expect(r.porPrato.get("d1")!.unidades).toBe(1);
  });

  test("sem código, casa pelo nome (sem acento nem caixa) só quando o nome é de um prato só", () => {
    const um = montarVolumeDoDelivery([item({ appItemId: null, name: "SALADA  CÉSAR" })], [listagem({ externalName: "Salada Cesar" })], razoes);
    expect(um.porPrato.get("d1")!.unidades).toBe(1);
    const dois = montarVolumeDoDelivery(
      [item({ appItemId: null, deliveryStoreId: "x" })],
      [listagem(), listagem({ dishId: "d2", externalItemId: "A2", deliveryStoreId: "pz" })],
      razoes,
    );
    expect(dois.porPrato.size).toBe(0);
    expect(dois.itensSemPrato).toEqual([{ name: "Salada Caesar", quantity: 1 }]);
  });

  test("na própria loja o nome decide antes do das outras lojas", () => {
    const r = montarVolumeDoDelivery(
      [item({ appItemId: null })],
      [listagem(), listagem({ dishId: "d2", externalItemId: "A2", deliveryStoreId: "pz" })],
      razoes,
    );
    expect([...r.porPrato.keys()]).toEqual(["d1"]);
  });

  test("itens sem prato vêm somados por nome, os mais vendidos primeiro", () => {
    const solto = (name: string, quantity: number) => item({ appItemId: "zz", name, quantity });
    const r = montarVolumeDoDelivery([solto("Suco", 1), solto("Brownie", 3), solto("Suco", 5)], [], razoes);
    expect(r.itensSemPrato).toEqual([{ name: "Suco", quantity: 6 }, { name: "Brownie", quantity: 3 }]);
    expect(r.unidadesVendidas).toBe(9);
  });
});
