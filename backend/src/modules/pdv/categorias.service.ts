// Categorias do PDV (fase A1, docs/PDV_A1_SEPARACAO_PLANO.md §4.3 e §8.6). O PDV lê só a PdvCategoria. Até a
// contração ela é espelho das categorias do cardápio do ERP, com o MESMO id (o PdvProduto ainda tem a FK para a
// DishCategory): o espelho cria as novas, acerta nome, ordem e ativa, e desativa a que sumiu do ERP. Sem ERP, não há
// o que espelhar e vale o que já está na PdvCategoria.
import { prisma } from "../../config/database.js";
import { ponte, SEM_CATEGORIA } from "./erp/ponte.js";

export type CategoriaDoPdv = { id: string; nome: string };

/** Acerta a PdvCategoria com o cardápio do ERP. Roda ao abrir os cadastros e antes de salvar produto ou modificador. */
export async function espelharCategorias() {
  if (!ponte().temErp) return;
  const [doErp, espelho, produtos, modificadores] = await Promise.all([
    ponte().categoriasDoErp(),
    prisma.pdvCategoria.findMany({ where: { categoriaErpId: { not: null } } }),
    prisma.pdvProduto.findMany({ distinct: ["categoriaId"], select: { categoriaId: true } }),
    prisma.pdvModificadorOpcao.findMany({ where: { categoriaId: { not: null } }, distinct: ["categoriaId"], select: { categoriaId: true } }),
  ]);
  // Lista vazia do ERP não é "o ERP apagou tudo": não desativa nada.
  if (!doErp.length) return;
  const emUso = new Set([...produtos, ...modificadores].map((p) => p.categoriaId));
  const noEspelho = new Map(espelho.map((c) => [c.categoriaErpId, c]));
  const noErp = new Set(doErp.map((c) => c.id));
  for (const c of doErp) {
    const atual = noEspelho.get(c.id);
    if (!atual) {
      // Entra a ativa e a inativa que o PDV usa (o produto antigo continua com nome e salvando).
      if (c.ativa || emUso.has(c.id)) await prisma.pdvCategoria.createMany({ data: [{ id: c.id, nome: c.nome, ordem: c.ordem, ativa: c.ativa, categoriaErpId: c.id }], skipDuplicates: true });
    } else if (atual.nome !== c.nome || atual.ordem !== c.ordem || atual.ativa !== c.ativa) {
      await prisma.pdvCategoria.update({ where: { id: atual.id }, data: { nome: c.nome, ordem: c.ordem, ativa: c.ativa } });
    }
  }
  const sumiram = espelho.filter((c) => c.ativa && !noErp.has(c.categoriaErpId!)).map((c) => c.id);
  if (sumiram.length) await prisma.pdvCategoria.updateMany({ where: { id: { in: sumiram } }, data: { ativa: false } });
}

/** Categorias ativas, na ordem de exibição e nome: a lista do cadastro de produto. */
export async function categoriasAtivas(): Promise<CategoriaDoPdv[]> {
  return prisma.pdvCategoria.findMany({ where: { ativa: true }, orderBy: [{ ordem: "asc" }, { nome: "asc" }, { id: "asc" }], select: { id: true, nome: true } });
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

/** A categoria existe no PDV (ativa ou não, como antes no ERP: o produto antigo continua salvando). */
export async function categoriaExiste(id: string) {
  return Boolean(await prisma.pdvCategoria.findUnique({ where: { id }, select: { id: true } }));
}
