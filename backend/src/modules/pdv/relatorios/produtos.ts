// Relatório de produtos (docs/pdv/PLANO_RELATORIOS.md §4). A soma é feita no banco: um período longo não carrega os
// itens na memória. O valor é o líquido do item, para o total fechar com o das Vendas.
import type { PdvProdutoTipo, PdvUnidade, Prisma } from "@prisma/client";

import { prisma } from "../../../config/database.js";
import { somar, ZERO, type Dinheiro } from "../../../shared/dinheiro.js";
import { dataDaColuna, diaDaColuna } from "../../../shared/fuso-sp.js";
import { pedidosDoRecorte, type Recorte } from "./numeros.js";

const SEM_GRUPO = "Sem grupo";
const DIAS_PARADOS = 30;
const QUASE_NADA = 3;
const UNIDADE_DO_TIPO: Partial<Record<PdvProdutoTipo, PdvUnidade>> = { PESO: "KG", POR_PESSOA: "PESSOA" };

export type ProdutoVendido = { id: string; nome: string; unidade: PdvUnidade; quantidade: Dinheiro; valor: Dinheiro };

const vendidos = (pedido: Prisma.PdvPedidoWhereInput): Prisma.PdvItemPedidoWhereInput => ({ status: "ATIVO", pedido: { AND: [pedido, { status: "FECHADO" }] } });

/** Um produto que trocou de grupo no período aparece uma vez na lista e em cada grupo em que foi vendido. */
export async function produtosDo(recorte: Recorte) {
  const linhas = await prisma.pdvItemPedido.groupBy({
    by: ["produtoId", "categoriaId", "unidade"],
    orderBy: [{ produtoId: "asc" }, { categoriaId: "asc" }, { unidade: "asc" }],
    where: vendidos(pedidosDoRecorte(recorte)),
    _sum: { quantidade: true, valorBruto: true, descontoRateado: true, acrescimoRateado: true },
  });
  const [produtos, categorias] = await Promise.all([
    prisma.pdvProduto.findMany({ where: { id: { in: linhas.map((l) => l.produtoId) } }, select: { id: true, nome: true } }),
    prisma.pdvCategoria.findMany({ select: { id: true, nome: true } }),
  ]);
  const nomeDe = new Map(produtos.map((p) => [p.id, p.nome]));
  const grupoDe = new Map(categorias.map((c) => [c.id, c.nome]));
  const vendas = linhas.map((l) => ({
    id: l.produtoId, nome: nomeDe.get(l.produtoId)!, unidade: l.unidade,
    grupoId: l.categoriaId ?? "", grupo: (l.categoriaId && grupoDe.get(l.categoriaId)) || SEM_GRUPO,
    quantidade: l._sum.quantidade ?? ZERO,
    valor: (l._sum.valorBruto ?? ZERO).minus(l._sum.descontoRateado ?? ZERO).plus(l._sum.acrescimoRateado ?? ZERO),
  }));

  const porProduto = new Map<string, (typeof vendas)[number]>();
  // Pelo id do grupo: o nome pode repetir (o do salão e o do delivery, por exemplo).
  const porGrupo = new Map<string, { id: string; nome: string; produtos: ProdutoVendido[] }>();
  for (const v of vendas) {
    const chave = `${v.id}|${v.unidade}`;
    const atual = porProduto.get(chave);
    porProduto.set(chave, atual ? { ...v, quantidade: somar(atual.quantidade, v.quantidade), valor: somar(atual.valor, v.valor) } : v);
    const grupo = porGrupo.get(v.grupoId) ?? { id: v.grupoId, nome: v.grupo, produtos: [] };
    porGrupo.set(v.grupoId, { ...grupo, produtos: [...grupo.produtos, v] });
  }
  return {
    total: somar(ZERO, ...vendas.map((v) => v.valor)),
    produtos: [...porProduto.values()],
    grupos: [...porGrupo.values()].map((g) => ({ ...g, valor: somar(ZERO, ...g.produtos.map((i) => i.valor)) })),
  };
}

/** Produto ativo com até três unidades (ou quilos) vendidas nos últimos 30 dias, contando o que não vendeu nada. */
export async function quaseNaoVendidos(ate: string) {
  const inicio = new Date(dataDaColuna(ate).getTime() - (DIAS_PARADOS - 1) * 86_400_000);
  const desde = diaDaColuna(inicio);
  const [linhas, produtos] = await Promise.all([
    prisma.pdvItemPedido.groupBy({ by: ["produtoId"], where: vendidos({ dataOperacional: { gte: inicio, lte: dataDaColuna(ate) } }), _sum: { quantidade: true } }),
    prisma.pdvProduto.findMany({ where: { ativo: true }, select: { id: true, nome: true, tipo: true, createdAt: true, categoria: { select: { nome: true } } }, orderBy: { nome: "asc" } }),
  ]);
  const quantidadeDe = new Map(linhas.map((l) => [l.produtoId, l._sum.quantidade ?? ZERO]));
  return {
    desde,
    produtos: produtos
      .map((p) => ({ id: p.id, nome: p.nome, grupo: p.categoria.nome, unidade: UNIDADE_DO_TIPO[p.tipo] ?? "UN", quantidade: quantidadeDe.get(p.id) ?? ZERO, novo: p.createdAt >= inicio }))
      .filter((p) => p.quantidade.lte(QUASE_NADA))
      .sort((a, b) => a.quantidade.comparedTo(b.quantidade)),
  };
}
