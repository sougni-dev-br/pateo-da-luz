// Catálogo do PDV: só o que a venda precisa. Nunca leva custo, ficha técnica nem insumo.
import type { PdvTabelaPreco, Prisma } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { diaDaSemanaEmSaoPaulo, horaEmSaoPaulo, horaNaFaixa } from "../../shared/fuso-sp.js";
import { categoriasPorId, gruposDaVenda, type CategoriaDoPdv } from "./categorias.service.js";
import { SEM_CATEGORIA } from "./erp/ponte.js";
import { listarMotivos } from "./motivos.service.js";

type Db = Prisma.TransactionClient | typeof prisma;

/** Tabelas de preço que valem agora (dia da semana e faixa de horário em São Paulo). A mais recente ganha. */
export function tabelasVigentes<T extends Pick<PdvTabelaPreco, "diasSemana" | "horaInicio" | "horaFim" | "ativa">>(tabelas: T[], agora = new Date()) {
  const dia = diaDaSemanaEmSaoPaulo(agora);
  const hora = horaEmSaoPaulo(agora);
  return tabelas.filter((t) => t.ativa && t.diasSemana.includes(dia) && horaNaFaixa(hora, t.horaInicio, t.horaFim));
}

export async function precosVigentes(db: Db, agora: Date) {
  const tabelas = await db.pdvTabelaPreco.findMany({
    where: { ativa: true },
    orderBy: { updatedAt: "desc" },
    include: { itens: { select: { produtoId: true, preco: true } } },
  });
  const precos = new Map<string, { preco: Prisma.Decimal; tabela: string }>();
  for (const tabela of tabelasVigentes(tabelas, agora)) {
    for (const item of tabela.itens) {
      if (!precos.has(item.produtoId)) precos.set(item.produtoId, { preco: item.preco, tabela: tabela.nome });
    }
  }
  return precos;
}

/** Preço de venda de um produto agora: tabela vigente ou, sem tabela, o preço base. */
export async function precoVigente(db: Db, produto: { id: string; precoBase: Prisma.Decimal }, agora = new Date()) {
  const precos = await precosVigentes(db, agora);
  return precos.get(produto.id)?.preco ?? produto.precoBase;
}

/**
 * A ordem do catálogo: nome da categoria e, dentro dela, a ordem em que os produtos chegam (por nome). `categorias`
 * vem em ordem de nome, como o banco ordena; categorias de mesmo nome dividem a posição, para os produtos delas se
 * misturarem por nome como no ORDER BY do banco. Categoria desconhecida vai para o fim.
 */
export function ordenarPorCategoria<T extends { categoriaId: string }>(produtos: T[], categorias: CategoriaDoPdv[]): Array<T & { categoria: string }> {
  const posicaoDoNome = new Map<string, number>();
  categorias.forEach((c, i) => { if (!posicaoDoNome.has(c.nome)) posicaoDoNome.set(c.nome, i); });
  const nomeDe = new Map(categorias.map((c) => [c.id, c.nome]));
  const posicao = (id: string) => posicaoDoNome.get(nomeDe.get(id) ?? "") ?? categorias.length;
  return produtos
    .map((p) => ({ ...p, categoria: nomeDe.get(p.categoriaId) ?? SEM_CATEGORIA }))
    .sort((a, b) => posicao(a.categoriaId) - posicao(b.categoriaId));
}

export async function catalogo(agora = new Date()) {
  const [produtos, modificadores, precos, config, credenciadoras, grupos, maquininhas] = await Promise.all([
    prisma.pdvProduto.findMany({
      where: { ativo: true },
      orderBy: { nome: "asc" },
      select: { id: true, codigo: true, nome: true, tipo: true, atalho: true, precoBase: true, categoriaId: true, esgotadoEm: true },
    }),
    prisma.pdvModificadorOpcao.findMany({
      where: { ativo: true },
      orderBy: { descricao: "asc" },
      select: { id: true, produtoId: true, categoriaId: true, descricao: true, precoAdicional: true },
    }),
    precosVigentes(prisma, agora),
    prisma.pdvConfiguracao.findUnique({ where: { id: "unica" } }),
    // Credenciadoras de cartão, para o caixa escolher no pagamento (a nota leva o CNPJ). Só nome: CNPJ não precisa sair.
    prisma.pdvCredenciadora.findMany({ where: { ativo: true }, orderBy: [{ padrao: "desc" }, { nome: "asc" }], select: { id: true, nome: true, padrao: true } }),
    // Grupos da faixa de cima da tela de venda, na ordem da árvore (subgrupos depois do grupo de cima).
    gruposDaVenda(),
    // Aparelhos de cartão em uso (o aparelho e a credenciadora dele ativos).
    prisma.pdvMaquininha.findMany({ where: { ativo: true, credenciadora: { ativo: true } }, orderBy: { nome: "asc" }, select: { id: true, nome: true } }),
  ]);
  const vendaPorPeso = config?.vendaPorPesoAtiva ?? false;
  const categorias = await categoriasPorId(produtos.map((p) => p.categoriaId));
  return {
    produtos: ordenarPorCategoria(produtos, categorias)
      .filter((p) => vendaPorPeso || p.tipo !== "PESO")
      .map((p) => ({
        id: p.id, codigo: p.codigo, nome: p.nome, tipo: p.tipo, atalho: p.atalho,
        categoriaId: p.categoriaId, categoria: p.categoria,
        preco: (precos.get(p.id)?.preco ?? p.precoBase).toFixed(2),
        tabela: precos.get(p.id)?.tabela ?? null,
        esgotado: p.esgotadoEm !== null,
      })),
    motivos: (await listarMotivos(true)).map((m) => ({ id: m.id, tipo: m.tipo, nome: m.nome })),
    modificadores: modificadores.map((m) => ({ ...m, precoAdicional: m.precoAdicional.toFixed(2) })),
    credenciadoras,
    maquininhas,
    grupos,
  };
}
