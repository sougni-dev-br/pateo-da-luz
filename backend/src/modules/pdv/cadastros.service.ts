// Cadastros do PDV. Sem exclusão física: desativar. Toda alteração vai para a trilha do PDV (e a cópia no AuditLog).
import type { PdvFichaNaMesa, PdvModoCaixa, PdvModoTerminal, PdvQuemAbreTurno, PdvFechamentoDoTurno, PdvSenhaNaSangria, PdvProdutoTipo, PdvTerminalTipo } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { arredondar, comoTexto } from "../../shared/dinheiro.js";
import { categoriaExiste, categoriasAtivas, nomesDasCategorias, todasAsCategorias } from "./categorias.service.js";
import { ponte } from "./erp/ponte.js";
import { conflito, ErroDoPdv, invalido, naoEncontrado, violouUnico, type Autor } from "./pdv.erros.js";
import { temPermissao } from "./pessoas.service.js";
import { modosDeVenda } from "./turno.service.js";
import { auditar } from "./trilha.service.js";
import { listarMotivos } from "./motivos.service.js";
import { listarAmbientes } from "./producao/producao.service.js";

async function registrar(autor: Autor, action: string, entity: string, entityId: string, newValue: unknown) {
  await auditar(autor, { acao: action, entidade: entity, entidadeId: entityId, depois: newValue });
}

async function unico<T>(acao: () => Promise<T>, mensagem: string) {
  try {
    return await acao();
  } catch (erro) {
    if (violouUnico(erro)) throw conflito(mensagem);
    throw erro;
  }
}

// ── Listas ──────────────────────────────────────────────────────────────────
export async function listarCadastros() {
  const [produtos, mesas, modificadores, tabelas, terminais, config, categorias, pontosCaixa, todas, ambientes, motivos] = await Promise.all([
    prisma.pdvProduto.findMany({ orderBy: [{ ativo: "desc" }, { nome: "asc" }] }),
    prisma.pdvMesa.findMany({ orderBy: { numero: "asc" } }),
    prisma.pdvModificadorOpcao.findMany({ orderBy: [{ ativo: "desc" }, { descricao: "asc" }] }),
    prisma.pdvTabelaPreco.findMany({ orderBy: { nome: "asc" }, include: { itens: true } }),
    prisma.pdvTerminal.findMany({ orderBy: { nome: "asc" } }),
    prisma.pdvConfiguracao.findUnique({ where: { id: "unica" } }),
    categoriasAtivas(),
    prisma.pdvPontoCaixa.findMany({ orderBy: [{ ativo: "desc" }, { nome: "asc" }], select: { id: true, nome: true, ativo: true } }),
    todasAsCategorias(),
    listarAmbientes(),
    listarMotivos(),
  ]);
  const nomeDaCategoria = await nomesDasCategorias(produtos.map((p) => p.categoriaId));
  return {
    pontosCaixa,
    produtos: produtos.map((p) => ({
      id: p.id, codigo: p.codigo, nome: p.nome, categoriaId: p.categoriaId, categoria: nomeDaCategoria(p.categoriaId), tipo: p.tipo,
      dishId: p.pratoErpId, productId: p.produtoErpId, precoBase: comoTexto(p.precoBase), ativo: p.ativo, atalho: p.atalho,
      producaoAtiva: p.producaoAtiva, ambienteProducaoId: p.ambienteProducaoId, esgotado: p.esgotadoEm !== null,
    })),
    // Ambientes de produção (Cozinha, Bar…) e a impressora de cada um.
    ambientes,
    motivos,
    mesas,
    modificadores: modificadores.map((m) => ({ ...m, precoAdicional: comoTexto(m.precoAdicional) })),
    tabelas: tabelas.map((t) => ({ ...t, itens: t.itens.map((i) => ({ produtoId: i.produtoId, preco: comoTexto(i.preco) })) })),
    terminais,
    // A tela lê `name`: o formato da resposta não muda com a ponte.
    categorias: categorias.map((c) => ({ id: c.id, name: c.nome })),
    // A aba Categorias (A1 (g)): todas, com a ordem, se está ativa e quantos produtos usam.
    categoriasDoPdv: todas,
    configuracao: config && {
      taxaServicoPercentual: comoTexto(config.taxaServicoPercentual),
      descontoMaximoSemSupervisor: comoTexto(config.descontoMaximoSemSupervisor),
      vendaPorPesoAtiva: config.vendaPorPesoAtiva,
      modoCaixa: config.modoCaixa,
      quemAbreOTurno: config.quemAbreOTurno,
      quemFechaOCaixa: config.quemFechaOCaixa,
      sangriaAtiva: config.sangriaAtiva,
      senhaNaSangria: config.senhaNaSangria,
      sangriaSemSenhaAte: comoTexto(config.sangriaSemSenhaAte),
      // Sem os modos a tela mostraria o padrão, e salvar desligaria o que a casa usa.
      ...modosDeVenda(config),
    },
  };
}

