// Comandas de produção: fila por ambiente (Cozinha, Bar…), envio à térmica da rede e cadastro dos ambientes.
// Lançar item com produção ligada = enviado: a comanda entra na fila na mesma transação e sai logo depois do commit.
// Cancelar item já enviado = perda: sai a comanda de cancelamento no mesmo ambiente.
import type { PdvImpressaoTipo, PdvUnidade, Prisma } from "@prisma/client";

import { prisma } from "../../../config/database.js";
import { avisarMudanca } from "../aovivo.js";
import { conflito, invalido, naoEncontrado, violouUnico, type Autor } from "../pdv.erros.js";
import { pessoas } from "../pessoas.service.js";
import { auditar } from "../trilha.service.js";
import { comoTextoSimples, montarComanda, ondeEsta, type ConteudoDaComanda, type DadosDaComanda, type ItemDaComanda } from "./comanda.texto.js";
import { emEscPos } from "./escpos.js";
import { enderecoDaRedeLocal, impressaoLigada, impressora } from "./impressora.js";
import { safeErrorMessage } from "../../../shared/http-error.js";

type Tx = Prisma.TransactionClient;

export type ItemParaComanda = {
  id: string;
  produtoId: string;
  quantidade: Prisma.Decimal | string;
  unidade: PdvUnidade;
  descricaoVendida: string;
  observacao: string | null;
  posicao?: number | null;
  ficha?: number | null;
  modificadores: Array<{ descricao: string }>;
};

type PedidoDaComanda = { id: string; comanda: { numero: number; cartao: number | null; mesa: { numero: number } | null } };

/** Rotina: espera antes de tentar de novo, idade máxima de uma comanda (depois disso não serve mais) e limite de tentativas. */
const ESPERA_ENTRE_TENTATIVAS_MS = 20_000;
/** Comanda "saindo" há mais que isso: o processo caiu no meio do envio; volta para tentar de novo. */
const IMPRIMINDO_PRESA_MS = 30_000;
const IDADE_MAXIMA_MS = 6 * 60 * 60 * 1000;
export const TENTATIVAS_MAXIMAS = 20;

/**
 * Itens com produção ligada, agrupados pelo ambiente ativo do produto. Os demais ficam de fora.
 * Com `ambientePorItem` (item já foi para uma comanda), vale o ambiente daquela comanda, não o cadastro de agora:
 * quem fez o prato é quem precisa saber do cancelamento ou da troca de mesa.
 */
export async function itensPorAmbiente(tx: Tx, itens: ItemParaComanda[], ambientePorItem?: Map<string, string>) {
  if (itens.length === 0) return [];
  if (ambientePorItem) {
    const ambientes = await tx.pdvAmbienteProducao.findMany({ where: { id: { in: [...new Set(ambientePorItem.values())] } } });
    const porAmbiente = new Map<string, { ambiente: (typeof ambientes)[number]; itens: ItemParaComanda[] }>();
    for (const item of itens) {
      const ambiente = ambientes.find((a) => a.id === ambientePorItem.get(item.id));
      if (!ambiente) continue;
      const grupo = porAmbiente.get(ambiente.id) ?? { ambiente, itens: [] };
      grupo.itens.push(item);
      porAmbiente.set(ambiente.id, grupo);
    }
    return [...porAmbiente.values()];
  }
  const produtos = await tx.pdvProduto.findMany({
    where: { id: { in: [...new Set(itens.map((i) => i.produtoId))] }, producaoAtiva: true, ambienteProducao: { ativo: true } },
    select: { id: true, ambienteProducao: true },
  });
  const grupos = new Map<string, { ambiente: NonNullable<(typeof produtos)[number]["ambienteProducao"]>; itens: ItemParaComanda[] }>();
  for (const item of itens) {
    const ambiente = produtos.find((p) => p.id === item.produtoId)?.ambienteProducao;
    if (!ambiente) continue;
    const grupo = grupos.get(ambiente.id) ?? { ambiente, itens: [] };
    grupo.itens.push(item);
    grupos.set(ambiente.id, grupo);
  }
  return [...grupos.values()];
}

/** O que fica gravado: os dados (não o texto pronto), para tirar da comanda o item cancelado antes de ela sair. */
type ComandaGravada = Omit<DadosDaComanda, "em" | "itens"> & { em: string; itens: Array<ItemDaComanda & { id: string }> };

