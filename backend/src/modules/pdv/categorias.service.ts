// Categorias do PDV (fase A1, docs/PDV_A1_SEPARACAO_PLANO.md §4.3 e §8.6). O PDV lê só a PdvCategoria. Desde a
// contração (PR (g)) ela é do próprio PDV: o gestor cria e altera em Cadastros, e o espelho do cardápio do ERP parou.
// As que vieram do ERP guardam `categoriaErpId` só como histórico. Sem exclusão: desativar.
import { prisma } from "../../config/database.js";
import { SEM_CATEGORIA } from "./erp/ponte.js";
import { naoEncontrado, type Autor } from "./pdv.erros.js";
import { auditar } from "./trilha.service.js";

export type CategoriaDoPdv = { id: string; nome: string };

/** Categorias ativas, na ordem de exibição e nome: a lista do cadastro de produto. */
export async function categoriasAtivas(): Promise<CategoriaDoPdv[]> {
  return prisma.pdvCategoria.findMany({ where: { ativa: true }, orderBy: [{ ordem: "asc" }, { nome: "asc" }, { id: "asc" }], select: { id: true, nome: true } });
}

/** Todas as categorias, ativas primeiro, com quantos produtos cada uma tem: a lista da aba Categorias. */
export async function todasAsCategorias() {
  const [categorias, uso] = await Promise.all([
    prisma.pdvCategoria.findMany({ orderBy: [{ ativa: "desc" }, { ordem: "asc" }, { nome: "asc" }, { id: "asc" }] }),
    prisma.pdvProduto.groupBy({ by: ["categoriaId"], _count: { _all: true } }),
  ]);
  const produtos = new Map(uso.map((u) => [u.categoriaId, u._count._all]));
  return categorias.map((c) => ({
    id: c.id, nome: c.nome, ordem: c.ordem, ativa: c.ativa, veioDoErp: c.categoriaErpId !== null, produtos: produtos.get(c.id) ?? 0,
  }));
}

/** As categorias destes ids, ativas ou não, em ordem de nome. */
export async function categoriasPorId(ids: string[]): Promise<CategoriaDoPdv[]> {
  if (!ids.length) return [];
  return prisma.pdvCategoria.findMany({ where: { id: { in: [...new Set(ids)] } }, orderBy: [{ nome: "asc" }, { id: "asc" }], select: { id: true, nome: true } });
}

/** O nome de cada categoria. A que não está no PDV aparece como "Sem categoria". */
export async function nomesDasCategorias(ids: string[]) {
  const nomes = new Map((await categoriasPorId(ids)).map((c) => [c.id, c.nome]));
  return (id: string) => nomes.get(id) ?? SEM_CATEGORIA;
}

/** A categoria existe no PDV (ativa ou não: o produto antigo continua salvando). */
export async function categoriaExiste(id: string) {
  return Boolean(await prisma.pdvCategoria.findUnique({ where: { id }, select: { id: true } }));
}

type CategoriaEntrada = { nome: string; ordem: number; ativa: boolean };

/**
 * Cria ou altera. O nome não é único (o ERP tinha o mesmo nome no salão e no delivery). Desativar tira a categoria da
 * lista do cadastro de produto; os produtos que já a usam continuam com ela.
 */
export async function salvarCategoria(id: string | null, dados: CategoriaEntrada, autor: Autor) {
  const data = { nome: dados.nome, ordem: dados.ordem, ativa: dados.ativa };
  let antes = null;
  if (id) {
    antes = await prisma.pdvCategoria.findUnique({ where: { id }, select: { nome: true, ordem: true, ativa: true } });
    if (!antes) throw naoEncontrado("Categoria");
  }
  const salva = id ? await prisma.pdvCategoria.update({ where: { id }, data }) : await prisma.pdvCategoria.create({ data });
  await auditar(autor, { acao: id ? "PDV_CATEGORIA_ALTERADA" : "PDV_CATEGORIA_CRIADA", entidade: "PdvCategoria", entidadeId: salva.id, antes, depois: data });
  return { id: salva.id, nome: salva.nome, ordem: salva.ordem, ativa: salva.ativa, veioDoErp: salva.categoriaErpId !== null };
}