// ── Produto ─────────────────────────────────────────────────────────────────
type ProdutoEntrada = {
  nome: string; categoriaId: string; tipo: PdvProdutoTipo; dishId?: string | null; productId?: string | null;
  precoBase: string; ativo: boolean; atalho?: string | null;
  producaoAtiva?: boolean; ambienteProducaoId?: string | null;
};

async function validarVinculos(dados: ProdutoEntrada) {
  const erp = ponte();
  if (!(await categoriaExiste(dados.categoriaId))) throw invalido("Grupo inexistente.");
  if (dados.dishId && !(await erp.pratoExiste(dados.dishId))) throw invalido("Ficha técnica inexistente.");
  if (dados.productId && !(await erp.produtoExiste(dados.productId))) throw invalido("Insumo inexistente.");
  if (dados.ambienteProducaoId) {
    const ambiente = await prisma.pdvAmbienteProducao.findUnique({ where: { id: dados.ambienteProducaoId }, select: { ativo: true } });
    if (!ambiente) throw invalido("Ambiente de produção inexistente.");
    if (!ambiente.ativo && dados.producaoAtiva) throw invalido("Ambiente de produção desativado.");
  }
}

const dadosDoProduto = (dados: ProdutoEntrada) => ({
  nome: dados.nome, categoriaId: dados.categoriaId, tipo: dados.tipo,
  pratoErpId: dados.dishId ?? null, produtoErpId: dados.productId ?? null, precoBase: arredondar(dados.precoBase),
  ativo: dados.ativo, atalho: dados.atalho || null,
  producaoAtiva: dados.producaoAtiva ?? false, ambienteProducaoId: dados.ambienteProducaoId ?? null,
});

export async function salvarProduto(id: string | null, dados: ProdutoEntrada, autor: Autor) {
  await validarVinculos(dados);
  const produto = await unico(
    () => (id ? prisma.pdvProduto.update({ where: { id }, data: dadosDoProduto(dados) }) : prisma.pdvProduto.create({ data: dadosDoProduto(dados) })),
    "Já existe produto com este atalho.",
  );
  await registrar(autor, id ? "PDV_PRODUTO_ALTERADO" : "PDV_PRODUTO_CRIADO", "PdvProduto", produto.id, { ...dados, codigo: produto.codigo });
  // A resposta mantém os nomes de antes (dishId, productId): o nome novo existe só no Prisma.
  const { pratoErpId, produtoErpId, ...resto } = produto;
  return { ...resto, dishId: pratoErpId, productId: produtoErpId };
}

/** Marca ou tira o "esgotado": o produto continua no cardápio, mas não vende. Quem manda é a supervisão ou os cadastros. */
export async function marcarEsgotado(id: string, esgotado: boolean, autor: Autor) {
  if (!(await podeMarcarEsgotado(autor.userId))) throw new ErroDoPdv(403, "Marcar esgotado precisa de supervisão ou cadastros do PDV.");
  const atual = await prisma.pdvProduto.findUnique({ where: { id }, select: { nome: true, esgotadoEm: true } });
  if (!atual) throw naoEncontrado("Produto");
  if ((atual.esgotadoEm !== null) === esgotado) return { id, esgotado };
  await prisma.pdvProduto.update({ where: { id }, data: { esgotadoEm: esgotado ? new Date() : null } });
  await registrar(autor, esgotado ? "PDV_PRODUTO_ESGOTADO" : "PDV_PRODUTO_DISPONIVEL", "PdvProduto", id, { nome: atual.nome, esgotado });
  return { id, esgotado };
}