const lerGravada = (texto: string): ComandaGravada => JSON.parse(texto) as ComandaGravada;
const conteudoDe = (g: ComandaGravada): ConteudoDaComanda => montarComanda({ ...g, em: new Date(g.em) });

const itemDaComanda = (i: ItemParaComanda): ItemDaComanda & { id: string } => ({
  id: i.id, quantidade: i.quantidade.toString(), unidade: i.unidade, descricao: i.descricaoVendida,
  modificadores: i.modificadores.map((m) => m.descricao), observacao: i.observacao, posicao: i.posicao ?? null, ficha: i.ficha ?? null,
});

async function nomeDe(autor: Autor) {
  const [pessoa] = await pessoas([autor.userId]);
  return pessoa?.nome ?? null;
}

/**
 * Põe na fila uma comanda por ambiente. `chave` identifica a ação (o clientId de quem pediu): repetir a mesma ação não
 * gera segunda comanda. Devolve as comandas a imprimir logo depois do commit e os itens que têm produção.
 */
export async function enfileirar(
  tx: Tx,
  dados: {
    tipo: PdvImpressaoTipo; chave: string; pedido: PedidoDaComanda; itens: ItemParaComanda[]; autor: Autor;
    motivo?: string | null; de?: string | null; ambientePorItem?: Map<string, string>;
  },
): Promise<{ aImprimir: string[]; itensComProducao: string[] }> {
  const grupos = await itensPorAmbiente(tx, dados.itens, dados.ambientePorItem);
  const itensComProducao = grupos.flatMap((g) => g.itens.map((i) => i.id));
  if (grupos.length === 0) return { aImprimir: [], itensComProducao };
  const quem = await nomeDe(dados.autor);
  const em = new Date();
  const ids: string[] = [];
  for (const { ambiente, itens } of grupos) {
    const chave = `${PREFIXO[dados.tipo]}:${dados.chave}:${ambiente.id}`;
    const ja = await tx.pdvImpressao.findUnique({ where: { chave }, select: { id: true } });
    if (ja) continue;
    const gravada: ComandaGravada = {
      tipo: dados.tipo, ambiente: ambiente.nome, mesa: dados.pedido.comanda.mesa?.numero ?? null, comanda: dados.pedido.comanda.numero, cartao: dados.pedido.comanda.cartao,
      quem, em: em.toISOString(), itens: itens.map(itemDaComanda), motivo: dados.motivo ?? null, de: dados.de ?? null,
    };
    const criada = await tx.pdvImpressao.create({
      data: {
        chave, tipo: dados.tipo, ambienteId: ambiente.id, pedidoId: dados.pedido.id, texto: JSON.stringify(gravada), itemIds: itens.map((i) => i.id),
        status: ambiente.impressoraHost ? "PENDENTE" : "SEM_IMPRESSORA",
      },
      select: { id: true, status: true },
    });
    if (criada.status === "PENDENTE") ids.push(criada.id);
  }
  return { aImprimir: ids, itensComProducao };
}

const PREFIXO: Record<PdvImpressaoTipo, string> = { PRODUCAO: "prod", CANCELAMENTO: "canc", TRANSFERENCIA: "transf" };

type ItemQueMuda = ItemParaComanda & { enviadoProducaoEm: Date | null };

/**
 * Itens que mudaram de mesa (transferir item, mudar de mesa, juntar contas). Só importa o que já foi para a produção:
 * - comanda ainda não saiu: o item sai dela e entra numa comanda nova, já com a mesa de destino;
 * - já saiu (ou está saindo): a cozinha recebe a comanda de transferência "de … para …".
 */
export async function avisarMudancaDeMesa(
  tx: Tx,
  dados: { chave: string; de: PedidoDaComanda; para: PedidoDaComanda; itens: ItemQueMuda[]; autor: Autor; motivo?: string | null },
): Promise<string[]> {
  const enviados = dados.itens.filter((i) => i.enviadoProducaoEm);
  if (enviados.length === 0) return [];
  // Ambiente lido ANTES de retirar: é o da comanda que a cozinha tem (ou teria), mesmo que o cadastro mudou depois.
  const ambientePorItem = await ambientesDaProducao(tx, enviados.map((i) => i.id));
  const retirados = await retirarDaComandaQueNaoSaiu(tx, enviados.map((i) => i.id));
  const refeitos = await enfileirar(tx, {
    tipo: "PRODUCAO", chave: `${dados.chave}:refeita`, pedido: dados.para, itens: enviados.filter((i) => retirados.has(i.id)), autor: dados.autor,
    ambientePorItem: retirados,
  });
  const avisos = await enfileirar(tx, {
    tipo: "TRANSFERENCIA", chave: dados.chave, pedido: dados.para, itens: enviados.filter((i) => !retirados.has(i.id)), autor: dados.autor,
    motivo: dados.motivo, de: ondeEsta(dados.de.comanda.mesa?.numero ?? null, dados.de.comanda.numero, dados.de.comanda.cartao), ambientePorItem,
  });
  return [...refeitos.aImprimir, ...avisos.aImprimir];
}

