// A conta refeita copia o desconto e a cortesia, mas o registro de quem os deu ficou na conta cancelada.
// Sem seguir essa ligação, a soma por atendente não fecha com Vendas.
import type { Prisma } from "@prisma/client";

import { prisma } from "../../../config/database.js";

type Item = { id: string; produtoId: string; lancadoEm: Date };
type Conta = { id: string; refeitoDeId: string | null; itens: Item[] };

/** A cópia do item guarda o produto e a hora do lançamento do original. */
const mesmoLancamento = (i: Item) => `${i.produtoId}:${i.lancadoEm.getTime()}`;

/** Completa os dois mapas com o que a conta (ou o item) não tem registro próprio, subindo até a conta original. */
export async function herdarAutores(
  contas: Conta[], doDesconto: ReadonlyMap<string, string>, daCortesia: ReadonlyMap<string, string>,
) {
  const descontos = new Map(doDesconto);
  const cortesias = new Map(daCortesia);
  let abertas = contas.filter((c) => c.refeitoDeId).map((c) => ({ conta: c, acima: c.refeitoDeId! }));
  while (abertas.length) {
    const ids = [...new Set(abertas.map((a) => a.acima))];
    const itensCortesia: Prisma.PdvPedido$itensArgs = { where: { cortesia: true }, select: { id: true, produtoId: true, lancadoEm: true } };
    const [antigas, ajustes] = await Promise.all([
      prisma.pdvPedido.findMany({ where: { id: { in: ids } }, select: { id: true, refeitoDeId: true, itens: itensCortesia } }),
      prisma.pdvAjusteAuditoria.findMany({
        where: { OR: [{ tipo: "DESCONTO", pedidoId: { in: ids } }, { tipo: "CORTESIA", item: { pedidoId: { in: ids } } }] },
        orderBy: [{ em: "asc" }, { id: "asc" }], select: { tipo: true, pedidoId: true, itemId: true, usuarioId: true },
      }),
    ]);
    const descontoDe = new Map(ajustes.filter((a) => a.tipo === "DESCONTO").map((a) => [a.pedidoId!, a.usuarioId]));
    const cortesiaDe = new Map(ajustes.filter((a) => a.tipo === "CORTESIA").map((a) => [a.itemId!, a.usuarioId]));
    const porId = new Map(antigas.map((a) => [a.id, a]));
    abertas = abertas.flatMap(({ conta, acima }) => {
      const antiga = porId.get(acima);
      if (!antiga) return [];
      const quem = descontoDe.get(acima);
      if (quem && !descontos.has(conta.id)) descontos.set(conta.id, quem);
      const antigos = new Map(antiga.itens.map((i) => [mesmoLancamento(i), i.id]));
      for (const item of conta.itens) {
        const deu = cortesiaDe.get(antigos.get(mesmoLancamento(item)) ?? "");
        if (deu && !cortesias.has(item.id)) cortesias.set(item.id, deu);
      }
      return antiga.refeitoDeId ? [{ conta, acima: antiga.refeitoDeId }] : [];
    });
  }
  return { doDesconto: descontos, daCortesia: cortesias };
}