export async function podeMarcarEsgotado(pessoaId: string) {
  return (await temPermissao(pessoaId, "pdv-supervisao", "approve")) || temPermissao(pessoaId, "pdv-cadastros", "edit");
}

// ── Mesa ────────────────────────────────────────────────────────────────────
type MesaEntrada = { numero: number; nome?: string | null; capacidade?: number | null; ativa: boolean };

export async function salvarMesa(id: string | null, dados: MesaEntrada, autor: Autor) {
  if (id && !dados.ativa) {
    const aberta = await prisma.pdvComanda.count({ where: { mesaId: id, status: { in: ["ABERTA", "CONTA_PEDIDA"] } } });
    if (aberta > 0) throw conflito("A mesa tem comanda aberta. Feche antes de desativar.");
  }
  const data = { numero: dados.numero, nome: dados.nome || null, capacidade: dados.capacidade ?? null, ativa: dados.ativa };
  const mesa = await unico(() => (id ? prisma.pdvMesa.update({ where: { id }, data }) : prisma.pdvMesa.create({ data })), "Já existe mesa com este número.");
  await registrar(autor, id ? "PDV_MESA_ALTERADA" : "PDV_MESA_CRIADA", "PdvMesa", mesa.id, dados);
  return mesa;
}

// Cria as mesas que faltam na faixa; as que já existem (ativas ou não) ficam como estão.
export async function criarMesasEmLote(dados: { de: number; ate: number; capacidade?: number | null }, autor: Autor) {
  const numeros = Array.from({ length: dados.ate - dados.de + 1 }, (_, i) => dados.de + i);
  const resultado = await prisma.$transaction(async (tx) => {
    const existentes = await tx.pdvMesa.findMany({ where: { numero: { in: numeros } }, select: { numero: true } });
    const ja = new Set(existentes.map((m) => m.numero));
    const novas = numeros.filter((n) => !ja.has(n));
    const { count } = await tx.pdvMesa.createMany({ data: novas.map((numero) => ({ numero, capacidade: dados.capacidade ?? null })), skipDuplicates: true });
    // Pela contagem do banco: se outra pessoa criou uma da faixa no meio do caminho, ela conta como já existente.
    return { criadas: count, jaExistiam: numeros.length - count };
  });
  await registrar(autor, "PDV_MESAS_CRIADAS_EM_LOTE", "PdvMesa", `${dados.de}-${dados.ate}`, { ...dados, ...resultado });
  return resultado;
}

// ── Modificador ─────────────────────────────────────────────────────────────
type ModificadorEntrada = { produtoId?: string | null; categoriaId?: string | null; descricao: string; precoAdicional: string; ativo: boolean };

export async function salvarModificador(id: string | null, dados: ModificadorEntrada, autor: Autor) {
  if (dados.produtoId && !(await prisma.pdvProduto.findUnique({ where: { id: dados.produtoId }, select: { id: true } }))) throw invalido("Produto inexistente.");
  if (dados.categoriaId && !(await categoriaExiste(dados.categoriaId))) throw invalido("Categoria inexistente.");
  const data = { produtoId: dados.produtoId ?? null, categoriaId: dados.categoriaId ?? null, descricao: dados.descricao, precoAdicional: arredondar(dados.precoAdicional), ativo: dados.ativo };
  const opcao = id ? await prisma.pdvModificadorOpcao.update({ where: { id }, data }) : await prisma.pdvModificadorOpcao.create({ data });
  await registrar(autor, id ? "PDV_MODIFICADOR_ALTERADO" : "PDV_MODIFICADOR_CRIADO", "PdvModificadorOpcao", opcao.id, dados);
  return opcao;
}

// ── Tabela de preço ─────────────────────────────────────────────────────────
type TabelaEntrada = { nome: string; diasSemana: number[]; horaInicio: string; horaFim: string; ativa: boolean; itens: Array<{ produtoId: string; preco: string }> };