/** Depois do commit, sem segurar a resposta: a rotina cobre o que falhar aqui. */
export function imprimirEmSegundoPlano(ids: string[]) {
  for (const id of ids) {
    imprimirUma(id).catch((erro) => console.error(`[producao] comanda ${id}:`, erro instanceof Error ? erro.message : erro));
  }
}

/** Status de onde ainda dá para tirar item: a comanda não começou a sair. */
const AINDA_NAO_SAIU = ["PENDENTE", "FALHOU", "SEM_IMPRESSORA"] as const;

/**
 * Cancelar item cuja comanda de produção ainda não saiu (térmica fora, sem impressora): o item sai da comanda, que
 * nunca chega à cozinha com ele — não é perda e não precisa de comanda de cancelamento. Comanda sem item = descartada.
 * Devolve os itens retirados; os demais (comanda saindo ou já impressa) seguem o caminho da perda.
 */
export async function retirarDaComandaQueNaoSaiu(tx: Tx, itemIds: string[]): Promise<Map<string, string>> {
  const retirados = new Map<string, string>();
  if (itemIds.length === 0) return retirados;
  const comandas = await tx.pdvImpressao.findMany({
    where: { tipo: "PRODUCAO", itemIds: { hasSome: itemIds }, status: { in: [...AINDA_NAO_SAIU] } },
    select: { id: true, texto: true, status: true, itemIds: true, ambienteId: true },
  });
  for (const comanda of comandas) {
    const gravada = lerGravada(comanda.texto);
    const fica = gravada.itens.filter((i) => !itemIds.includes(i.id));
    // Trava pelo status lido: se a comanda começou a sair agora, nada muda e o item segue como perda.
    const { count } = await tx.pdvImpressao.updateMany({
      where: { id: comanda.id, status: comanda.status },
      data: fica.length === 0
        ? { status: "DESCARTADA", itemIds: [] }
        : { texto: JSON.stringify({ ...gravada, itens: fica }), itemIds: fica.map((i) => i.id) },
    });
    if (count === 1) for (const id of comanda.itemIds) if (itemIds.includes(id)) retirados.set(id, comanda.ambienteId);
  }
  return retirados;
}

/** Ambiente da comanda de produção mais recente de cada item (a que a cozinha recebeu ou vai receber). */
export async function ambientesDaProducao(tx: Tx, itemIds: string[]): Promise<Map<string, string>> {
  const mapa = new Map<string, string>();
  if (itemIds.length === 0) return mapa;
  const comandas = await tx.pdvImpressao.findMany({
    where: { tipo: "PRODUCAO", itemIds: { hasSome: itemIds }, status: { not: "DESCARTADA" } },
    orderBy: { createdAt: "asc" }, select: { itemIds: true, ambienteId: true },
  });
  for (const c of comandas) for (const id of c.itemIds) if (itemIds.includes(id)) mapa.set(id, c.ambienteId);
  return mapa;
}

/**
 * Uma tentativa. A comanda passa a IMPRIMINDO numa única atualização condicionada ao status: quem chegar depois (outra
 * rodada, "Reimprimir" em outro terminal) não pega a mesma comanda. `segundaVia` reimprime a já impressa, com o aviso.
 */
