// Grupos do PDV (a PdvCategoria; docs/PDV_A1_SEPARACAO_PLANO.md §4.3 e §8.6). O PDV lê só a PdvCategoria. Desde a
// contração (PR (g)) ela é do próprio PDV: o gestor cria e altera em Cadastros, e o espelho do cardápio do ERP parou.
// As que vieram do ERP guardam `categoriaErpId` só como histórico. Sem exclusão: desativar.
// Desde os grupos em árvore (08/12): cada grupo pode ficar dentro de outro, sem limite de níveis, tem código
// automático e cor opcional. Na tela, o nome de um subgrupo aparece com o caminho ("Bebidas › Cervejas").
import type { PdvSetor } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { SEM_CATEGORIA } from "./erp/ponte.js";
import { conflito, invalido, naoEncontrado, type Autor } from "./pdv.erros.js";
import { auditar } from "./trilha.service.js";

export type CategoriaDoPdv = { id: string; nome: string };

type NoDoGrupo = { id: string; nome: string; paiId: string | null; ordem: number };

export const SEPARADOR_DO_CAMINHO = " › ";

/** O caminho de cada grupo, de cima para baixo. Um ciclo (não deveria existir) para no primeiro repetido. */
export function caminhos(grupos: Array<Pick<NoDoGrupo, "id" | "nome" | "paiId">>): Map<string, string> {
  const porId = new Map(grupos.map((g) => [g.id, g]));
  const resultado = new Map<string, string>();
  for (const grupo of grupos) {
    const nomes: string[] = [];
    const vistos = new Set<string>();
    let atual: typeof grupo | undefined = grupo;
    while (atual && !vistos.has(atual.id)) {
      vistos.add(atual.id);
      nomes.unshift(atual.nome);
      atual = atual.paiId ? porId.get(atual.paiId) : undefined;
    }
    resultado.set(grupo.id, nomes.join(SEPARADOR_DO_CAMINHO));
  }
  return resultado;
}

/**
 * Os grupos na ordem da árvore: cada grupo seguido dos seus subgrupos, irmãos por ordem e nome. Grupo cujo pai não
 * está na lista entra como de cima (ex.: pai desativado fora da lista).
 */
export function emOrdemDeArvore<T extends NoDoGrupo>(grupos: T[]): Array<T & { nivel: number }> {
  const ids = new Set(grupos.map((g) => g.id));
  const filhos = new Map<string | null, T[]>();
  for (const g of grupos) {
    const pai = g.paiId && ids.has(g.paiId) ? g.paiId : null;
    filhos.set(pai, [...(filhos.get(pai) ?? []), g]);
  }
  const ordem = (a: T, b: T) => a.ordem - b.ordem || a.nome.localeCompare(b.nome, "pt-BR") || a.id.localeCompare(b.id);
  const saida: Array<T & { nivel: number }> = [];
  const vistos = new Set<string>();
  const visitar = (pai: string | null, nivel: number) => {
    for (const g of [...(filhos.get(pai) ?? [])].sort(ordem)) {
      if (vistos.has(g.id)) continue;
      vistos.add(g.id);
      saida.push({ ...g, nivel });
      visitar(g.id, nivel + 1);
    }
  };
  visitar(null, 0);
  return saida;
}

const CAMPOS = { id: true, codigo: true, nome: true, paiId: true, ordem: true, cor: true, setor: true, ativa: true, categoriaErpId: true } as const;

/** O setor que vale para o grupo: o dele ou, sem um próprio, o do primeiro grupo de cima que tiver. */
export async function setorDosGrupos(db: Pick<typeof prisma, "pdvCategoria">) {
  const todos = await db.pdvCategoria.findMany({ select: { id: true, paiId: true, setor: true } });
  const porId = new Map(todos.map((g) => [g.id, g]));
  return (id: string): PdvSetor | null => {
    const vistos = new Set<string>();
    for (let g = porId.get(id); g && !vistos.has(g.id); g = g.paiId ? porId.get(g.paiId) : undefined) {
      if (g.setor) return g.setor;
      vistos.add(g.id);
    }
    return null;
  };
}

/** Grupos ativos, na ordem da árvore, com o caminho no nome: a lista do cadastro de produto. */
export async function categoriasAtivas(): Promise<CategoriaDoPdv[]> {
  const todos = await prisma.pdvCategoria.findMany({ select: CAMPOS });
  const caminho = caminhos(todos);
  return emOrdemDeArvore(todos.filter((g) => g.ativa)).map((g) => ({ id: g.id, nome: caminho.get(g.id) ?? g.nome }));
}

/** Grupos ativos para a tela de venda: código, grupo de cima, ordem e cor. */
export async function gruposDaVenda() {
  const ativos = await prisma.pdvCategoria.findMany({ where: { ativa: true }, select: CAMPOS });
  return emOrdemDeArvore(ativos).map((g) => ({ id: g.id, codigo: g.codigo, nome: g.nome, paiId: g.paiId, cor: g.cor }));
}

/** Todos os grupos, na ordem da árvore, com quantos produtos cada um tem: a lista da aba Grupos. */
export async function todasAsCategorias() {
  const [grupos, uso] = await Promise.all([
    prisma.pdvCategoria.findMany({ select: CAMPOS }),
    prisma.pdvProduto.groupBy({ by: ["categoriaId"], _count: { _all: true } }),
  ]);
  const produtos = new Map(uso.map((u) => [u.categoriaId, u._count._all]));
  const caminho = caminhos(grupos);
  return emOrdemDeArvore(grupos).map((g) => ({
    id: g.id, codigo: g.codigo, nome: g.nome, caminho: caminho.get(g.id) ?? g.nome, paiId: g.paiId, nivel: g.nivel,
    ordem: g.ordem, cor: g.cor, setor: g.setor, ativa: g.ativa, veioDoErp: g.categoriaErpId !== null, produtos: produtos.get(g.id) ?? 0,
  }));
}