export async function salvarTabela(id: string | null, dados: TabelaEntrada, autor: Autor) {
  const produtos = await prisma.pdvProduto.count({ where: { id: { in: dados.itens.map((i) => i.produtoId) } } });
  if (produtos !== dados.itens.length) throw invalido("Há produto inexistente na tabela.");
  const tabela = await prisma.$transaction(async (tx) => {
    const base = { nome: dados.nome, diasSemana: [...new Set(dados.diasSemana)].sort(), horaInicio: dados.horaInicio, horaFim: dados.horaFim, ativa: dados.ativa };
    const salva = id ? await tx.pdvTabelaPreco.update({ where: { id }, data: base }) : await tx.pdvTabelaPreco.create({ data: base });
    // Itens da tabela são configuração, não venda: substituir é seguro (a venda congela o preço no item).
    await tx.pdvTabelaPrecoItem.deleteMany({ where: { tabelaId: salva.id } });
    await tx.pdvTabelaPrecoItem.createMany({ data: dados.itens.map((i) => ({ tabelaId: salva.id, produtoId: i.produtoId, preco: arredondar(i.preco) })) });
    return salva;
  });
  await registrar(autor, id ? "PDV_TABELA_ALTERADA" : "PDV_TABELA_CRIADA", "PdvTabelaPreco", tabela.id, dados);
  return tabela;
}

// ── Terminal ────────────────────────────────────────────────────────────────
type TerminalEntrada = { nome: string; tipo: PdvTerminalTipo; ativo: boolean; modo: PdvModoTerminal; janelaSegundos: number; pontoCaixaId?: string | null };

/** Terminal novo sem ponto informado vai para o único ponto ativo; com mais de um, o gestor escolhe. */
async function pontoDoTerminal(id: string | null, informado: string | null | undefined) {
  if (informado) {
    const ponto = await prisma.pdvPontoCaixa.findUnique({ where: { id: informado }, select: { ativo: true } });
    if (!ponto?.ativo) throw invalido("Escolha um ponto de caixa ativo.");
    return informado;
  }
  if (id) return undefined;
  const ativos = await prisma.pdvPontoCaixa.findMany({ where: { ativo: true }, select: { id: true }, take: 2 });
  return ativos.length === 1 ? ativos[0].id : null;
}

export async function salvarTerminal(id: string | null, entrada: TerminalEntrada, autor: Autor) {
  const pontoCaixaId = await pontoDoTerminal(id, entrada.pontoCaixaId);
  const dados = { ...entrada, pontoCaixaId };
  const terminal = await unico(
    () => (id ? prisma.pdvTerminal.update({ where: { id }, data: dados }) : prisma.pdvTerminal.create({ data: dados })),
    "Já existe terminal com este nome.",
  );
  await registrar(autor, id ? "PDV_TERMINAL_ALTERADO" : "PDV_TERMINAL_CRIADO", "PdvTerminal", terminal.id, dados);
  return terminal;
}

// ── Pontos de caixa ─────────────────────────────────────────────────────────
export async function salvarPontoCaixa(id: string | null, dados: { nome: string; ativo: boolean }, autor: Autor) {
  const ponto = await unico(
    () => (id ? prisma.pdvPontoCaixa.update({ where: { id }, data: dados }) : prisma.pdvPontoCaixa.create({ data: dados })),
    "Já existe ponto de caixa com este nome.",
  );
  await registrar(autor, id ? "PDV_PONTO_CAIXA_ALTERADO" : "PDV_PONTO_CAIXA_CRIADO", "PdvPontoCaixa", ponto.id, dados);
  return ponto;
}

// ── Configuração ────────────────────────────────────────────────────────────
type ConfiguracaoEntrada = {
  taxaServicoPercentual: string; descontoMaximoSemSupervisor: string; vendaPorPesoAtiva: boolean; modoCaixa?: PdvModoCaixa;
  usaMesas?: boolean; usaComandas?: boolean; usaBalcao?: boolean; comandaDe?: number; comandaAte?: number; fichaNaMesa?: PdvFichaNaMesa;
  quemAbreOTurno?: PdvQuemAbreTurno;
  quemFechaOCaixa?: PdvFechamentoDoTurno;
  sangriaAtiva?: boolean;
  senhaNaSangria?: PdvSenhaNaSangria;
  sangriaSemSenhaAte?: string;
};