export async function imprimirUma(id: string, { segundaVia = false } = {}): Promise<"IMPRESSA" | "FALHOU" | "IGNORADA"> {
  const atual = await prisma.pdvImpressao.findUnique({ where: { id }, include: { ambiente: true } });
  if (!atual?.ambiente.impressoraHost) return "IGNORADA";
  const segunda = segundaVia && atual.status === "IMPRESSA";
  if (!segunda && atual.status !== "PENDENTE" && atual.status !== "FALHOU") return "IGNORADA";
  // Cancelamento e transferência não passam à frente da comanda de produção dos mesmos itens: esperam a próxima rodada.
  if (atual.tipo !== "PRODUCAO" && await producaoAindaSaindo(atual.texto)) return "IGNORADA";
  const { count } = await prisma.pdvImpressao.updateMany({
    where: { id, status: atual.status },
    data: { tentativas: { increment: 1 }, status: "IMPRIMINDO" },
  });
  if (count === 0) return "IGNORADA";
  // Relê depois de pegar a comanda: um item pode ter saído dela (cancelado, mudou de mesa) entre a leitura e a trava.
  const pega = await prisma.pdvImpressao.findUniqueOrThrow({ where: { id }, select: { texto: true } });
  const conteudo = conteudoDe(lerGravada(pega.texto));
  try {
    await impressora()(
      { host: atual.ambiente.impressoraHost, porta: atual.ambiente.impressoraPorta },
      emEscPos(conteudo, segunda), comoTextoSimples(conteudo, segunda),
    );
    await prisma.pdvImpressao.update({ where: { id }, data: { status: "IMPRESSA", impressaEm: segunda ? atual.impressaEm : new Date(), ultimoErro: null } });
    return "IMPRESSA";
  } catch (erro) {
    const motivo = safeErrorMessage(erro, String(erro));
    // 2ª via que falha não desfaz a primeira impressão.
    await prisma.pdvImpressao.update({ where: { id }, data: { status: segunda ? "IMPRESSA" : "FALHOU", ultimoErro: motivo } });
    // A falha acontece depois da resposta: sem o aviso, o mapa só saberia na próxima mudança.
    avisarMudanca();
    return "FALHOU";
  }
}

async function producaoAindaSaindo(texto: string) {
  const ids = lerGravada(texto).itens.map((i) => i.id);
  // Sem filtrar pela conta: o item pode ter mudado de mesa depois de lançado.
  const n = await prisma.pdvImpressao.count({
    where: { tipo: "PRODUCAO", itemIds: { hasSome: ids }, status: { in: ["PENDENTE", "FALHOU", "IMPRIMINDO"] } },
  });
  return n > 0;
}

/** Rotina: tenta de novo o que ficou na fila (impressora desligada, sem papel, rede caiu). */
export async function imprimirPendentes(agora = Date.now()) {
  // Processo que caiu no meio do envio: a comanda volta (a 2ª via presa volta a impressa).
  const presa = { status: "IMPRIMINDO" as const, updatedAt: { lt: new Date(agora - IMPRIMINDO_PRESA_MS) } };
  await prisma.pdvImpressao.updateMany({ where: { ...presa, impressaEm: null }, data: { status: "FALHOU", ultimoErro: "envio interrompido" } });
  await prisma.pdvImpressao.updateMany({ where: { ...presa, impressaEm: { not: null } }, data: { status: "IMPRESSA" } });
  const candidatas = await prisma.pdvImpressao.findMany({
    where: {
      status: { in: ["PENDENTE", "FALHOU"] }, tentativas: { lt: TENTATIVAS_MAXIMAS },
      updatedAt: { lt: new Date(agora - ESPERA_ENTRE_TENTATIVAS_MS) }, createdAt: { gt: new Date(agora - IDADE_MAXIMA_MS) },
    },
    // Produção antes de cancelamento: o cancelamento nunca chega antes do pedido.
    orderBy: [{ createdAt: "asc" }], take: 50, select: { id: true },
  });
  for (const { id } of candidatas) await imprimirUma(id);
  return candidatas.length;
}

let relogio: NodeJS.Timeout | null = null;
let rodando = false;
export function iniciarImpressaoDaProducao(intervaloMs = 15_000) {
  if (relogio || !impressaoLigada()) return;
  relogio = setInterval(() => {
    // Uma rodada por vez: com a térmica desligada, cada envio espera até 5 s.
    if (rodando) return;
    rodando = true;
    imprimirPendentes()
      .catch((erro) => console.error("[producao] fila de impressão:", erro instanceof Error ? erro.message : erro))
      .finally(() => { rodando = false; });
  }, intervaloMs);
  relogio.unref();
}