/** Os grupos destes ids, ativos ou não, com o caminho no nome, em ordem de nome. */
export async function categoriasPorId(ids: string[]): Promise<CategoriaDoPdv[]> {
  if (!ids.length) return [];
  const todos = await prisma.pdvCategoria.findMany({ select: CAMPOS });
  const caminho = caminhos(todos);
  const pedidos = new Set(ids);
  return todos
    .filter((g) => pedidos.has(g.id))
    .map((g) => ({ id: g.id, nome: caminho.get(g.id) ?? g.nome }))
    .sort((a, b) => (a.nome < b.nome ? -1 : a.nome > b.nome ? 1 : a.id.localeCompare(b.id)));
}

/** O nome (com o caminho) de cada grupo. O que não está no PDV aparece como "Sem categoria". */
export async function nomesDasCategorias(ids: string[]) {
  const nomes = new Map((await categoriasPorId(ids)).map((c) => [c.id, c.nome]));
  return (id: string) => nomes.get(id) ?? SEM_CATEGORIA;
}

/** O grupo existe no PDV (ativo ou não: o produto antigo continua salvando). */
export async function categoriaExiste(id: string) {
  return Boolean(await prisma.pdvCategoria.findUnique({ where: { id }, select: { id: true } }));
}

type CategoriaEntrada = { nome: string; ordem: number; ativa: boolean; paiId?: string | null; cor?: string | null; setor?: PdvSetor | null };

/**
 * Sobe do pai até o topo; se passar pelo próprio grupo, ele ficaria dentro de si mesmo. `exigirPaiAtivo` só quando o
 * grupo muda de lugar ou volta a ficar ativo: um subgrupo que já estava sob um grupo desativado continua editável.
 */
async function conferirPai(id: string | null, paiId: string, exigirPaiAtivo: boolean, db: Pick<typeof prisma, "pdvCategoria">) {
  if (paiId === id) throw invalido("Um grupo não pode ficar dentro dele mesmo.");
  const todos = await db.pdvCategoria.findMany({ select: { id: true, paiId: true, ativa: true } });
  const porId = new Map(todos.map((g) => [g.id, g]));
  const pai = porId.get(paiId);
  if (!pai) throw invalido("Grupo de cima inexistente.");
  if (exigirPaiAtivo && !pai.ativa) throw invalido("O grupo de cima está desativado. Ative-o antes ou escolha outro.");
  const vistos = new Set<string>();
  for (let atual: typeof pai | undefined = pai; atual && !vistos.has(atual.id); atual = atual.paiId ? porId.get(atual.paiId) : undefined) {
    if (atual.id === id) throw invalido("Um grupo não pode ficar dentro de um subgrupo dele.");
    vistos.add(atual.id);
  }
}

/**
 * Cria ou altera. O nome não é único (o ERP tinha o mesmo nome no salão e no delivery). O código é automático e não
 * muda. Desativar tira o grupo da venda e da lista do cadastro de produto; os produtos que já o usam continuam com ele.
 * Só desativa sem subgrupo ativo, para nenhum ficar escondido sem querer.
 */
export async function salvarCategoria(id: string | null, dados: CategoriaEntrada, autor: Autor) {
  const data = { nome: dados.nome, ordem: dados.ordem, ativa: dados.ativa, paiId: dados.paiId ?? null, cor: dados.cor ?? null,
    // Ausente mantém o que está: uma tela antiga não pode apagar o setor e as vendas seguintes saírem sem ele.
    setor: dados.setor };
  const { salva, antes } = await prisma.$transaction(async (tx) => {
    // Uma alteração de grupo por vez: a conferência de ciclo lê a árvore toda.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('pdv-grupos'))`;
    let antes = null;
    if (id) {
      antes = await tx.pdvCategoria.findUnique({ where: { id }, select: { nome: true, ordem: true, ativa: true, paiId: true, cor: true, setor: true } });
      if (!antes) throw naoEncontrado("Grupo");
      if (!data.ativa && antes.ativa && (await tx.pdvCategoria.count({ where: { paiId: id, ativa: true } })) > 0) {
        throw conflito("O grupo tem subgrupo ativo. Desative ou mova os subgrupos antes.");
      }
    }
    const mudouDeLugar = !antes || antes.paiId !== data.paiId;
    const voltouAtivo = Boolean(antes && !antes.ativa && data.ativa);
    if (data.paiId) await conferirPai(id, data.paiId, data.ativa && (mudouDeLugar || voltouAtivo), tx);
    const salva = id ? await tx.pdvCategoria.update({ where: { id }, data }) : await tx.pdvCategoria.create({ data });
    return { salva, antes };
  });
  await auditar(autor, { acao: id ? "PDV_CATEGORIA_ALTERADA" : "PDV_CATEGORIA_CRIADA", entidade: "PdvCategoria", entidadeId: salva.id, antes, depois: { ...data, setor: salva.setor, codigo: salva.codigo } });
  return {
    id: salva.id, codigo: salva.codigo, nome: salva.nome, paiId: salva.paiId, ordem: salva.ordem, cor: salva.cor, setor: salva.setor, ativa: salva.ativa,
    veioDoErp: salva.categoriaErpId !== null,
  };
}
