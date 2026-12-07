// Cardápio e extras: o rascunho das linhas, o que falta e o que vai ao servidor.
import type { ItemDoEvento, ItemParaSalvar, TipoDeItem } from "../../../api/reservationEvents";
import type { PratoEncontrado } from "../../../api/reservations";
import { moneyToMasked, numeroBr } from "../../../utils/format";

export type LinhaDoEvento = { chave: string; kind: TipoDeItem; dishId: string | null; descricao: string; quantidade: string; preco: string };

let sequencia = 0;
const novaChave = () => `i${(sequencia += 1)}`;

export const linhasDosItens = (itens: ItemDoEvento[]): LinhaDoEvento[] => itens.map((i) => ({
  chave: novaChave(), kind: i.kind, dishId: i.dishId, descricao: i.description,
  quantidade: String(i.quantity).replace(".", ","), preco: moneyToMasked(i.unitPrice),
}));

export const linhaNova = (kind: TipoDeItem): LinhaDoEvento => ({ chave: novaChave(), kind, dishId: null, descricao: "", quantidade: "1", preco: "" });

/** Prato escolhido na busca entra no cardápio, coberto pelo valor por pessoa. */
export const linhaDoPrato = (prato: PratoEncontrado): LinhaDoEvento => ({ ...linhaNova("CARDAPIO"), dishId: prato.id, descricao: prato.name });

export const nomeDaLinha = (kind: TipoDeItem, n: number) => (kind === "EXTRA" ? `extra ${n}` : `item ${n} do cardápio`);

export function oQueFaltaNosItens(linhas: LinhaDoEvento[], editaValores: boolean): string | null {
  const contadas = { CARDAPIO: 0, EXTRA: 0 };
  for (const l of linhas) {
    contadas[l.kind] += 1;
    if (l.kind === "EXTRA" && !editaValores) continue;
    const nome = nomeDaLinha(l.kind, contadas[l.kind]);
    const onde = nome.charAt(0).toUpperCase() + nome.slice(1);
    if (!l.dishId && !l.descricao.trim()) return `${onde}: informe a descrição.`;
    if (numeroBr(l.quantidade) <= 0) return `${onde}: informe a quantidade.`;
    if (l.kind === "EXTRA" && !l.preco) return `${onde}: informe o preço (0,00 se for cortesia).`;
  }
  return null;
}

/** Cardápio primeiro, extras depois. Quem não edita valores envia só o cardápio: os extras ficam como estão. */
export function itensParaEnvio(linhas: LinhaDoEvento[], editaValores: boolean): ItemParaSalvar[] {
  const ordenadas = [...linhas.filter((l) => l.kind === "CARDAPIO"), ...(editaValores ? linhas.filter((l) => l.kind === "EXTRA") : [])];
  return ordenadas.map((l) => ({
    kind: l.kind, dishId: l.dishId, description: l.descricao.trim() || null, quantity: numeroBr(l.quantidade),
    unitPrice: l.kind === "EXTRA" ? numeroBr(l.preco) : null,
  }));
}