/** "Reimprimir" da conta: sai de novo (2ª via se já tinha saído). Sem impressora no ambiente, avisa. */
export async function reimprimir(id: string, autor: Autor) {
  const impressao = await prisma.pdvImpressao.findUnique({ where: { id }, include: { ambiente: true } });
  if (!impressao) throw naoEncontrado("Comanda");
  if (!impressao.ambiente.impressoraHost) throw conflito(`O ambiente ${impressao.ambiente.nome} está sem impressora cadastrada.`);
  if (impressao.status === "IMPRIMINDO") throw conflito("Esta comanda está saindo agora.");
  if (impressao.status === "DESCARTADA") throw conflito("Esta comanda foi descartada: todos os itens foram cancelados antes de sair.");
  if (impressao.status === "SEM_IMPRESSORA") await prisma.pdvImpressao.updateMany({ where: { id, status: "SEM_IMPRESSORA" }, data: { status: "PENDENTE" } });
  const resultado = await imprimirUma(id, { segundaVia: impressao.status === "IMPRESSA" });
  await auditar(autor, { acao: "PDV_COMANDA_REIMPRESSA", entidade: "PdvImpressao", entidadeId: id, depois: { resultado } });
  const depois = await prisma.pdvImpressao.findUniqueOrThrow({ where: { id }, select: { status: true, ultimoErro: true } });
  return { resultado, ...depois };
}

// ── Cadastro dos ambientes ──────────────────────────────────────────────────
export type AmbienteEntrada = { nome: string; impressoraHost?: string | null; impressoraPorta: number; ativo: boolean };

export function listarAmbientes() {
  return prisma.pdvAmbienteProducao.findMany({ orderBy: [{ ativo: "desc" }, { nome: "asc" }] });
}

export async function salvarAmbiente(id: string | null, dados: AmbienteEntrada, autor: Autor) {
  const host = dados.impressoraHost?.trim() || null;
  if (host && !enderecoDaRedeLocal(host)) throw invalido("Informe o IP da impressora na rede local (ex.: 192.168.0.50).");
  const data = { nome: dados.nome.trim(), impressoraHost: host, impressoraPorta: dados.impressoraPorta, ativo: dados.ativo };
  if (id && !dados.ativo) {
    // Desativar com produto apontando para cá faria o item sumir da produção sem aviso.
    const produtos = await prisma.pdvProduto.count({ where: { ambienteProducaoId: id, producaoAtiva: true, ativo: true } });
    if (produtos > 0) throw conflito(`${produtos} produto(s) ativo(s) mandam a produção para este ambiente. Troque o ambiente deles antes de desativar.`);
  }
  try {
    const ambiente = id
      ? await prisma.pdvAmbienteProducao.update({ where: { id }, data })
      : await prisma.pdvAmbienteProducao.create({ data });
    // Impressora cadastrada agora: as comandas recentes que esperavam por ela entram na fila.
    if (host) {
      await prisma.pdvImpressao.updateMany({
        where: { ambienteId: ambiente.id, status: "SEM_IMPRESSORA", createdAt: { gt: new Date(Date.now() - IDADE_MAXIMA_MS) } },
        data: { status: "PENDENTE" },
      });
    }
    await auditar(autor, { acao: id ? "PDV_AMBIENTE_ALTERADO" : "PDV_AMBIENTE_CRIADO", entidade: "PdvAmbienteProducao", entidadeId: ambiente.id, depois: data });
    return ambiente;
  } catch (erro) {
    if (violouUnico(erro)) throw conflito("Já existe ambiente com este nome.");
    throw erro;
  }
}

/** Comanda de teste, direto na impressora (não passa pela fila): o cadastro sabe na hora se a térmica responde. */
export async function testarAmbiente(id: string, autor: Autor) {
  const ambiente = await prisma.pdvAmbienteProducao.findUnique({ where: { id } });
  if (!ambiente) throw naoEncontrado("Ambiente");
  if (!ambiente.impressoraHost) throw conflito("Cadastre o IP da impressora antes de testar.");
  const conteudo: ConteudoDaComanda = {
    linhas: [{ texto: ambiente.nome.toUpperCase(), grande: true }, { texto: "TESTE DE IMPRESSAO" }, { texto: `Por: ${(await nomeDe(autor)) ?? "-"}` }],
  };
  try {
    await impressora()({ host: ambiente.impressoraHost, porta: ambiente.impressoraPorta }, emEscPos(conteudo), comoTextoSimples(conteudo));
    return { ok: true as const };
  } catch (erro) {
    return { ok: false as const, erro: safeErrorMessage(erro, String(erro)) };
  }
}