export async function salvarConfiguracao(dados: ConfiguracaoEntrada, autor: Autor) {
  const antes = await prisma.pdvConfiguracao.findUnique({ where: { id: "unica" } });
  if (!antes) throw naoEncontrado("Configuração");
  // O modo é copiado para o turno na abertura; trocar com turno vendendo ou em conferência misturaria os dois modos.
  if (dados.modoCaixa && dados.modoCaixa !== antes.modoCaixa) {
    const emAndamento = await prisma.turnoCaixa.count({ where: { status: { not: "FECHADO" } } });
    if (emAndamento > 0) throw conflito("O modo de caixa só muda sem turno aberto ou em conferência.");
  }
  const modos = {
    usaMesas: dados.usaMesas ?? antes.usaMesas, usaComandas: dados.usaComandas ?? antes.usaComandas, usaBalcao: dados.usaBalcao ?? antes.usaBalcao,
    comandaDe: dados.comandaDe ?? antes.comandaDe, comandaAte: dados.comandaAte ?? antes.comandaAte,
    fichaNaMesa: dados.fichaNaMesa ?? antes.fichaNaMesa,
  };
  if (!modos.usaMesas && !modos.usaComandas && !modos.usaBalcao) throw invalido("Deixe ligado pelo menos um: mesa, comanda ou balcão.");
  if (modos.fichaNaMesa === "IDENTIFICA" && !modos.usaMesas) throw invalido("A ficha na mesa precisa de Mesas ligado.");
  if (modos.fichaNaMesa === "CONTA_PROPRIA" && !(modos.usaMesas && modos.usaComandas)) throw invalido("Cada ficha pagar a sua conta na mesa precisa de Mesas e Comandas ligadas.");
  if (modos.comandaAte < modos.comandaDe) throw invalido("A última comanda não pode ser menor que a primeira.");
  const depois = await prisma.pdvConfiguracao.update({
    where: { id: "unica" },
    data: {
      taxaServicoPercentual: arredondar(dados.taxaServicoPercentual),
      descontoMaximoSemSupervisor: arredondar(dados.descontoMaximoSemSupervisor),
      vendaPorPesoAtiva: dados.vendaPorPesoAtiva,
      ...(dados.modoCaixa ? { modoCaixa: dados.modoCaixa } : {}),
      ...(dados.quemAbreOTurno ? { quemAbreOTurno: dados.quemAbreOTurno } : {}),
      // Quem não manda mantém o que está gravado.
      quemFechaOCaixa: dados.quemFechaOCaixa,
      sangriaAtiva: dados.sangriaAtiva,
      senhaNaSangria: dados.senhaNaSangria,
      sangriaSemSenhaAte: dados.sangriaSemSenhaAte === undefined ? undefined : arredondar(dados.sangriaSemSenhaAte),
      ...modos,
      atualizadoPorId: autor.userId,
    },
  });
  await auditar(autor, {
    acao: "PDV_CONFIGURACAO_ALTERADA", entidade: "PdvConfiguracao", entidadeId: "unica",
    antes: { taxaServicoPercentual: comoTexto(antes.taxaServicoPercentual), descontoMaximoSemSupervisor: comoTexto(antes.descontoMaximoSemSupervisor), vendaPorPesoAtiva: antes.vendaPorPesoAtiva, modoCaixa: antes.modoCaixa, quemAbreOTurno: antes.quemAbreOTurno, quemFechaOCaixa: antes.quemFechaOCaixa, sangriaAtiva: antes.sangriaAtiva, senhaNaSangria: antes.senhaNaSangria, sangriaSemSenhaAte: comoTexto(antes.sangriaSemSenhaAte), ...modosDeVenda(antes) },
    depois: dados
  });
  return depois;
}
